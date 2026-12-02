from datetime import datetime, timedelta, timezone

from sqlalchemy.orm import Session

from app.models import AgentSession, Turn
from app.sweeper import sweep_inactive
from tests.test_ingest import db_rows, send, setup_org


def test_sweeper_ends_only_stale_sessions(client, engine):
    headers = setup_org(client)
    send(client, headers, "UserPromptSubmit", prompt_id="p1", prompt="old work")
    send(client, headers, "UserPromptSubmit", session_id="s2", prompt_id="p9")

    with Session(engine) as db:
        stale = db.get(AgentSession, 1)
        stale.last_event_at = datetime.now(timezone.utc) - timedelta(hours=2)
        db.commit()
        assert sweep_inactive(db) == [1]

    stale, fresh = db_rows(engine, AgentSession)
    assert (stale.status, fresh.status) == ("ended", "active")
    stale_turn, fresh_turn = db_rows(engine, Turn)
    assert stale_turn.ended_at is not None and fresh_turn.ended_at is None


def test_sweeper_skips_already_ended(client, engine):
    headers = setup_org(client)
    send(client, headers, "SessionStart")
    send(client, headers, "SessionEnd")
    later = datetime.now(timezone.utc) + timedelta(hours=3)
    with Session(engine) as db:
        assert sweep_inactive(db, now=later) == []
