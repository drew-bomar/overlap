import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

// Exercise the shipped TypeScript directly, without adding a test dependency.
async function source(name) {
  const input = await readFile(
    new URL(`../src/lib/${name}.ts`, import.meta.url),
    "utf8",
  );
  const { outputText } = ts.transpileModule(input, {
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
    },
  });
  return import(
    `data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`
  );
}
const { startBoardFeed } = await source("live-feed");
const { nextPath, api } = await source("api");
const flush = async () => {
  await Promise.resolve();
  await Promise.resolve();
};
const snapshot = (seq) => ({ seq, sessions: [], flags: [] });
const message = (seq, type = "session.updated") => ({
  seq,
  org_id: 1,
  type,
  data: { id: seq },
});

function harness(t) {
  const sockets = [],
    requests = [],
    snapshots = [],
    messages = [],
    statuses = [],
    errors = [],
    denied = [];
  const original = globalThis.WebSocket;
  class Socket {
    constructor() {
      sockets.push(this);
    }
    open() {
      this.onopen?.();
    }
    send(value) {
      this.onmessage?.({ data: JSON.stringify(value) });
    }
    close(code = 1006) {
      this.onclose?.({ code });
    }
  }
  globalThis.WebSocket = Socket;
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const stop = startBoardFeed({
    url: "ws://example.test/ws?org_id=1",
    snapshot: (signal) =>
      new Promise((resolve, reject) => {
        requests.push({ resolve, reject, signal });
        signal.addEventListener("abort", () => reject(new Error("aborted")), {
          once: true,
        });
      }),
    onSnapshot: (value) => snapshots.push(value),
    onMessage: (value) => messages.push(value),
    onStatus: (value) => statuses.push(value),
    onError: (value) => errors.push(value),
    onDenied: (value) => denied.push(value),
  });
  t.after(() => {
    stop();
    globalThis.WebSocket = original;
  });
  return {
    sockets,
    requests,
    snapshots,
    messages,
    statuses,
    errors,
    denied,
    stop,
  };
}

test("snapshot buffering drops duplicates and applies subsequent events once", async (t) => {
  const h = harness(t);
  h.sockets[0].open();
  h.sockets[0].send(message(1));
  h.sockets[0].send(message(2));
  h.requests[0].resolve(snapshot(1));
  await flush();
  assert.deepEqual(
    h.messages.map((m) => m.seq),
    [2],
  );
  h.sockets[0].send(message(2));
  assert.equal(h.messages.length, 1);
  assert.equal(h.statuses.at(-1), "live");
});

test("failed snapshot retries and recovers without a page reload", async (t) => {
  const h = harness(t);
  h.sockets[0].open();
  h.requests[0].reject(new Error("backend unavailable"));
  await flush();
  assert.equal(h.statuses.at(-1), "offline");
  t.mock.timers.tick(1000);
  h.sockets[1].open();
  h.requests[1].resolve(snapshot(0));
  await flush();
  assert.equal(h.statuses.at(-1), "live");
  assert.equal(h.errors.length, 1);
});

test("disconnect invalidates HTTP replies and resets sequence after server restart", async (t) => {
  const h = harness(t);
  h.sockets[0].open();
  h.requests[0].resolve(snapshot(90));
  h.sockets[0].close();
  await flush();
  assert.equal(h.snapshots.length, 0);
  t.mock.timers.tick(1000);
  h.sockets[1].open();
  h.requests[1].resolve(snapshot(0));
  await flush();
  h.sockets[1].send(message(1));
  h.sockets[0].send(message(91));
  assert.deepEqual(
    h.messages.map((m) => m.seq),
    [1],
  );
});

