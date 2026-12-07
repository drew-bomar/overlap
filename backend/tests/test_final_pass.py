"""Regressions found during the final responsiveness and correctness review."""

from concurrent.futures import ThreadPoolExecutor, TimeoutError
from threading import Event

import pytest
from sqlalchemy.orm import Session

from app import analyst
from app.models import AgentSession, ConflictFlag, SessionEvent, Turn
from app.overlap import detect
from app.routers.ingest import apply_event, find_repo
from app.schemas import GitContext, NormalizedEvent
from tests.test_ingest import GIT, db_rows, send, setup_org
from tests.test_orgs import make_org
from tests.test_overlap import flagged_pair, join_bob, start


def test_prompt_without_id_starts_new_turn(client, engine):
    """A missed Stop must not merge subsequent prompts lacking prompt_id."""
    headers = setup_org(client)
    send(client, headers, "UserPromptSubmit", prompt="First")
    send(client, headers, "UserPromptSubmit", prompt="Second")
    first, second = db_rows(engine, Turn)
    assert first.ended_at is not None
    assert second.ended_at is None
    assert (first.goal, second.goal) == ("First", "Second")


def test_changed_files_deduplicate_after_truncation(client, engine):
    """Bash metadata duplicates and repeated long paths count as one edit."""
    headers = setup_org(client)
    send(client, headers, "UserPromptSubmit", prompt="First")
    path = "x" * 510
    git = {**GIT, "changed_files": [path, path]}
    for index in range(2):
        send(
            client,
            headers,
            "PostToolUse",
            git=git,
            tool_name="Bash",
            tool_input={"command": "touch x"},
            tool_use_id=f"bash{index}",
        )
    edits = [row for row in db_rows(engine, SessionEvent) if row.kind == "edit"]
    assert len(edits) == 1
    assert edits[0].target == path[:500]


@pytest.mark.parametrize(
    "fields",
    [
        {"tool_name": ["Edit"], "tool_input": []},
        {"tool_name": "Edit", "tool_input": "bad"},
        {"tool_name": "Grep", "tool_input": {"pattern": 123}},
    ],
)
def test_malformed_optional_tool_fields_do_not_crash(client, fields):
    """Unexpected tool metadata must not turn an authenticated hook into a 500."""
    headers = setup_org(client)
    assert send(client, headers, "PostToolUse", **fields).status_code == 202


@pytest.mark.parametrize(
    "fields",
    [
        {"session_id": "x" * 101},
        {"prompt_id": 123},
        {"tool_use_id": "x" * 101},
    ],
)
def test_invalid_hook_identifiers_are_validation_errors(client, fields):
    """Reject invalid database identifiers before writing any session rows."""
    headers = setup_org(client)
    assert send(client, headers, "PostToolUse", **fields).status_code == 422


def test_oversized_git_metadata_is_rejected(client):
    """A long branch should return validation feedback, not a database exception."""
    headers = setup_org(client)
    assert (
        send(
            client, headers, "SessionStart", git={**GIT, "branch": "x" * 256}
        ).status_code
        == 422
    )


def test_simultaneous_first_edits_cannot_miss_overlap(client, engine):
    """A second edit waits for the first transaction and then sees its shared file."""
    alice = setup_org(client)
    bob_client, bob = join_bob(client)
    start(client, alice, "A")
    start(bob_client, bob, "B")
    ready, release, attempted = Event(), Event(), Event()

    def write_edit(session_id, first):
        """Write one real transaction, holding the first open during the second."""
        with Session(engine) as db:
            if not first:
                attempted.set()
            repo = find_repo(db, 1, GIT["remote"])
            assert repo is not None
            session = db.get(AgentSession, session_id)
            event = NormalizedEvent(
                external_session_id="s1",
                event_type="tool_use",
                kind="edit",
                target="shared.py",
                tool_use_id=f"e{session_id}",
            )
            changes = detect(
                db, session, apply_event(db, session, event, GitContext(**GIT))
            )
            if first:
                ready.set()
                assert release.wait(5)
            db.commit()
            return len(changes)

    with ThreadPoolExecutor(max_workers=2) as pool:
        first = pool.submit(write_edit, 1, True)
        assert ready.wait(5)
        second = pool.submit(write_edit, 2, False)
        assert attempted.wait(5)
        try:
            with pytest.raises(TimeoutError):
                second.result(timeout=0.2)
        finally:
            release.set()
        assert first.result(timeout=5) == 0
        assert second.result(timeout=5) == 1
    assert db_rows(engine, ConflictFlag)[0].files == ["shared.py"]


@pytest.mark.parametrize("change", ["files", "closed", "deleted"])
def test_stale_analyst_result_is_discarded(client, engine, monkeypatch, change):
    """An analyst response cannot overwrite a newer edit or revive a removed flag."""
    flagged_pair(client)
    original = analyst.mock_verdict

    def delayed(ctx):
        """Simulate another request changing the flag while the analyst works."""
        with Session(engine) as other:
            flag = other.get(ConflictFlag, 1)
            if change == "files":
                flag.files = ["x.py", "y.py"]
                flag.title = "Newer overlap"
                flag.analyst = "rules"
            elif change == "closed":
                flag.status = "closed"
                flag.closed_reason = "dismissed"
            else:
                other.delete(flag)
            other.commit()
        return original(ctx).model_copy(update={"title": "Obsolete verdict"})

    monkeypatch.setattr(analyst, "mock_verdict", delayed)
    with Session(engine) as db:
        assert analyst.analyze(db, db.get(ConflictFlag, 1)) is False
        db.commit()
    flags = db_rows(engine, ConflictFlag)
    assert all(flag.title != "Obsolete verdict" for flag in flags)


