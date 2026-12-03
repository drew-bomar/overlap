"""What the dashboard shows: one card per agent session, built the same way for the
snapshot endpoint and for live session.updated messages so the two never disagree."""

from datetime import datetime, timedelta, timezone

from pydantic import BaseModel, ConfigDict
from sqlalchemy import func, or_, select
from sqlalchemy.dialects.postgresql import distinct_on
from sqlalchemy.orm import Session

from app.models import AgentSession, Repo, SessionEvent, Turn, User
from app.realtime import publish

EDIT_KINDS = ("edit", "write")
# ended sessions stay on the board this long so you can see what just finished
RECENT = timedelta(hours=12)
MAX_SESSIONS = 100


class TurnOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    goal: str | None
    summary: str | None
    started_at: datetime
    ended_at: datetime | None


class FileTouch(BaseModel):
    path: str
    edits: int
    last_at: datetime


class SessionCard(BaseModel):
    id: int
    user_id: int
    user_name: str
    repo_id: int
    repo: str
    agent_kind: str
    branch: str | None
    base_commit: str | None
    status: str
    started_at: datetime
    last_event_at: datetime
    turn: TurnOut | None  # the latest turn: what the agent is (or was last) working on
    files: list[FileTouch]  # files edited this session, most recent first


class EventOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    session_id: int
    turn_id: int | None
    kind: str | None
    target: str | None
    created_at: datetime


class BoardOut(BaseModel):
    seq: int
    sessions: list[SessionCard]


def board_sessions(db: Session, org_id: int) -> list[AgentSession]:
    """Sessions that belong on the org's board: everything still open, plus ones that
    ended within RECENT. Newest activity first."""
    cutoff = datetime.now(timezone.utc) - RECENT
    return list(
        db.scalars(
            select(AgentSession)
            .join(Repo, Repo.id == AgentSession.repo_id)
            .where(
                Repo.org_id == org_id,
                or_(
                    AgentSession.status != "ended",
                    AgentSession.last_event_at >= cutoff,
                ),
            )
            .order_by(AgentSession.last_event_at.desc())
            .limit(MAX_SESSIONS)
        )
    )


def build_cards(db: Session, sessions: list[AgentSession]) -> list[SessionCard]:
    """Turn session rows into dashboard cards, keeping the input order.

    Uses a fixed handful of queries no matter how many sessions there are, rather
    than several queries per session.
    """
    if not sessions:
        return []
    ids = [s.id for s in sessions]
    users = {
        u.id: u
        for u in db.scalars(
            select(User).where(User.id.in_({s.user_id for s in sessions}))
        )
    }
    repos = {
        r.id: r
        for r in db.scalars(
            select(Repo).where(Repo.id.in_({s.repo_id for s in sessions}))
        )
    }
    # DISTINCT ON (Postgres): keep only the newest turn of each session
    latest = {
        t.session_id: t
        for t in db.scalars(
            select(Turn)
            .where(Turn.session_id.in_(ids))
            .order_by(Turn.session_id, Turn.id.desc())
            .ext(distinct_on(Turn.session_id))
        )
    }
    last_at = func.max(SessionEvent.created_at)
    files: dict[int, list[FileTouch]] = {i: [] for i in ids}
    for session_id, path, edits, at in db.execute(
        select(SessionEvent.session_id, SessionEvent.target, func.count(), last_at)
        .where(
            SessionEvent.session_id.in_(ids),
            SessionEvent.kind.in_(EDIT_KINDS),
            SessionEvent.target.is_not(None),
        )
        .group_by(SessionEvent.session_id, SessionEvent.target)
        .order_by(last_at.desc())
    ):
        files[session_id].append(FileTouch(path=path, edits=edits, last_at=at))

    return [
        SessionCard(
            id=s.id,
            user_id=s.user_id,
            user_name=users[s.user_id].display_name,
            repo_id=s.repo_id,
            repo=repos[s.repo_id].remote,
            agent_kind=s.agent_kind,
            branch=s.branch,
            base_commit=s.base_commit,
            status=s.status,
            started_at=s.started_at,
            last_event_at=s.last_event_at,
            turn=TurnOut.model_validate(latest[s.id]) if s.id in latest else None,
            files=files[s.id],
        )
        for s in sessions
    ]


def publish_sessions(db: Session, session_ids: list[int]) -> None:
    """Send a fresh session.updated card for each session to its org's dashboards.

    Call after committing. The card replaces the browser's old copy of that session.
    """
    if not session_ids:
        return
    rows = db.execute(
        select(AgentSession, Repo.org_id)
        .join(Repo, Repo.id == AgentSession.repo_id)
        .where(AgentSession.id.in_(session_ids))
    ).all()
    org_of = {session.id: org_id for session, org_id in rows}
    for card in build_cards(db, [session for session, _ in rows]):
        publish(org_of[card.id], "session.updated", card.model_dump(mode="json"))


def publish_events(db: Session, event_ids: list[int]) -> None:
    """Send an event.created message for each newly stored tool event (for live activity feeds)."""
    if not event_ids:
        return
    rows = db.execute(
        select(SessionEvent, Repo.org_id)
        .join(AgentSession, AgentSession.id == SessionEvent.session_id)
        .join(Repo, Repo.id == AgentSession.repo_id)
        .where(SessionEvent.id.in_(event_ids))
        .order_by(SessionEvent.id)
    )
    for event, org_id in rows:
        data = EventOut.model_validate(event).model_dump(mode="json")
        publish(org_id, "event.created", data)
