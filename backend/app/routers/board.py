import asyncio
from typing import Annotated

import anyio
from fastapi import APIRouter, Cookie, WebSocket, WebSocketDisconnect
from sqlalchemy.orm import Session

from app.board import BoardOut, board_sessions, build_cards
from app.deps import SESSION_COOKIE, DbSession, Member, user_for_login
from app.models import Membership
from app.realtime import Connection, hub

router = APIRouter(tags=["board"])

# custom close codes (4000-4999 are free for apps) so the browser knows why
CLOSE_NOT_LOGGED_IN = 4401
CLOSE_NOT_MEMBER = 4404
CLOSE_TOO_SLOW = 4408


@router.get("/api/orgs/{org_id}/board", response_model=BoardOut)
def get_board(org_id: int, member: Member, db: DbSession):
    """Snapshot of the org's board: recent session cards plus the seq it is current as of.

    seq is read before the query, so the snapshot may already include changes from
    messages numbered after it. Messages replace whole cards, so the browser applying
    those again is harmless.
    """
    seq = hub.current_seq(org_id)
    return BoardOut(seq=seq, sessions=build_cards(db, board_sessions(db, org_id)))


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
    await websocket.accept()
    # the lookup is blocking database work; keep it off the event loop
    denied = await asyncio.to_thread(check_socket_access, db, org_id, token)
    if denied:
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
