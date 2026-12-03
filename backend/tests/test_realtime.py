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
        assert message["seq"] == 1
        assert message["type"] == "session.updated"
        assert message["data"]["status"] == "idle"
        assert message["data"]["branch"] == "feat/refunds"

        send(client, headers, "UserPromptSubmit", prompt_id="p1", prompt="Refunds")
        send(client, headers, "PreToolUse", **edit("shop/billing.py"))  # not pushed
        send(client, headers, "PostToolUse", **edit("shop/billing.py"))
        prompt = ws.receive_json()
        assert prompt["data"]["turn"]["goal"] == "Refunds"
        by_type, seqs = receive_types(ws, 2)
        assert seqs == [3, 4]  # no gap: PreToolUse published nothing
        assert by_type["event.created"]["data"]["target"] == "shop/billing.py"
        card = by_type["session.updated"]["data"]
        assert card["status"] == "active"
        assert [f["path"] for f in card["files"]] == ["shop/billing.py"]


def test_board_snapshot_matches_live_cards(client):
    headers = setup_org(client)
    send(client, headers, "SessionStart")
    send(client, headers, "UserPromptSubmit", prompt_id="p1", prompt="Refunds")
    send(client, headers, "PostToolUse", **edit("shop/billing.py"))
    send(client, headers, "PostToolUse", **edit("shop/billing.py", "tu2"))

    board = client.get("/api/orgs/1/board").json()
    # start, prompt, then 2 messages (event + card) per edit
    assert board["seq"] == 6
    (card,) = board["sessions"]
    assert card["user_name"] == "alice"
    assert card["repo"] == "github.com/drew/overlap-demo"
    assert card["turn"]["goal"] == "Refunds"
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
