from datetime import datetime, timezone

from fastapi import APIRouter, BackgroundTasks, HTTPException
from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app.adapters import claude_code
from app.analyst import analyze_flags
from app.board import publish_events, publish_sessions, update_repo_files
from app.deps import DbSession, TokenAuth
from app.models import AgentSession, ApiToken, Repo, SessionEvent, Turn
from app.overlap import detect, on_push, on_sessions_ended, publish_flags
from app.realtime import publish
from app.remotes import normalize_remote
from app.schemas import GitContext, IngestRequest, NormalizedEvent

router = APIRouter(prefix="/api/ingest", tags=["ingest"])

# agent_kind -> adapter; a Codex adapter would be one more line here
ADAPTERS = {"claude_code": claude_code.normalize}


def find_repo(db: Session, org_id: int, remote: str | None) -> Repo | None:
    """Find the connected repo matching the hook's git remote within the token's org.

    Returns None if the remote is missing, unparseable, or not connected to this org.
    """
    if not remote:
        return None
    try:
        normalized = normalize_remote(remote)
    except ValueError:
        return None
    return db.scalar(
        # Serialize edits in a repo so simultaneous first edits see each other.
        select(Repo)
        .where(Repo.org_id == org_id, Repo.remote == normalized)
        .with_for_update()
    )


def get_or_create_session(
    db: Session, token: ApiToken, repo: Repo, agent_kind: str, external_id: str
) -> AgentSession:
    """Return our AgentSession row for this agent session, creating it on first sight.

    external_id is the agent's own session id; together with user, repo and
    agent_kind it uniquely identifies one session.
    """
    key = {
        "user_id": token.user_id,
        "repo_id": repo.id,
        "agent_kind": agent_kind,
        "external_id": external_id,
    }
    session = db.scalar(select(AgentSession).filter_by(**key))
    if session is None:
        # insert if new; if two hooks race to create it, the loser does nothing
        db.execute(insert(AgentSession).values(**key).on_conflict_do_nothing())
        session = db.scalar(select(AgentSession).filter_by(**key))
    return session


def current_turn(
    db: Session, session: AgentSession, external_id: str | None
) -> Turn | None:
    """Find the turn an event belongs to: by prompt_id if given, else the newest open turn.

    Returns None if the session has no matching turn (e.g. events before the first prompt).
    """
    query = select(Turn).where(Turn.session_id == session.id)
    if external_id:
        query = query.where(Turn.external_id == external_id)
    else:
        query = query.where(Turn.ended_at.is_(None)).order_by(Turn.id.desc())
    return db.scalars(query).first()


def close_open_turns(db: Session, session: AgentSession, now: datetime) -> None:
    """Mark every unfinished turn in the session as ended at `now`.

    Used when a new prompt or SessionEnd arrives, so a lost Stop hook can't leave a turn open forever.
    """
    for turn in db.scalars(
        select(Turn).where(Turn.session_id == session.id, Turn.ended_at.is_(None))
    ):
        turn.ended_at = now


def record_changed_files(
    db: Session, session: AgentSession, turn: Turn | None, files: list[str]
) -> list[int]:
    """Store files a Bash command changed as edit events, once per file per turn.

    `files` comes from the hook's before/after check, so these are edits made through
    shell commands rather than the Edit tool. Returns the ids of the new event rows.
    """
    added = []
    for path in dict.fromkeys(path[:500] for path in files):
        already = db.scalar(
            select(SessionEvent.id).where(
                SessionEvent.session_id == session.id,
                SessionEvent.turn_id == (turn.id if turn else None),
                SessionEvent.kind == "edit",
                SessionEvent.target == path,
            )
        )
        if already is None:
            row = SessionEvent(
                session_id=session.id,
                turn_id=turn.id if turn else None,
                event_type="tool_use",
                kind="edit",
                target=path[:500],
                branch=session.branch,
                base_commit=session.base_commit,
            )
            db.add(row)
            added.append(row)
    db.flush()  # assigns ids to the new rows
    return [row.id for row in added]


