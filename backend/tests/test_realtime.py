from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import update
from sqlalchemy.orm import Session
from starlette.websockets import WebSocketDisconnect

from app.board import publish_sessions
from app.main import app
from app.models import AgentSession
from app.realtime import hub
from app.sweeper import sweep_inactive
from tests.test_ingest import edit, send, setup_org
from tests.test_orgs import second_user

WS = "/ws?org_id=1"


@pytest.fixture(autouse=True)
def fresh_counters():
    """Each test gets new database ids, so restart the per-org seq counters too."""
    hub._seq.clear()


def receive_types(ws, count):
    """Read `count` messages and return them keyed by type."""
    messages = [ws.receive_json() for _ in range(count)]
    return {m["type"]: m for m in messages}, [m["seq"] for m in messages]


def test_socket_rejects_logged_out(client):
    setup_org(client)
    with pytest.raises(WebSocketDisconnect) as err:
        with TestClient(app).websocket_connect(WS) as ws:
            ws.receive_json()
    assert err.value.code == 4401


def test_socket_rejects_non_member(client):
    setup_org(client)
    with pytest.raises(WebSocketDisconnect) as err:
        with second_user(client).websocket_connect(WS) as ws:
            ws.receive_json()
    assert err.value.code == 4404


def test_ingest_pushes_session_and_events(client):
    headers = setup_org(client)
    with client.websocket_connect(WS) as ws:
        send(client, headers, "SessionStart")
        message = ws.receive_json()
        assert message["seq"] == 2  # repo connection published seq 1
        assert message["type"] == "session.updated"
        assert message["data"]["status"] == "idle"
        assert message["data"]["branch"] == "feat/refunds"

        send(client, headers, "UserPromptSubmit", prompt_id="p1", prompt="Refunds")
        send(client, headers, "PreToolUse", **edit("shop/billing.py"))  # not pushed
        send(client, headers, "PostToolUse", **edit("shop/billing.py"))
        prompt = ws.receive_json()
        assert prompt["data"]["turns"][0]["goal"] == "Refunds"
        assert prompt["data"]["activity"] == "thinking"
        by_type, seqs = receive_types(ws, 2)
        assert seqs == [4, 5]  # no gap: PreToolUse published nothing
        assert by_type["event.created"]["data"]["target"] == "shop/billing.py"
        card = by_type["session.updated"]["data"]
        assert card["status"] == "active"
        assert card["activity"] == "editing"
        assert [f["path"] for f in card["files"]] == ["shop/billing.py"]
        assert [f["path"] for f in card["turns"][0]["files"]] == ["shop/billing.py"]


def test_board_snapshot_matches_live_cards(client):
    headers = setup_org(client)
    send(client, headers, "SessionStart")
    send(client, headers, "UserPromptSubmit", prompt_id="p1", prompt="Refunds")
    send(client, headers, "PostToolUse", **edit("shop/billing.py"))
    send(client, headers, "PostToolUse", **edit("shop/billing.py", "tu2"))

    board = client.get("/api/orgs/1/board").json()
    # repo connection, start, prompt, then 2 messages (event + card) per edit
    assert board["seq"] == 7
    (card,) = board["sessions"]
    assert card["user_name"] == "alice"
    assert card["repo"] == "github.com/drew/overlap-demo"
    assert card["turns"][0]["goal"] == "Refunds"
    assert card["files"][0]["path"] == "shop/billing.py"
    assert card["files"][0]["edits"] == 2


def test_board_requires_membership(client):
    setup_org(client)
    assert second_user(client).get("/api/orgs/1/board").status_code == 404


def test_swept_sessions_are_pushed_as_ended(client, engine):
    headers = setup_org(client)
    send(client, headers, "SessionStart")
    with client.websocket_connect(WS) as ws:
        with Session(engine) as db:
            old = datetime.now(timezone.utc) - timedelta(hours=2)
            db.execute(update(AgentSession).values(last_event_at=old))
            db.commit()
            publish_sessions(db, sweep_inactive(db))
        message = ws.receive_json()
        assert message["type"] == "session.updated"
        assert message["data"]["status"] == "ended"


