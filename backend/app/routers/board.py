import asyncio
from typing import Annotated

import anyio
from fastapi import (
    APIRouter,
    Cookie,
    HTTPException,
    Query,
    WebSocket,
    WebSocketDisconnect,
)
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.board import (
    BoardOut,
    RepoFilesOut,
    SessionCard,
    board_sessions,
    build_cards,
)
from app.deps import SESSION_COOKIE, DbSession, Member, user_for_login
from app.models import AgentSession, Membership, Repo
from app.overlap import (
    FlagOut,
    closed_flags,
    dismiss,
    flag_out,
    open_flags,
    org_flag,
    publish_flags,
)
from app.realtime import Connection, hub

router = APIRouter(tags=["board"])

# custom close codes (4000-4999 are free for apps) so the browser knows why
CLOSE_NOT_LOGGED_IN = 4401
CLOSE_NOT_MEMBER = 4404
CLOSE_TOO_SLOW = 4408


@router.get("/api/orgs/{org_id}/board", response_model=BoardOut)
def get_board(org_id: int, member: Member, db: DbSession):
    """Snapshot of the org's board: recent session cards, open flags, and the seq it is current as of.

    seq is read before the query, so the snapshot may already include changes from
    messages numbered after it. Messages replace whole cards, so the browser applying
    those again is harmless.
    """
    seq = hub.current_seq(org_id)
    return BoardOut(
        seq=seq,
        sessions=build_cards(db, board_sessions(db, org_id)),
        flags=open_flags(db, org_id),
    )


@router.get("/api/orgs/{org_id}/flags", response_model=list[FlagOut])
def list_flags(
    org_id: int,
    member: Member,
    db: DbSession,
    repo_id: int | None = None,
    closed: bool = False,
):
    """Conflict flags for the Flags page, newest activity first: unclosed ones, or
    with closed=true the ones closed in the last week."""
    if closed:
        return closed_flags(db, org_id, repo_id)
    return open_flags(db, org_id, repo_id)


@router.post("/api/orgs/{org_id}/flags/{flag_id}/dismiss", status_code=204)
def dismiss_flag(org_id: int, flag_id: int, member: Member, db: DbSession):
    """Close a flag by hand ("this overlap is fine"); any org member may do it."""
    flag = org_flag(db, org_id, flag_id)
    if flag is None:
        raise HTTPException(404, "Flag not found")
    changed = dismiss(db, flag)
    db.commit()
    publish_flags(db, changed)


@router.get("/api/orgs/{org_id}/flags/{flag_id}", response_model=FlagOut)
def get_flag(org_id: int, flag_id: int, member: Member, db: DbSession):
    """Resolve a deep link, including closed flags outside the history window."""
    flag = org_flag(db, org_id, flag_id)
    if flag is None:
        raise HTTPException(404, "Flag not found")
    return flag_out(db, flag)


@router.get("/api/orgs/{org_id}/sessions", response_model=list[SessionCard])
def list_sessions(
    org_id: int,
    member: Member,
    db: DbSession,
    repo_id: int | None = None,
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
):
    """Session history for the Sessions page: every session of any age, newest first."""
    sessions = board_sessions(db, org_id, recent=None, repo_id=repo_id, limit=limit)
    return build_cards(db, sessions)


@router.get("/api/orgs/{org_id}/sessions/{session_id}", response_model=SessionCard)
def get_session(org_id: int, session_id: int, member: Member, db: DbSession):
    """One session's card with every turn (not just the recent few), for turn replay."""
    session = db.scalar(
        select(AgentSession)
        .join(Repo, Repo.id == AgentSession.repo_id)
        .where(AgentSession.id == session_id, Repo.org_id == org_id)
    )
    if session is None:
        raise HTTPException(404, "Session not found")
    return build_cards(db, [session], turn_limit=None)[0]


@router.get("/api/orgs/{org_id}/repos/{repo_id}/files", response_model=RepoFilesOut)
def get_repo_files(org_id: int, repo_id: int, member: Member, db: DbSession):
    """The repo's tracked file paths for the repository map (sent by the hook at SessionStart)."""
    repo = db.get(Repo, repo_id)
    if repo is None or repo.org_id != org_id:
        raise HTTPException(404, "Repo not found")
    return RepoFilesOut(
        repo_id=repo.id, files=repo.files or [], updated_at=repo.files_updated_at
    )


def check_socket_access(db: Session, org_id: int, token: str | None) -> int | None:
    """Return None if the cookie's user may watch this org, else the close code to send.

    Closes the db session afterwards: the socket may stay open for hours, and it
    shouldn't hold a pooled database connection that whole time.
    """
    try:
        user = user_for_login(db, token)
        if user is None:
            return CLOSE_NOT_LOGGED_IN
        if db.get(Membership, (user.id, org_id)) is None:
            return CLOSE_NOT_MEMBER
        return None
    finally:
        db.close()


async def wait_for_close(websocket: WebSocket) -> None:
    """Return when the browser disconnects (it never sends us anything else)."""
    while (await websocket.receive())["type"] != "websocket.disconnect":
        pass


@router.websocket("/ws")
async def board_socket(
    websocket: WebSocket,
    org_id: int,
    db: DbSession,
    token: Annotated[str | None, Cookie(alias=SESSION_COOKIE)] = None,
):
    """Live feed for one org's board: /ws?org_id=1, authenticated by the login cookie.

    Pushes every publish() for that org until the browser leaves. If it falls too far
    behind it is closed with 4408 and should reconnect and reload the snapshot.
    """
    # the lookup is blocking database work; keep it off the event loop
    denied = await asyncio.to_thread(check_socket_access, db, org_id, token)
    if denied:
        await websocket.accept()
        await websocket.close(code=denied)
        return

    conn = Connection(websocket, org_id)
    hub.add(conn)
    too_slow = False

    async def send() -> None:
        """Run the sender; it only returns on its own when the outbox overflowed."""
        nonlocal too_slow
        await conn.send_forever()
        too_slow = True

    try:
        # Subscribe before the client starts its snapshot request on open.
        await websocket.accept()
        # run sending and close-watching side by side; whichever ends first stops both
        async with anyio.create_task_group() as tasks:

            async def until_done(job) -> None:
                """Run one job, then cancel its partner."""
                try:
                    await job()
                except WebSocketDisconnect:
                    pass  # browser vanished mid-send
                tasks.cancel_scope.cancel()

            tasks.start_soon(until_done, send)
            tasks.start_soon(until_done, lambda: wait_for_close(websocket))
        if too_slow:
            await websocket.close(code=CLOSE_TOO_SLOW)
    finally:
        hub.remove(conn)
