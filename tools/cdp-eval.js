#!/usr/bin/env node
/*
 * cdp-eval.js — evaluate JS in the running client's main window.
 *
 *   node tools/cdp-eval.js "JSON.stringify({flag:!!window.__BILI_ADBLOCK_V1__})"
 *
 * The client must be started with --remote-debugging-port=9333 (set PORT to change).
 */
"use strict";
const PORT = Number(process.env.PORT || 9333);
const expr = process.argv.slice(2).join(" ") || "1+1";

async function main() {
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const match = new RegExp(process.env.MATCH || "index\\.html");
  const page = list.find((t) => t.type === "page" && match.test(t.url)) || list[0];
  if (!page) throw new Error("no debuggable page");
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0;
  const pending = new Map();
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  };
  await new Promise((r) => (ws.onopen = r));
  const send = (method, params = {}) =>
    new Promise((res) => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
  const r = await Promise.race([
    send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true, userGesture: true }),
    new Promise((_, reject) => setTimeout(() => reject(new Error("CDP evaluate timeout")), 30000)),
  ]);
  if (r.result && r.result.exceptionDetails) {
    console.error(r.result.exceptionDetails.exception && r.result.exceptionDetails.exception.description || r.result.exceptionDetails.text);
    process.exitCode = 1;
  } else {
    const v = r.result && r.result.result ? r.result.result.value : r;
    console.log(typeof v === "string" ? v : JSON.stringify(v, null, 2));
  }
  ws.close();
}
main().catch((e) => { console.error(e); process.exit(1); });