def bash_call(command, tool_use_id, prompt_id="p1"):
    """PostToolUse fields for one Bash command."""
    return {
        "prompt_id": prompt_id,
        "tool_name": "Bash",
        "tool_input": {"command": command},
        "tool_use_id": tool_use_id,
    }


def card(client):
    """The single session card on org 1's board."""
    (only,) = client.get("/api/orgs/1/board").json()["sessions"]
    return only


def test_activity_follows_latest_tool(client):
    headers = setup_org(client)
    send(client, headers, "UserPromptSubmit", prompt_id="p1", prompt="Go")
    send(client, headers, "PostToolUse", **bash_call("python3 -m pytest -q", "b1"))
    assert card(client)["activity"] == "testing"
    send(client, headers, "PostToolUse", **bash_call("ls -la", "b2"))
    assert card(client)["activity"] == "running"
    send(client, headers, "Stop", prompt_id="p1", last_assistant_message="Done")
    assert card(client)["activity"] == "idle"
    # a new prompt with no tool calls yet: the old turn's bash doesn't count
    send(client, headers, "UserPromptSubmit", prompt_id="p2", prompt="Next")
    assert card(client)["activity"] == "thinking"


def test_turns_keep_their_own_files(client):
    headers = setup_org(client)
    send(client, headers, "UserPromptSubmit", prompt_id="p1", prompt="One")
    send(client, headers, "PostToolUse", **edit("a.py", "t1", "p1"))
    send(client, headers, "UserPromptSubmit", prompt_id="p2", prompt="Two")
    send(client, headers, "PostToolUse", **edit("b.py", "t2", "p2"))
    send(client, headers, "PostToolUse", **edit("a.py", "t3", "p2"))
    data = card(client)
    assert data["turn_count"] == 2
    now, prior = data["turns"]
    assert [f["path"] for f in now["files"]] == ["a.py", "b.py"]
    assert [f["path"] for f in prior["files"]] == ["a.py"]
    totals = {f["path"]: f["edits"] for f in data["files"]}
    assert totals == {"a.py": 2, "b.py": 1}


def test_session_detail_and_history(client):
    headers = setup_org(client)
    for i in range(7):
        send(client, headers, "UserPromptSubmit", prompt_id=f"p{i}", prompt=f"T{i}")
    session_id = card(client)["id"]
    assert len(card(client)["turns"]) == 5  # cards show recent turns only
    detail = client.get(f"/api/orgs/1/sessions/{session_id}").json()
    assert [t["goal"] for t in detail["turns"]] == [f"T{i}" for i in range(6, -1, -1)]
    assert client.get("/api/orgs/1/sessions/999").status_code == 404
    history = client.get("/api/orgs/1/sessions").json()
    assert [s["id"] for s in history] == [session_id]
    assert second_user(client).get("/api/orgs/1/sessions").status_code == 404


def test_session_start_stores_repo_files(client):
    headers = setup_org(client)
    body = {
        "agent_kind": "claude_code",
        "git": {"remote": "git@github.com:drew/overlap-demo.git", "root": "/r"},
        "payload": {"session_id": "s1", "hook_event_name": "SessionStart"},
        "repo_files": ["shop/cart.py", "README.md", "shop/cart.py"],
    }
    with client.websocket_connect(WS) as ws:
        client.post("/api/ingest", json=body, headers=headers)
        by_type, _ = receive_types(ws, 2)
        assert by_type["repo.files"]["data"] == {"repo_id": 1}
        files = client.get("/api/orgs/1/repos/1/files").json()
        assert files["files"] == ["README.md", "shop/cart.py"]  # sorted, deduped
        # same list again: nothing changes, so no new repo.files ping
        client.post("/api/ingest", json=body, headers=headers)
        again = client.get("/api/orgs/1/repos/1/files").json()
        assert again["updated_at"] == files["updated_at"]
    assert client.get("/api/orgs/1/repos/2/files").status_code == 404
