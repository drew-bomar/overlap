import type { BoardMessage, BoardSnapshot } from "./board";

export type LiveStatus = "connecting" | "live" | "offline";

// One socket and one snapshot request at a time. A generation invalidates work
// from a disconnected socket, including HTTP replies that arrive after restart.
export function startBoardFeed<T extends BoardSnapshot>({
  url,
  snapshot,
  onSnapshot,
  onMessage,
  onStatus,
  onError,
  onDenied,
}: {
  url: string;
  snapshot: (signal: AbortSignal) => Promise<T>;
  onSnapshot: (data: T) => void;
  onMessage: (message: BoardMessage) => void;
  onStatus: (status: LiveStatus) => void;
  onError: (error: unknown) => void;
  onDenied: (code: number) => void;
}) {
  let socket: WebSocket;
  let stopped = false;
  let generation = 0;
  let retry = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let request: AbortController | undefined;

  function connect() {
    if (stopped) return;
    const current = ++generation;
    const ws = new WebSocket(url);
    socket = ws;
    let synced = false;
    let syncing = false;
    let lastSeq = 0;
    let buffer: BoardMessage[] = [];
    const active = () => !stopped && current === generation;

    function apply(message: BoardMessage) {
      if (message.seq <= lastSeq) return;
      if (message.seq !== lastSeq + 1 || message.type === "repos.updated") {
        buffer.push(message);
        void resync();
        return;
      }
      lastSeq = message.seq;
      onMessage(message);
    }

    async function resync() {
      if (syncing || !active()) return;
      synced = false;
      syncing = true;
      onStatus("connecting");
      const controller = new AbortController();
      request = controller;
      // A stalled HTTP request must not leave the feed buffering forever.
      const timeout = setTimeout(() => controller.abort(), 15000);
      try {
        const data = await snapshot(controller.signal);
        if (!active()) return;
        onSnapshot(data);
        lastSeq = data.seq;
        const pending = buffer;
        buffer = [];
        for (let i = 0; i < pending.length; i++) {
          const message = pending[i];
          if (message.seq <= lastSeq) continue;
          if (message.seq !== lastSeq + 1 || message.type === "repos.updated") {
            buffer = pending.slice(i);
            break;
          }
          lastSeq = message.seq;
          onMessage(message);
        }
        synced = buffer.length === 0;
        if (synced) {
          retry = 0;
          onStatus("live");
        } else {
          timer = setTimeout(() => void resync(), 100);
        }
      } catch (err) {
        if (!active()) return;
        onError(err);
        ws.close(); // onclose retries both the socket and snapshot
      } finally {
        clearTimeout(timeout);
        syncing = false;
      }
    }

    ws.onopen = () => {
      if (active()) void resync();
    };
    ws.onmessage = (event) => {
      if (!active()) return;
      try {
        const message = JSON.parse(event.data) as BoardMessage;
        if (synced) apply(message);
        else buffer.push(message);
        if (buffer.length > 500) ws.close();
      } catch {
        ws.close();
      }
    };
    ws.onclose = (event) => {
      if (!active()) return;
      generation++;
      request?.abort();
      clearTimeout(timer);
      onStatus("offline");
      if (event.code === 4401 || event.code === 4404) {
        onDenied(event.code);
        return;
      }
      timer = setTimeout(connect, Math.min(1000 * 2 ** retry++, 15000));
    };
  }

  connect();
  return () => {
    stopped = true;
    generation++;
    clearTimeout(timer);
    request?.abort();
    socket?.close();
  };
}
