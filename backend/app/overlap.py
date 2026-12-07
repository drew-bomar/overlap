"""Stage 1 of the analyst: spot overlapping work with plain SQL, on every edit.

When a session edits a file, look for other open sessions in the same repo that have
also edited it. Each such pair of sessions gets one conflict flag listing every file
they share; later overlaps update that same flag instead of creating new ones.
Stage 2 (the LLM analyst) refines the severity and explanation afterwards.

Lifecycle: open -> landed (one side ran `git push`, so the other side should pull or
rebase) -> closed (the other side pushed too, both sessions ended, or someone
dismissed it). A closed pair can be flagged again if they overlap anew.
"""

import re
from datetime import datetime, timedelta, timezone

from pydantic import BaseModel
from sqlalchemy import select, text
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app.models import AgentSession, ConflictFlag, Repo, SessionEvent, Turn, User
from app.realtime import publish

EDIT_KINDS = ("edit", "write")
# docs and notes rarely cause real merge pain, so overlapping only on these is "low"
LOW_RISK = re.compile(
    r"(^|/)docs?/|(^|/)(README|CHANGELOG)[^/]*$|\.(md|rst|txt)$", re.I
)
HIGH_FILE_COUNT = 3
CLOSED_WINDOW = timedelta(days=7)  # how far back the Flags page's Closed tab looks


class FlagSide(BaseModel):
    session_id: int
    user_id: int
    user_name: str
    branch: str | None
    turn_id: int
    goal: str | None
    summary: str | None  # the agent's one-line summary of that turn, once it finished


class FlagOut(BaseModel):
    id: int
    repo_id: int
    severity: str
    status: str
    closed_reason: str | None  # dismissed / pushed / ended, once closed
    title: str
    files: list[str]
    file_notes: dict[str, str]  # path -> the analyst's note; may be missing paths
    explanation: str
    sides: list[FlagSide]  # always two: session_a then session_b
    landed_session_id: int | None  # the side that pushed first, once landed
    analyst: str  # "rules", "mock", or the Claude model that wrote the explanation
    created_at: datetime
    updated_at: datetime


def severity_for(files: list[str], same_branch: bool) -> str:
    """Stage 1 severity: low if only docs overlap; high for the same branch or many
    shared code files (both are near-certain merge conflicts); medium otherwise."""
    code = [f for f in files if not LOW_RISK.search(f)]
    if not code:
        return "low"
    if same_branch or len(code) >= HIGH_FILE_COUNT:
        return "high"
    return "medium"


def default_title(files: list[str]) -> str:
    """A title from file names, until the analyst names the work ("Overlap in cart.py")."""
    names = [f.rsplit("/", 1)[-1] for f in files]
    if len(names) == 1:
        title = f"Overlap in {names[0]}"
    elif len(names) == 2:
        title = f"Overlap in {names[0]} and {names[1]}"
    else:
        title = f"Overlap in {names[0]} and {len(names) - 1} more files"
    return title[:80]


def explain(a: FlagSide, b: FlagSide, files: list[str]) -> str:
    """Plain-language summary of the overlap; the LLM analyst replaces it with a judgment."""
    shown = ", ".join(files[:3]) + (
        f" and {len(files) - 3} more" if len(files) > 3 else ""
    )

    def side(s: FlagSide) -> str:
        goal = f'"{s.goal}"' if s.goal else "an unnamed task"
        return (
            f"{s.user_name} is working on {goal} on {s.branch or 'an unknown branch'}"
        )

    return f"Both sessions edited {shown}. {side(a)}; {side(b)}."


def last_edit_turn(db: Session, session_id: int, files: list[str]) -> int | None:
    """The most recent turn in which this session edited any of these files."""
    return db.scalar(
        select(SessionEvent.turn_id)
        .where(
            SessionEvent.session_id == session_id,
            SessionEvent.kind.in_(EDIT_KINDS),
            SessionEvent.target.in_(files),
            SessionEvent.turn_id.is_not(None),
        )
        .order_by(SessionEvent.id.desc())
        .limit(1)
    )


def find_overlaps(
    db: Session, session: AgentSession, files: list[str]
) -> dict[int, set[str]]:
    """Other open sessions in the same repo that also edited any of `files`.

    Returns {other session id: the files it shares with `session`}.
    """
    rows = db.execute(
        select(SessionEvent.session_id, SessionEvent.target)
        .join(AgentSession, AgentSession.id == SessionEvent.session_id)
        .where(
            AgentSession.repo_id == session.repo_id,
            AgentSession.id != session.id,
            AgentSession.status != "ended",
            SessionEvent.kind.in_(EDIT_KINDS),
            SessionEvent.target.in_(files),
        )
        .distinct()
    )
    shared: dict[int, set[str]] = {}
    for other_id, path in rows:
        shared.setdefault(other_id, set()).add(path)
    return shared


