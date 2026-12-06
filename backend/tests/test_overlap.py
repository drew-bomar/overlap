import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.models import ConflictFlag
from app.overlap import severity_for
from app.realtime import hub
from tests.test_ingest import GIT, db_rows, edit, send, setup_org
from tests.test_orgs import register, second_user


@pytest.fixture(autouse=True)
def fresh_counters():
    hub._seq.clear()


def join_bob(client):
    """Bob joins alice's org and gets his own hook token. Returns (bob client, headers)."""
    bob = second_user(client)
    code = client.post("/api/orgs/1/invites").json()["code"]
    bob.post(f"/api/invites/{code}/accept")
    token = bob.post("/api/orgs/1/tokens").json()["token"]
    return bob, {"Authorization": f"Bearer {token}"}


def start(client, headers, prompt, branch="feat/refunds", prompt_id="p1"):
    """Open a session and its first turn on a branch."""
    git = dict(GIT, branch=branch)
    send(client, headers, "SessionStart", git=git)
    send(
        client, headers, "UserPromptSubmit", git=git, prompt_id=prompt_id, prompt=prompt
    )
    return git


def edit_file(client, headers, git, path, tool_use_id, prompt_id="p1"):
    send(client, headers, "PostToolUse", git=git, **edit(path, tool_use_id, prompt_id))


def test_two_sessions_editing_one_file_get_a_flag(client, engine):
    alice = setup_org(client)
    bob_client, bob = join_bob(client)
    a_git = start(client, alice, "Add refunds", branch="feat/refunds")
    b_git = start(bob_client, bob, "Add discounts", branch="feat/discounts")
    edit_file(client, alice, a_git, "shop/billing.py", "a1")
    assert db_rows(engine, ConflictFlag) == []  # alone on the file so far
    edit_file(bob_client, bob, b_git, "shop/billing.py", "b1")

    (flag,) = db_rows(engine, ConflictFlag)
    assert flag.files == ["shop/billing.py"]
    assert flag.severity == "medium"  # one code file, different branches
    assert flag.status == "open"
    assert "alice" in flag.explanation and '"Add discounts"' in flag.explanation

    board = client.get("/api/orgs/1/board").json()
    (out,) = board["flags"]
    assert [s["user_name"] for s in out["sides"]] == ["alice", "bob"]
    assert [s["goal"] for s in out["sides"]] == ["Add refunds", "Add discounts"]
    assert client.get("/api/orgs/1/flags").json()[0]["id"] == out["id"]


def test_more_shared_files_update_the_same_flag(client, engine):
    alice = setup_org(client)
    bob_client, bob = join_bob(client)
    a_git = start(client, alice, "A")
    b_git = start(bob_client, bob, "B", branch="feat/other")
    for i, path in enumerate(["a.py", "b.py", "c.py"]):
        edit_file(client, alice, a_git, path, f"a{i}")
        edit_file(bob_client, bob, b_git, path, f"b{i}")
    (flag,) = db_rows(engine, ConflictFlag)  # one flag per pair, not per file
    assert flag.files == ["a.py", "b.py", "c.py"]
    assert flag.severity == "high"


def test_flag_messages_are_published(client):
    alice = setup_org(client)
    bob_client, bob = join_bob(client)
    a_git = start(client, alice, "A")
    b_git = start(bob_client, bob, "B")
    edit_file(client, alice, a_git, "x.py", "a1")
    with client.websocket_connect("/ws?org_id=1") as ws:
        edit_file(bob_client, bob, b_git, "x.py", "b1")
        types = [ws.receive_json()["type"] for _ in range(3)]
        assert types == ["event.created", "session.updated", "flag.created"]
        edit_file(bob_client, bob, b_git, "x.py", "b2")  # same file again: no news
        edit_file(client, alice, a_git, "y.py", "a2")
        edit_file(bob_client, bob, b_git, "y.py", "b3")
        types = [ws.receive_json()["type"] for _ in range(7)]
        assert types.count("flag.updated") == 1


def test_ended_sessions_do_not_flag(client, engine):
    alice = setup_org(client)
    bob_client, bob = join_bob(client)
    a_git = start(client, alice, "A")
    edit_file(client, alice, a_git, "x.py", "a1")
    send(client, alice, "SessionEnd", git=a_git)
    b_git = start(bob_client, bob, "B")
    edit_file(bob_client, bob, b_git, "x.py", "b1")
    assert db_rows(engine, ConflictFlag) == []


def test_reads_do_not_flag(client, engine):
    alice = setup_org(client)
    bob_client, bob = join_bob(client)
    a_git = start(client, alice, "A")
    b_git = start(bob_client, bob, "B")
    edit_file(client, alice, a_git, "x.py", "a1")
    read = dict(edit("x.py", "b1"), tool_name="Read")
    send(bob_client, bob, "PostToolUse", git=b_git, **read)
    assert db_rows(engine, ConflictFlag) == []


def test_flags_are_members_only(client):
    setup_org(client)
    assert second_user(client).get("/api/orgs/1/flags").status_code == 404


