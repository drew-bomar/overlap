"""What the dashboard shows: one card per agent session, built the same way for the
snapshot endpoint and for live session.updated messages so the two never disagree."""

import re
from datetime import datetime, timedelta, timezone
from typing import Literal

from pydantic import BaseModel, ConfigDict
from sqlalchemy import func, or_, select
from sqlalchemy.dialects.postgresql import distinct_on
from sqlalchemy.orm import Session

from app.models import AgentSession, Repo, SessionEvent, Turn, User
from app.overlap import FlagOut
from app.realtime import publish

EDIT_KINDS = ("edit", "write")
# ended sessions stay on the board this long so you can see what just finished
RECENT = timedelta(hours=12)
MAX_SESSIONS = 100
CARD_TURNS = 5  # recent turns per card; the session detail endpoint returns all
# a Bash command that looks like running tests (first line of the command)
TEST_COMMAND = re.compile(
    r"\b(pytest|unittest|jest|vitest|mocha|rspec|go test|cargo test|npm (run )?test|"
    r"pnpm test|yarn test|tox|phpunit)\b"
)

Activity = Literal[
    "editing", "testing", "running", "reading", "pushing", "thinking", "idle", "ended"
]


class FileTouch(BaseModel):
    path: str
    edits: int
    last_at: datetime


class TurnOut(BaseModel):
    id: int
    goal: str | None
    summary: str | None
    started_at: datetime
    ended_at: datetime | None
    files: list[FileTouch]  # files edited in this turn, most recent first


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
    activity: Activity  # what the agent is doing right now, from its latest tool call
    started_at: datetime
    last_event_at: datetime
    turn_count: int
    turns: list[TurnOut]  # newest first; turns[0] is the current (or last) turn
    files: list[FileTouch]  # files edited anywhere in the session, most recent first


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
    flags: list[FlagOut]  # unclosed conflict flags


class RepoFilesOut(BaseModel):
    repo_id: int
    files: list[str]  # empty until a hook sends the list
    updated_at: datetime | None


def board_sessions(
    db: Session,
    org_id: int,
    recent: timedelta | None = RECENT,
    repo_id: int | None = None,
    limit: int = MAX_SESSIONS,
) -> list[AgentSession]:
    """Sessions in an org, newest activity first.

    By default: everything still open plus ones that ended within RECENT (the live
    board). recent=None returns ended sessions of any age (the session history list).
    """
    query = (
        select(AgentSession)
        .join(Repo, Repo.id == AgentSession.repo_id)
        .where(Repo.org_id == org_id)
    )
    if recent is not None:
        cutoff = datetime.now(timezone.utc) - recent
        query = query.where(
            or_(AgentSession.status != "ended", AgentSession.last_event_at >= cutoff)
        )
    if repo_id is not None:
        query = query.where(AgentSession.repo_id == repo_id)
    return list(
        db.scalars(query.order_by(AgentSession.last_event_at.desc()).limit(limit))
    )


def activity_of(session: AgentSession, latest_turn_id: int | None, last_event) -> str:
    """Name what the agent is doing from its status and latest stored tool event.

    A tool event from an earlier turn doesn't count: a fresh prompt with no tool
    calls yet means the agent is thinking.
    """
    if session.status in ("ended", "idle"):
        return session.status
    if last_event is None or last_event.turn_id != latest_turn_id:
        return "thinking"
    kind, target = last_event.kind, last_event.target or ""
    if kind in EDIT_KINDS:
        return "editing"
    if kind == "push":
        return "pushing"
    if kind == "bash":
        return "testing" if TEST_COMMAND.search(target) else "running"
    if kind in ("read", "search"):
        return "reading"
    return "thinking"


def build_cards(
    db: Session, sessions: list[AgentSession], turn_limit: int | None = CARD_TURNS
) -> list[SessionCard]:
    """Turn session rows into dashboard cards, keeping the input order.

    turn_limit caps the turns per card (None = all, for the replay page). Uses a fixed
    handful of queries no matter how many sessions there are.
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

    turns: dict[int, list[Turn]] = {i: [] for i in ids}
    counts = dict(
        db.execute(
            select(Turn.session_id, func.count())
            .where(Turn.session_id.in_(ids))
            .group_by(Turn.session_id)
        ).all()
    )
    turn_query = select(Turn).where(Turn.session_id.in_(ids))
    if turn_limit is not None:
        ranked = (
            select(
                Turn.id,
                func.row_number()
                .over(partition_by=Turn.session_id, order_by=Turn.id.desc())
                .label("position"),
            )
            .where(Turn.session_id.in_(ids))
            .subquery()
        )
        turn_query = turn_query.join(ranked, ranked.c.id == Turn.id).where(
            ranked.c.position <= turn_limit
        )
    for turn in db.scalars(turn_query.order_by(Turn.id.desc())):
        turns[turn.session_id].append(turn)

    # DISTINCT ON (Postgres): only the newest tool event of each session
    last_event = {
        e.session_id: e
        for e in db.scalars(
            select(SessionEvent)
            .where(SessionEvent.session_id.in_(ids))
            .order_by(SessionEvent.session_id, SessionEvent.id.desc())
            .ext(distinct_on(SessionEvent.session_id))
        )
    }

    # edits per (session, turn, file); session totals are summed from these below
    last_at = func.max(SessionEvent.created_at)
    turn_files: dict[int | None, list[FileTouch]] = {}
    session_files: dict[int, dict[str, FileTouch]] = {i: {} for i in ids}
    for session_id, turn_id, path, edits, at in db.execute(
        select(
            SessionEvent.session_id,
            SessionEvent.turn_id,
            SessionEvent.target,
            func.count(),
            last_at,
        )
        .where(
            SessionEvent.session_id.in_(ids),
            SessionEvent.kind.in_(EDIT_KINDS),
            SessionEvent.target.is_not(None),
        )
        .group_by(SessionEvent.session_id, SessionEvent.turn_id, SessionEvent.target)
        .order_by(last_at.desc())
    ):
        touch = FileTouch(path=path, edits=edits, last_at=at)
        if turn_id is not None:
            turn_files.setdefault(turn_id, []).append(touch)
        total = session_files[session_id].get(path)
        if total is None:
            session_files[session_id][path] = touch.model_copy()
        else:
            total.edits += edits  # rows arrive newest first, so last_at is already max

    cards = []
    for s in sessions:
        shown = turns[s.id] if turn_limit is None else turns[s.id][:turn_limit]
        latest_id = turns[s.id][0].id if turns[s.id] else None
        cards.append(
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
                activity=activity_of(s, latest_id, last_event.get(s.id)),
                started_at=s.started_at,
                last_event_at=s.last_event_at,
                turn_count=counts.get(s.id, 0),
                turns=[
                    TurnOut(
                        id=t.id,
                        goal=t.goal,
                        summary=t.summary,
                        started_at=t.started_at,
                        ended_at=t.ended_at,
                        files=turn_files.get(t.id, []),
                    )
                    for t in shown
                ],
                files=list(session_files[s.id].values()),
            )
        )
    return cards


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


def update_repo_files(db: Session, repo: Repo, files: list[str]) -> bool:
    """Store the repo's file list if it changed. Returns True when it did (caller publishes)."""
    files = sorted(set(files))
    if repo.files == files:
        return False
    repo.files = files
    repo.files_updated_at = datetime.now(timezone.utc)
    return True