def flag_sides(db: Session, flag: ConflictFlag) -> list[FlagSide]:
    """Describe both sessions of a flag: who, which branch, and the turn involved."""
    sides = []
    for session_id, turn_id in (
        (flag.session_a_id, flag.turn_a_id),
        (flag.session_b_id, flag.turn_b_id),
    ):
        session = db.get(AgentSession, session_id)
        user = db.get(User, session.user_id)
        turn = db.get(Turn, turn_id)
        sides.append(
            FlagSide(
                session_id=session_id,
                user_id=user.id,
                user_name=user.display_name,
                branch=session.branch,
                turn_id=turn_id,
                goal=turn.goal if turn else None,
                summary=turn.summary if turn else None,
            )
        )
    return sides


def flag_out(db: Session, flag: ConflictFlag) -> FlagOut:
    """The JSON shape dashboards get for a flag (snapshot and live messages)."""
    repo_id = db.scalar(
        select(AgentSession.repo_id).where(AgentSession.id == flag.session_a_id)
    )
    return FlagOut(
        id=flag.id,
        repo_id=repo_id,
        severity=flag.severity,
        status=flag.status,
        closed_reason=flag.closed_reason,
        title=flag.title or default_title(flag.files),
        files=flag.files,
        file_notes=flag.file_notes or {},
        explanation=flag.explanation,
        sides=flag_sides(db, flag),
        landed_session_id=flag.landed_session_id,
        analyst=flag.analyst,
        created_at=flag.created_at,
        updated_at=flag.updated_at,
    )


def upsert_flag(
    db: Session, session: AgentSession, other_id: int, shared: set[str]
) -> tuple[ConflictFlag, bool] | None:
    """Create the pair's flag, or merge new shared files into its existing one.

    Returns (flag, created) if anything changed, else None. The pair is stored with
    the smaller session id first, so (a, b) and (b, a) are the same flag.
    """
    a_id, b_id = sorted((session.id, other_id))
    open_flag = select(ConflictFlag).where(
        ConflictFlag.session_a_id == a_id,
        ConflictFlag.session_b_id == b_id,
        ConflictFlag.status != "closed",
    )
    flag = db.scalar(open_flag)
    files = sorted(shared | set(flag.files if flag else []))
    if flag is not None and files == flag.files:
        return None  # nothing new: same files already flagged

    turn_a = last_edit_turn(db, a_id, files)
    turn_b = last_edit_turn(db, b_id, files)
    if turn_a is None or turn_b is None:
        return None  # edits outside any turn (no prompt yet); nothing to point at
    a, b = db.get(AgentSession, a_id), db.get(AgentSession, b_id)
    severity = severity_for(files, a.branch is not None and a.branch == b.branch)

    created = flag is None
    if created:
        # if two hooks race to create the same pair's flag, the loser does nothing
        db.execute(
            insert(ConflictFlag)
            .values(
                session_a_id=a_id,
                session_b_id=b_id,
                turn_a_id=turn_a,
                turn_b_id=turn_b,
                files=files,
                severity=severity,
                explanation="",
            )
            .on_conflict_do_nothing(
                index_elements=["session_a_id", "session_b_id"],
                index_where=text("status != 'closed'"),
            )
        )
        flag = db.scalar(open_flag)
    flag.files = files
    flag.turn_a_id, flag.turn_b_id = turn_a, turn_b
    flag.severity = severity
    sides = flag_sides(db, flag)
    flag.explanation = explain(sides[0], sides[1], files)
    flag.title = default_title(files)
    flag.file_notes = {}
    flag.analyst = "rules"  # until Stage 2 re-judges the new file set
    return flag, created


def detect(
    db: Session, session: AgentSession, event_ids: list[int]
) -> list[tuple[ConflictFlag, bool]]:
    """Run Stage 1 for the edits just stored. Does not commit.

    Returns the flags that were created or changed, for the caller to publish after
    committing.
    """
    if session.status == "ended" or not event_ids:
        return []
    files = list(
        db.scalars(
            select(SessionEvent.target)
            .where(
                SessionEvent.id.in_(event_ids),
                SessionEvent.kind.in_(EDIT_KINDS),
                SessionEvent.target.is_not(None),
            )
            .distinct()
        )
    )
    if not files:
        return []
    db.flush()  # make the new events visible to the queries below
    changed = []
    for other_id, shared in find_overlaps(db, session, files).items():
        result = upsert_flag(db, session, other_id, shared)
        if result:
            changed.append(result)
    return changed


def publish_flags(db: Session, changed: list[tuple[ConflictFlag, bool]]) -> None:
    """Send flag.created / flag.updated to the org's dashboards. Call after committing."""
    for flag, created in changed:
        db.refresh(flag)  # pick up server-set timestamps
        data = flag_out(db, flag)
        org_id = db.scalar(select(Repo.org_id).where(Repo.id == data.repo_id))
        publish(
            org_id,
            "flag.created" if created else "flag.updated",
            data.model_dump(mode="json"),
        )