@pytest.mark.parametrize(
    ("files", "same_branch", "expected"),
    [
        (["README.md", "docs/setup.md"], False, "low"),
        (["shop/billing.py"], False, "medium"),
        (["shop/billing.py"], True, "high"),
        (["a.py", "b.py", "c.py"], False, "high"),
        (["a.py", "b.py", "notes.txt"], False, "medium"),
    ],
)
def test_severity_rules(files, same_branch, expected):
    assert severity_for(files, same_branch) == expected


def push(client, headers, git, tool_use_id, prompt_id="p1"):
    """A Bash `git push` from this session."""
    fields = {
        "prompt_id": prompt_id,
        "tool_name": "Bash",
        "tool_input": {"command": "git push origin HEAD"},
        "tool_use_id": tool_use_id,
    }
    send(client, headers, "PostToolUse", git=git, **fields)


def flagged_pair(client):
    """alice and bob both edit x.py; returns (alice headers, alice git, bob client, bob headers, bob git)."""
    alice = setup_org(client)
    bob_client, bob = join_bob(client)
    a_git = start(client, alice, "A")
    b_git = start(bob_client, bob, "B", branch="feat/other")
    edit_file(client, alice, a_git, "x.py", "a1")
    edit_file(bob_client, bob, b_git, "x.py", "b1")
    return alice, a_git, bob_client, bob, b_git


def test_push_lands_then_second_push_closes(client, engine):
    alice, a_git, bob_client, bob, b_git = flagged_pair(client)
    push(client, alice, a_git, "p-a")
    (flag,) = db_rows(engine, ConflictFlag)
    assert flag.status == "landed"
    assert flag.landed_session_id == 1  # alice's session
    assert client.get("/api/orgs/1/flags").json()[0]["landed_session_id"] == 1
    push(client, alice, a_git, "p-a2")  # same side again: no change
    assert db_rows(engine, ConflictFlag)[0].status == "landed"
    push(bob_client, bob, b_git, "p-b")
    assert db_rows(engine, ConflictFlag)[0].status == "closed"
    assert client.get("/api/orgs/1/flags").json() == []


def test_flag_closes_when_both_sessions_end(client, engine):
    alice, a_git, bob_client, bob, b_git = flagged_pair(client)
    send(client, alice, "SessionEnd", git=a_git)
    assert db_rows(engine, ConflictFlag)[0].status == "open"  # bob still working
    send(bob_client, bob, "SessionEnd", git=b_git)
    assert db_rows(engine, ConflictFlag)[0].status == "closed"


def test_landed_flag_closes_when_the_waiting_side_ends(client, engine):
    alice, a_git, bob_client, bob, b_git = flagged_pair(client)
    push(client, alice, a_git, "p-a")
    send(bob_client, bob, "SessionEnd", git=b_git)
    assert db_rows(engine, ConflictFlag)[0].status == "closed"


def test_closed_pair_can_be_flagged_again(client, engine):
    alice, a_git, bob_client, bob, b_git = flagged_pair(client)
    client.post("/api/orgs/1/flags/1/dismiss")
    edit_file(client, alice, a_git, "y.py", "a2")
    edit_file(bob_client, bob, b_git, "y.py", "b2")
    old, new = db_rows(engine, ConflictFlag)
    assert (old.status, new.status) == ("closed", "open")
    assert new.files == ["y.py"]  # x.py was dismissed as fine, so only the new overlap


def test_dismiss(client, engine):
    flagged_pair(client)
    with client.websocket_connect("/ws?org_id=1") as ws:
        assert client.post("/api/orgs/1/flags/1/dismiss").status_code == 204
        message = ws.receive_json()
        assert message["type"] == "flag.updated"
        assert message["data"]["status"] == "closed"
    assert client.post("/api/orgs/1/flags/1/dismiss").status_code == 204  # idempotent
    assert client.post("/api/orgs/1/flags/99/dismiss").status_code == 404
    outsider = TestClient(app)
    register(outsider, "carol")
    assert outsider.post("/api/orgs/1/flags/1/dismiss").status_code == 404


def test_closed_tab_lists_closed_flags_with_reason(client):
    alice, a_git, bob_client, bob, b_git = flagged_pair(client)
    assert client.get("/api/orgs/1/flags?closed=true").json() == []
    client.post("/api/orgs/1/flags/1/dismiss")
    (flag,) = client.get("/api/orgs/1/flags?closed=true").json()
    assert (flag["status"], flag["closed_reason"]) == ("closed", "dismissed")
    assert flag["title"] == "Overlap in x.py"
    assert [s["summary"] for s in flag["sides"]] == [None, None]  # turns still running


def test_both_pushed_reason(client):
    alice, a_git, bob_client, bob, b_git = flagged_pair(client)
    push(client, alice, a_git, "p-a")
    push(bob_client, bob, b_git, "p-b")
    (flag,) = client.get("/api/orgs/1/flags?closed=true").json()
    assert flag["closed_reason"] == "pushed"
