"""Real-time fan-out: pushes board updates to every dashboard open on an org.

publish() is the single choke point every live update goes through, so swapping in
Redis for multiple servers later only changes this file. It is safe to call from sync
routes (which FastAPI runs in worker threads) as well as from async code.

Every message is {seq, org_id, type, data}. seq counts up by one per org, so a browser
that sees a gap knows it missed something and reloads the board snapshot. Counters live
in memory and restart at 0 with the server, which is fine: a restart drops every socket,
and browsers always reload the snapshot when they reconnect.
"""

import asyncio
import threading
from collections import defaultdict
from typing import Any

from fastapi import WebSocket

# a browser this many messages behind is cut off; it reconnects and resyncs
QUEUE_LIMIT = 500


class Connection:
    """One open dashboard: its socket, an outbox of messages to send, and the event loop it runs on."""

    def __init__(self, websocket: WebSocket, org_id: int):
        """Must be created inside the socket's async handler so it captures that loop."""
        self.websocket = websocket
        self.org_id = org_id
        self.loop = asyncio.get_running_loop()
        self.outbox: asyncio.Queue[dict[str, Any] | None] = asyncio.Queue(QUEUE_LIMIT)

    def push(self, message: dict[str, Any]) -> None:
        """Queue a message (runs on this connection's loop). If the browser is too far
        behind, throw its backlog away and queue None, which tells the sender to hang up.
        """
        try:
            self.outbox.put_nowait(message)
        except asyncio.QueueFull:
            while not self.outbox.empty():
                self.outbox.get_nowait()
            self.outbox.put_nowait(None)

    async def send_forever(self) -> None:
        """Send queued messages one at a time, in order, until None arrives."""
        while (message := await self.outbox.get()) is not None:
            await self.websocket.send_json(message)


class Hub:
    """Tracks open dashboards per org and each org's sequence counter."""

    def __init__(self):
        """Start with no connections; the lock guards both dicts across threads."""
        self._lock = threading.Lock()
        self._connections: dict[int, set[Connection]] = defaultdict(set)
        self._seq: dict[int, int] = defaultdict(int)

    def add(self, conn: Connection) -> None:
        """Start sending this org's messages to a newly opened dashboard."""
        with self._lock:
            self._connections[conn.org_id].add(conn)

    def remove(self, conn: Connection) -> None:
        """Stop sending to a dashboard that closed."""
        with self._lock:
            self._connections[conn.org_id].discard(conn)

    def current_seq(self, org_id: int) -> int:
        """The seq of the org's most recent message (0 if none since the server started)."""
        with self._lock:
            return self._seq.get(org_id, 0)

    def publish(self, org_id: int, type: str, data: dict[str, Any]) -> None:
        """Number the message and hand it to every dashboard open on this org.

        call_soon_threadsafe is the safe way for a worker thread to ask an event loop
        to run something; doing it inside the lock keeps messages in seq order.
        """
        with self._lock:
            self._seq[org_id] += 1
            message = {
                "seq": self._seq[org_id],
                "org_id": org_id,
                "type": type,
                "data": data,
            }
            for conn in self._connections.get(org_id, ()):
                try:
                    conn.loop.call_soon_threadsafe(conn.push, message)
                except RuntimeError:
                    pass  # that loop already shut down; the socket is gone


hub = Hub()


def publish(org_id: int, type: str, data: dict[str, Any]) -> None:
    """Send one live update to everyone watching this org's board."""
    hub.publish(org_id, type, data)
