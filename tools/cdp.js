"use strict";
// Shared CDP plumbing for tools/cdp-*.js. The client must run with
// --remote-debugging-port=9333 (set PORT to change); MATCH selects the window by URL.
const PORT = Number(process.env.PORT || 9333);

async function connect(onEvent, fallbackToFirst) {
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const match = new RegExp(process.env.MATCH || "index\\.html");
  const page = list.find((t) => t.type === "page" && match.test(t.url)) || (fallbackToFirst && list[0]);
  if (!page) throw new Error("target page not found");
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0;
  const pending = new Map();
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
    if (onEvent) onEvent(m);
  };
  await new Promise((r) => (ws.onopen = r));
  const send = (method, params = {}) =>
    new Promise((res) => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
  return { send, close: () => ws.close() };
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