def apply_event(
    db: Session, session: AgentSession, event: NormalizedEvent, git: GitContext
) -> list[int]:
    """Update the database for one normalized event: session status, turns, and tool events.

    Does not commit; the caller commits once everything for the request succeeded.
    Returns the ids of any new tool event rows, so the caller can publish them.
    """
    new_events: list[int] = []
    now = datetime.now(timezone.utc)
    session.last_event_at = now
    session.branch = git.branch or session.branch
    session.base_commit = git.base_commit or session.base_commit

    match event.event_type:
        case "session_start":
            session.status = "idle"
        case "prompt":
            if (
                event.turn_external_id is None
                or current_turn(db, session, event.turn_external_id) is None
            ):
                close_open_turns(db, session, now)
                db.add(
                    Turn(
                        session_id=session.id,
                        external_id=event.turn_external_id,
                        goal=event.goal,
                    )
                )
            session.status = "active"
        case "tool_use":
            turn = current_turn(db, session, event.turn_external_id)
            # a retried hook resends the same tool_use_id; store it once
            event_id = db.scalar(
                insert(SessionEvent)
                .values(
                    session_id=session.id,
                    turn_id=turn.id if turn else None,
                    event_type=event.event_type,
                    tool_use_id=event.tool_use_id,
                    kind=event.kind,
                    target=event.target,
                    branch=session.branch,
                    base_commit=session.base_commit,
                )
                .on_conflict_do_nothing()
                .returning(SessionEvent.id)
            )
            if event_id is not None:  # None = a retry we already stored
                new_events.append(event_id)
            new_events += record_changed_files(db, session, turn, git.changed_files)
            session.status = "active"
        case "stop":
            turn = current_turn(db, session, event.turn_external_id)
            if turn:
                turn.summary = event.summary
                turn.ended_at = now
            session.status = "idle"
        case "session_end":
            close_open_turns(db, session, now)
            session.status = "ended"
        case "pre_tool":
            pass  # nothing stored; Phase 5 answers with warnings here
    return new_events


@router.post("", status_code=202)
def ingest(
    body: IngestRequest, token: TokenAuth, db: DbSession, background: BackgroundTasks
):
    """Endpoint the hook script posts every agent event to.

    Returns {"status": ...}: "ignored" (adapter skipped it), "dropped" (repo not
    connected to the token's org), or "stored".
    """
    adapter = ADAPTERS.get(body.agent_kind)
    try:
        event = adapter(body.payload, body.git.root) if adapter else None
    except ValidationError:
        raise HTTPException(422, "Invalid hook identifiers")
    if event is None:
        return {"status": "ignored"}

    repo = find_repo(db, token.org_id, body.git.remote)
    if repo is None:
        # repo not connected to this org: drop it, never store private work
        return {"status": "dropped"}

    session = get_or_create_session(
        db, token, repo, body.agent_kind, event.external_session_id
    )
    new_events = apply_event(db, session, event, body.git)
    # Stage 1 analyst: did these edits overlap another open session's work?
    detected = detect(db, session, new_events)
    flags = list(detected)
    # flag lifecycle: a push lands this session's flags; an ending may close them
    if event.event_type == "tool_use" and event.kind == "push" and new_events:
        flags += on_push(db, session)
    if event.event_type == "session_end":
        flags += on_sessions_ended(db, [session.id])
    files_changed = body.repo_files is not None and update_repo_files(
        db, repo, body.repo_files
    )
    db.commit()
    # tell dashboards only after the commit, so they never show unsaved data;
    # pre_tool changes nothing on the board, so skip it (halves the traffic)
    if event.event_type != "pre_tool":
        publish_events(db, new_events)
        publish_sessions(db, [session.id])
        publish_flags(db, flags)
    if detected:
        # Stage 2 analyst runs after the response is sent, so the hook never waits
        ids = [flag.id for flag, _ in detected]
        background.add_task(analyze_flags, ids, db.get_bind())
    if files_changed:
        # small ping, not the list itself; dashboards refetch /repos/{id}/files
        publish(repo.org_id, "repo.files", {"repo_id": repo.id})
    return {"status": "stored"}