test("a gap starts only one resync and preserves messages received during it", async (t) => {
  const h = harness(t);
  h.sockets[0].open();
  h.requests[0].resolve(snapshot(1));
  await flush();
  h.sockets[0].send(message(3));
  h.sockets[0].send(message(4));
  assert.equal(h.requests.length, 2);
  h.requests[1].resolve(snapshot(2));
  await flush();
  assert.deepEqual(
    h.messages.map((m) => m.seq),
    [3, 4],
  );
  assert.equal(h.statuses.at(-1), "live");
});

test("a remaining gap retries instead of reporting a live incomplete board", async (t) => {
  const h = harness(t);
  h.sockets[0].open();
  h.sockets[0].send(message(4));
  h.requests[0].resolve(snapshot(1));
  await flush();
  assert.notEqual(h.statuses.at(-1), "live");
  t.mock.timers.tick(100);
  h.requests[1].resolve(snapshot(3));
  await flush();
  assert.deepEqual(
    h.messages.map((m) => m.seq),
    [4],
  );
  assert.equal(h.statuses.at(-1), "live");
});

test("repo changes refresh the snapshot instead of being treated as a flag", async (t) => {
  const h = harness(t);
  h.sockets[0].open();
  h.requests[0].resolve(snapshot(0));
  await flush();
  h.sockets[0].send(message(1, "repos.updated"));
  assert.equal(h.requests.length, 2);
  h.requests[1].resolve(snapshot(1));
  await flush();
  assert.equal(h.messages.length, 0);
  assert.equal(h.statuses.at(-1), "live");
});

test("stalled snapshots abort and reconnect", async (t) => {
  const h = harness(t);
  h.sockets[0].open();
  t.mock.timers.tick(15000);
  await flush();
  assert.equal(h.requests[0].signal.aborted, true);
  assert.equal(h.statuses.at(-1), "offline");
  t.mock.timers.tick(1000);
  assert.equal(h.sockets.length, 2);
});

test("auth denial never reconnects; cleanup ignores late events", async (t) => {
  const h = harness(t);
  h.sockets[0].close(4404);
  t.mock.timers.tick(30000);
  assert.deepEqual(h.denied, [4404]);
  assert.equal(h.sockets.length, 1);
  h.stop();
  h.sockets[0].open();
  h.sockets[0].send(message(1));
  assert.equal(h.requests.length, 0);
  assert.equal(h.messages.length, 0);
});

test("login redirects reject browser-normalized external destinations", (t) => {
  const original = globalThis.window;
  t.after(() => {
    globalThis.window = original;
  });
  for (const next of [
    "//evil.test",
    "/\\evil.test",
    "/\t/evil.test",
    "https://evil.test",
    "javascript:alert(1)",
  ]) {
    globalThis.window = {
      location: {
        origin: "https://overlap.test",
        search: `?next=${encodeURIComponent(next)}`,
      },
    };
    assert.equal(nextPath(), "/", next);
  }
  globalThis.window.location.search =
    "?next=" + encodeURIComponent("/join/invite?foo=bar#ok");
  assert.equal(nextPath(), "/join/invite?foo=bar#ok");
});

test("API helper forwards abort signals and reports validation errors", async (t) => {
  const controller = new AbortController();
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    assert.equal(options.signal, controller.signal);
    return {
      status: 422,
      ok: false,
      json: async () => ({ detail: [{ msg: "Invalid branch" }] }),
    };
  });
  await assert.rejects(
    api("/test", { signal: controller.signal }),
    /Invalid branch/,
  );
});

test("long Venn answers remain valid follow-up history", async () => {
  const { chatHistory } = await source("chat");
  const messages = Array.from({ length: 24 }, (_, i) => ({
    role: i % 2 ? "assistant" : "user",
    content: String(i),
  }));
  messages.push({ role: "error", content: "temporary failure" });
  messages[23].content = "a".repeat(10000);
  const history = chatHistory(messages);
  assert.equal(history.length, 20);
  assert.equal(history[0].content, "4");
  assert.equal(history.at(-1).content.length, 8000);
  assert.equal(messages[23].content.length, 10000);
});