def test_member_cannot_read_other_org_records(client):
    """Membership in both orgs still cannot mix one org's route with another's IDs."""
    flagged_pair(client)
    other = make_org(client)
    for path in ["sessions/1", "repos/1/files", "flags/1"]:
        assert client.get(f"/api/orgs/{other}/{path}").status_code == 404
    assert client.post(f"/api/orgs/{other}/flags/1/dismiss").status_code == 404
    assert client.get(f"/api/orgs/{other}/sessions?repo_id=1").json() == []
    assert client.get(f"/api/orgs/{other}/flags?repo_id=1").json() == []
    assert client.delete(f"/api/orgs/{other}/tokens/1").status_code == 404
    assert client.delete(f"/api/orgs/{other}/repos/1").status_code == 404


def test_closed_flag_deep_link_and_repo_change_events(client):
    """Closed links resolve, and disconnection invalidates all live board state."""
    flagged_pair(client)
    client.post("/api/orgs/1/flags/1/dismiss")
    assert client.get("/api/orgs/1/flags/1").json()["status"] == "closed"
    with client.websocket_connect("/ws?org_id=1") as ws:
        assert client.delete("/api/orgs/1/repos/1").status_code == 204
        assert ws.receive_json()["type"] == "repos.updated"
    assert client.get("/api/orgs/1/board").json()["sessions"] == []
    assert client.get("/api/orgs/1/flags/1").status_code == 404


def test_push_lifecycle_waits_for_post_tool_and_ignores_retries(client, engine):
    """PreToolUse and retries must not land newly created flags."""
    from tests.test_overlap import edit_file, push

    alice, a_git, bob_client, bob, b_git = flagged_pair(client)
    send(
        client,
        alice,
        "PreToolUse",
        tool_name="Bash",
        tool_input={"command": "git push"},
        tool_use_id="push-a",
    )
    assert db_rows(engine, ConflictFlag)[0].status == "open"
    push(client, alice, a_git, "push-a")
    client.post("/api/orgs/1/flags/1/dismiss")
    edit_file(client, alice, a_git, "new.py", "a2")
    edit_file(bob_client, bob, b_git, "new.py", "b2")
    push(client, alice, a_git, "push-a")
    assert db_rows(engine, ConflictFlag)[1].status == "open"


def test_invites_expire_and_members_cannot_manage_repos(client, engine):
    """Expired links fail and ordinary members retain only personal token access."""
    from datetime import datetime, timedelta, timezone
    from app.models import Invite

    setup_org(client)
    bob_client, _ = join_bob(client)
    assert (
        bob_client.post(
            "/api/orgs/1/repos", json={"remote": "git@github.com:x/y.git"}
        ).status_code
        == 403
    )
    assert bob_client.delete("/api/orgs/1/repos/1").status_code == 403
    assert bob_client.delete("/api/orgs/1/tokens/1").status_code == 404
    code = client.post("/api/orgs/1/invites").json()["code"]
    with Session(engine) as db:
        invite = db.query(Invite).filter_by(code=code).one()
        invite.expires_at = datetime.now(timezone.utc) - timedelta(seconds=1)
        db.commit()
    assert bob_client.get(f"/api/invites/{code}").status_code == 404
    assert bob_client.post(f"/api/invites/{code}/accept").status_code == 404
    client.post("/api/auth/logout")
    assert client.get(f"/api/invites/{code}").status_code == 401


def test_concurrent_invite_accepts_are_idempotent(client):
    """Two simultaneous accepts succeed without a membership uniqueness error."""
    from threading import Barrier
    from tests.test_orgs import second_user

    setup_org(client)
    bob = second_user(client)
    code = client.post("/api/orgs/1/invites").json()["code"]
    barrier = Barrier(2)

    def accept():
        """Submit the same invitation from both workers at once."""
        barrier.wait(timeout=5)
        return bob.post(f"/api/invites/{code}/accept").status_code

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = [pool.submit(accept) for _ in range(2)]
        assert [future.result(timeout=5) for future in results] == [200, 200]


def test_live_cards_load_only_recent_turns(client, engine):
    """A long session keeps its total count without hydrating all historical turns."""
    from sqlalchemy import event
    from app.board import build_cards

    headers = setup_org(client)
    send(client, headers, "SessionStart")
    with Session(engine) as db:
        db.add_all(
            Turn(session_id=1, external_id=f"p{i}", goal=f"Turn {i}")
            for i in range(120)
        )
        db.commit()
    with Session(engine) as db:
        loaded = []

        def track(_db, row):
            """Count ORM turn materializations for the live-card query."""
            if isinstance(row, Turn):
                loaded.append(row.id)

        event.listen(db, "loaded_as_persistent", track)
        card = build_cards(db, [db.get(AgentSession, 1)])[0]
        assert len(loaded) == 5
        assert card.turn_count == 120
        assert [turn.goal for turn in card.turns] == [
            f"Turn {i}" for i in range(119, 114, -1)
        ]
    assert len(client.get("/api/orgs/1/sessions/1").json()["turns"]) == 120
