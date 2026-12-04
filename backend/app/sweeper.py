import asyncio
from datetime import datetime, timedelta, timezone

from sqlalchemy import update
from sqlalchemy.orm import Session

from app.board import publish_sessions
from app.db import SessionLocal
from app.overlap import ended_with_open_flags, on_sessions_ended, publish_flags
from app.models import AgentSession, Turn

# no events for this long = the developer walked away or closed the terminal without /exit
INACTIVE_AFTER = timedelta(hours=1)
SWEEP_EVERY_SECONDS = 300


def sweep_inactive(db: Session, now: datetime | None = None) -> list[int]:
    """End sessions with no events for INACTIVE_AFTER and close their open turns.

    Returns the ids of the sessions it ended.
    """
    now = now or datetime.now(timezone.utc)
    ended = db.scalars(
        update(AgentSession)
        .where(
            AgentSession.status != "ended",
            AgentSession.last_event_at < now - INACTIVE_AFTER,
        )
        .values(status="ended")
        .returning(AgentSession.id)
    ).all()
    if ended:
        db.execute(
            update(Turn)
            .where(Turn.session_id.in_(ended), Turn.ended_at.is_(None))
            .values(ended_at=now)
        )
    db.commit()
    return list(ended)


def sweep_once() -> list[int]:
    """Run one sweep with its own database session, close flags nobody can act on now,
    and tell dashboards what changed."""
    with SessionLocal() as db:
        ended = sweep_inactive(db)
        # also catches flags left open by older code or a missed SessionEnd
        closed = on_sessions_ended(db, ended + ended_with_open_flags(db))
        db.commit()
        publish_sessions(db, ended)
        publish_flags(db, closed)
        return ended


async def sweep_forever() -> None:
    """Background task started with the app: sweep every SWEEP_EVERY_SECONDS.

    The sweep itself is blocking database work, so it runs in a worker thread
    to keep the server responsive. Errors are swallowed so one bad sweep can't
    kill the loop.
    """
    while True:
        try:
            await asyncio.to_thread(sweep_once)
        except Exception:
            pass
        await asyncio.sleep(SWEEP_EVERY_SECONDS)
