"use strict";
// Shared CDP plumbing for tools/cdp-*.js. The client must run with
// --remote-debugging-port=9333 (set PORT to change); MATCH selects the window by URL.
const PORT = Number(process.env.PORT || 9333);
const FETCH_TIMEOUT_MS = 10000;
const HANDSHAKE_TIMEOUT_MS = 10000;
const COMMAND_TIMEOUT_MS = 30000;

function withTimeout(promise, ms, message, onTimeout) {
  let timer;
  return Promise.race([
    Promise.resolve(promise),
    new Promise((_, reject) => {
      timer = setTimeout(() => {
        if (onTimeout) {
          try { onTimeout(); } catch (e) {}
        }
        reject(new Error(message));
      }, ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

async function connect(onEvent, fallbackToFirst, options = {}) {
  const fetchTimeoutMs = Number(options.fetchTimeoutMs) > 0 ? Number(options.fetchTimeoutMs) : FETCH_TIMEOUT_MS;
  const handshakeTimeoutMs = Number(options.handshakeTimeoutMs) > 0 ? Number(options.handshakeTimeoutMs) : HANDSHAKE_TIMEOUT_MS;
  const commandTimeoutMs = Number(options.commandTimeoutMs) > 0 ? Number(options.commandTimeoutMs) : COMMAND_TIMEOUT_MS;
  const controller = new AbortController();
  const listResponse = await withTimeout(
    fetch(`http://127.0.0.1:${PORT}/json/list`, { signal: controller.signal }),
    fetchTimeoutMs,
    "CDP target list timeout",
    () => controller.abort()
  );
  if (listResponse && listResponse.ok === false) throw new Error(`CDP target list HTTP ${listResponse.status}`);
  const list = await withTimeout(listResponse.json(), fetchTimeoutMs, "CDP target list timeout");
  const match = new RegExp(process.env.MATCH || "index\\.html");
  const page = list.find((t) => t.type === "page" && match.test(t.url)) ||
    (fallbackToFirst && list.find((t) => t.type === "page"));
  if (!page) throw new Error("target page not found");
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0;
  const pending = new Map();
  let closed = false;
  let handshakeTimer = null;

  const rejectPending = (message) => {
    for (const [requestId, request] of pending) {
      if (request.timer) clearTimeout(request.timer);
      pending.delete(requestId);
      const error = new Error(message);
      request.reject(error);
      request.doneResolve({ ok: false, error });
    }
  };
  const shutdown = (message) => {
    if (!closed) {
      closed = true;
      rejectPending(message);
      try { ws.close(); } catch (e) {}
    } else {
      rejectPending(message);
    }
  };

  await new Promise((resolve, reject) => {
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      if (handshakeTimer) {
        clearTimeout(handshakeTimer);
        handshakeTimer = null;
      }
      fn(value);
    };
    ws.onopen = () => {
      finish(resolve);
    };
    ws.onerror = () => {
      finish(reject, new Error("CDP websocket error"));
      shutdown("CDP websocket error");
    };
    ws.onclose = () => {
      finish(reject, new Error("CDP websocket closed before open"));
      shutdown("CDP websocket closed before open");
    };
    handshakeTimer = setTimeout(() => {
      finish(reject, new Error("CDP websocket handshake timeout"));
      shutdown("CDP websocket handshake timeout");
    }, handshakeTimeoutMs);
  });

  ws.onerror = () => shutdown("CDP websocket error");
  ws.onclose = () => shutdown("CDP websocket closed");
  ws.onmessage = (ev) => {
    let m;
    try { m = JSON.parse(ev.data); } catch (e) { return; }
    if (m.id && pending.has(m.id)) {
      const request = pending.get(m.id);
      pending.delete(m.id);
      if (request.timer) clearTimeout(request.timer);
      request.resolve(m);
      request.doneResolve({ ok: true, value: m });
      return;
    }
    if (onEvent) onEvent(m);
  };
  const send = (method, params = {}, timeoutMs = commandTimeoutMs) =>
    new Promise((resolve, reject) => {
      if (closed) {
        reject(new Error("CDP connection closed"));
        return;
      }
      const i = ++id;
      const request = { resolve, reject, timer: null, doneResolve: null };
      request.done = new Promise((doneResolve) => {
        request.doneResolve = doneResolve;
      });
      request.timer = setTimeout(() => {
        request.timer = null;
        // Keep the record until the browser actually replies or the socket closes:
        // a timed-out Runtime.evaluate may still execute later.
        reject(new Error(`CDP command timeout: ${method}`));
      }, timeoutMs);
      pending.set(i, request);
      try {
        ws.send(JSON.stringify({ id: i, method, params }));
      } catch (e) {
        pending.delete(i);
        if (request.timer) clearTimeout(request.timer);
        reject(e);
        request.doneResolve({ ok: false, error: e });
      }
    });
  async function drain(timeoutMs = commandTimeoutMs) {
    if (closed) throw new Error("CDP connection closed");
    if (!pending.size) return;
    let timer;
    try {
      const results = await Promise.race([
        Promise.all([...pending.values()].map((request) => request.done)),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error("CDP drain timeout")), timeoutMs);
        }),
      ]);
      const failed = results.find((result) => !result.ok);
      if (failed) throw failed.error;
    } finally {
      if (timer) clearTimeout(timer);
    }
    if (pending.size) throw new Error("CDP drain timeout");
  }
  return { send, drain, close: () => shutdown("CDP connection closed") };
}

// Runtime.evaluate by value; throws on protocol errors and page exceptions, returns the RemoteObject.
async function evaluate(send, expression) {
  const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true, userGesture: true });
  if (r.error) throw new Error(r.error.message);
  const ex = r.result && r.result.exceptionDetails;
  if (ex) throw new Error(ex.exception && ex.exception.description || ex.text);
  return (r.result && r.result.result) || {};
}

module.exports = { connect, evaluate };