def open_flags(db: Session, org_id: int, repo_id: int | None = None) -> list[FlagOut]:
    """Unclosed flags in the org (optionally one repo), newest activity first."""
    query = (
        select(ConflictFlag)
        .join(AgentSession, AgentSession.id == ConflictFlag.session_a_id)
        .join(Repo, Repo.id == AgentSession.repo_id)
        .where(Repo.org_id == org_id, ConflictFlag.status != "closed")
        .order_by(ConflictFlag.updated_at.desc())
    )
    if repo_id is not None:
        query = query.where(Repo.id == repo_id)
    return [flag_out(db, flag) for flag in db.scalars(query)]


def closed_flags(
    db: Session, org_id: int, repo_id: int | None = None, limit: int = 50
) -> list[FlagOut]:
    """Flags closed in the last week (the Flags page's Closed tab), newest first."""
    since = datetime.now(timezone.utc) - CLOSED_WINDOW
    query = (
        select(ConflictFlag)
        .join(AgentSession, AgentSession.id == ConflictFlag.session_a_id)
        .join(Repo, Repo.id == AgentSession.repo_id)
        .where(
            Repo.org_id == org_id,
            ConflictFlag.status == "closed",
            ConflictFlag.updated_at >= since,
        )
        .order_by(ConflictFlag.updated_at.desc())
        .limit(limit)
    )
    if repo_id is not None:
        query = query.where(Repo.id == repo_id)
    return [flag_out(db, flag) for flag in db.scalars(query)]


def unclosed_flags_for(db: Session, session_ids: list[int]) -> list[ConflictFlag]:
    """Every open or landed flag that involves any of these sessions."""
    return list(
        db.scalars(
            select(ConflictFlag)
            .where(
                ConflictFlag.status != "closed",
                (ConflictFlag.session_a_id.in_(session_ids))
                | (ConflictFlag.session_b_id.in_(session_ids)),
            )
            .order_by(ConflictFlag.id)
            .with_for_update()
        )
    )


def on_push(db: Session, session: AgentSession) -> list[tuple[ConflictFlag, bool]]:
    """A session pushed. Its open flags become landed (the other side must now pull or
    rebase); a landed flag closes once the other side pushes too. Does not commit."""
    changed = []
    for flag in unclosed_flags_for(db, [session.id]):
        if flag.status == "open":
            flag.status = "landed"
            flag.landed_session_id = session.id
        elif flag.landed_session_id != session.id:
            flag.status = "closed"  # both sides have pushed; git resolves the rest
            flag.closed_reason = "pushed"
        else:
            continue  # the same side pushed again
        changed.append((flag, False))
    return changed


def on_sessions_ended(
    db: Session, session_ids: list[int]
) -> list[tuple[ConflictFlag, bool]]:
    """Close flags that nobody can act on anymore: both sessions ended, or the flag
    landed and the side that still had to pull has ended. Does not commit."""
    changed = []
    for flag in unclosed_flags_for(db, session_ids):
        a = db.get(AgentSession, flag.session_a_id)
        b = db.get(AgentSession, flag.session_b_id)
        waiting = b if flag.landed_session_id == a.id else a
        both_done = a.status == "ended" and b.status == "ended"
        if both_done or (flag.status == "landed" and waiting.status == "ended"):
            flag.status = "closed"
            flag.closed_reason = "ended"
            changed.append((flag, False))
    return changed


def dismiss(db: Session, flag: ConflictFlag) -> list[tuple[ConflictFlag, bool]]:
    """Someone on the team says this overlap is fine. Does not commit."""
    db.refresh(flag, with_for_update=True)
    if flag.status == "closed":
        return []
    flag.status = "closed"
    flag.closed_reason = "dismissed"
    return [(flag, False)]


def org_flag(db: Session, org_id: int, flag_id: int) -> ConflictFlag | None:
    """A flag by id, only if it belongs to this org."""
    return db.scalar(
        select(ConflictFlag)
        .join(AgentSession, AgentSession.id == ConflictFlag.session_a_id)
        .join(Repo, Repo.id == AgentSession.repo_id)
        .where(ConflictFlag.id == flag_id, Repo.org_id == org_id)
    )


def ended_with_open_flags(db: Session) -> list[int]:
    """Ended sessions that still have unclosed flags (the sweeper re-checks these)."""
    ids = set()
    for flag in db.scalars(select(ConflictFlag).where(ConflictFlag.status != "closed")):
        for session_id in (flag.session_a_id, flag.session_b_id):
            if db.get(AgentSession, session_id).status == "ended":
                ids.add(session_id)
    return sorted(ids)
