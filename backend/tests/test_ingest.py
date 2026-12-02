from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import AgentSession, SessionEvent, Turn
from tests.test_orgs import make_org, register

ROOT = "/Users/alice/overlap-demo"
GIT = {
    "remote": "git@github.com:drew/overlap-demo.git",
    "branch": "feat/refunds",
    "base_commit": "9f1c",
    "root": ROOT,
}


def setup_org(client, connect=True):
    register(client, "alice")
    org_id = make_org(client)
    if connect:
        r = client.post(
            f"/api/orgs/{org_id}/repos",
            json={"remote": "https://github.com/drew/overlap-demo"},
        )
        assert r.status_code == 201
    token = client.post(f"/api/orgs/{org_id}/tokens").json()["token"]
    return {"Authorization": f"Bearer {token}"}


def send(client, headers, hook, git=GIT, **fields):
    payload = {"session_id": "s1", "hook_event_name": hook, **fields}
    body = {"agent_kind": "claude_code", "git": git, "payload": payload}
    return client.post("/api/ingest", json=body, headers=headers)


def edit(file, tool_use_id="tu1", prompt_id="p1"):
    return {
        "prompt_id": prompt_id,
        "tool_name": "Edit",
        "tool_input": {"file_path": f"{ROOT}/{file}"},
        "tool_use_id": tool_use_id,
    }


def db_rows(engine, model):
    with Session(engine) as db:
        return db.scalars(select(model).order_by(model.id)).all()


def test_rejects_missing_or_bad_token(client):
    setup_org(client)
    assert send(client, {}, "SessionStart").status_code == 401
    bad = {"Authorization": "Bearer ovl_nope"}
    assert send(client, bad, "SessionStart").status_code == 401


def test_revoked_token_rejected(client):
    headers = setup_org(client)
    client.delete("/api/orgs/1/tokens/1")
    assert send(client, headers, "SessionStart").status_code == 401


def test_unconnected_repo_dropped(client, engine):
    headers = setup_org(client, connect=False)
    r = send(client, headers, "SessionStart")
    assert r.json() == {"status": "dropped"}
    assert db_rows(engine, AgentSession) == []


def test_unknown_agent_and_hook_ignored(client):
    headers = setup_org(client)
    assert send(client, headers, "Notification").json() == {"status": "ignored"}
    body = {"agent_kind": "codex", "git": GIT, "payload": {"session_id": "s1"}}
    r = client.post("/api/ingest", json=body, headers=headers)
    assert r.json() == {"status": "ignored"}


def test_full_turn_lifecycle(client, engine):
    headers = setup_org(client)
    send(client, headers, "SessionStart")
    send(client, headers, "UserPromptSubmit", prompt_id="p1", prompt="Add refunds")
    [session] = db_rows(engine, AgentSession)
    assert session.status == "active"
    assert session.branch == "feat/refunds"

    assert send(client, headers, "PostToolUse", **edit("billing/charge.py")).json() == {
        "status": "stored"
    }
    send(client, headers, "Stop", prompt_id="p1", last_assistant_message="Done.")

    [turn] = db_rows(engine, Turn)
    assert (turn.external_id, turn.goal, turn.summary) == ("p1", "Add refunds", "Done.")
    assert turn.ended_at is not None
    [event] = db_rows(engine, SessionEvent)
    assert (event.kind, event.target, event.turn_id) == (
        "edit",
        "billing/charge.py",
        turn.id,
    )
    assert db_rows(engine, AgentSession)[0].status == "idle"

    send(client, headers, "SessionEnd")
    assert db_rows(engine, AgentSession)[0].status == "ended"


def test_retried_hooks_stored_once(client, engine):
    headers = setup_org(client)
    send(client, headers, "UserPromptSubmit", prompt_id="p1", prompt="x")
    send(client, headers, "UserPromptSubmit", prompt_id="p1", prompt="x")
    send(client, headers, "PostToolUse", **edit("a.py"))
    send(client, headers, "PostToolUse", **edit("a.py"))
    assert len(db_rows(engine, Turn)) == 1
    assert len(db_rows(engine, SessionEvent)) == 1


def test_new_prompt_closes_previous_turn(client, engine):
    headers = setup_org(client)
    send(client, headers, "UserPromptSubmit", prompt_id="p1", prompt="first")
    send(client, headers, "UserPromptSubmit", prompt_id="p2", prompt="second")
    first, second = db_rows(engine, Turn)
    assert first.ended_at is not None
    assert second.ended_at is None


def test_pre_tool_stores_nothing(client, engine):
    headers = setup_org(client)
    send(client, headers, "PreToolUse", **edit("a.py"))
    assert db_rows(engine, SessionEvent) == []


def test_agent_kit_check_and_download(client):
    headers = setup_org(client)
    assert client.get("/api/agent-kit/check").status_code == 401
    assert client.get("/api/agent-kit/check", headers=headers).json() == {
        "user": "alice",
        "org": "Acme",
    }
    r = client.get("/api/agent-kit/overlap_hook.py")
    assert r.status_code == 200 and "def main" in r.text
    assert client.get("/api/agent-kit/config.py").status_code == 404
    assert client.get("/api/agent-kit/..%2F.env").status_code == 404


def test_bash_changed_files_become_edits_once_per_turn(client, engine):
    headers = setup_org(client)
    send(client, headers, "UserPromptSubmit", prompt_id="p1", prompt="x")
    git = {**GIT, "changed_files": ["shop/billing.py", "tests/test_shop.py"]}
    bash = {
        "prompt_id": "p1",
        "tool_name": "Bash",
        "tool_input": {"command": "python3 - <<'EOF'"},
    }
    send(client, headers, "PostToolUse", git=git, tool_use_id="b1", **bash)
    send(client, headers, "PostToolUse", git=git, tool_use_id="b2", **bash)
    events = [(e.kind, e.target) for e in db_rows(engine, SessionEvent)]
    assert events == [
        ("bash", "python3 - <<'EOF'"),
        ("edit", "shop/billing.py"),
        ("edit", "tests/test_shop.py"),
        ("bash", "python3 - <<'EOF'"),
    ]


def test_repeat_events_do_not_burn_session_ids(client, engine):
    headers = setup_org(client)
    for _ in range(3):
        send(client, headers, "SessionStart")
    send(client, headers, "SessionStart", session_id="s2")
    assert [s.id for s in db_rows(engine, AgentSession)] == [1, 2]
