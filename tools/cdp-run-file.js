#!/usr/bin/env node
/*
 * cdp-run-file.js — evaluate a JS file in the client page.
 *   node tools/cdp-run-file.js path/to/script.js
 */
"use strict";
const fs = require("fs");
const PORT = Number(process.env.PORT || 9333);

async function main() {
  const file = process.argv[2];
  if (!file) throw new Error("usage: node tools/cdp-run-file.js <file.js>");
  const source = fs.readFileSync(file, "utf8");
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const match = new RegExp(process.env.MATCH || "index\\.html");
  const page = list.find((t) => t.type === "page" && match.test(t.url));
  if (!page) throw new Error("target page not found");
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
  const r = await send("Runtime.evaluate", { expression: source, returnByValue: true, awaitPromise: true, userGesture: true });
  const rr = r.result || {};
  if (rr.exceptionDetails) {
    console.log("EXCEPTION", rr.exceptionDetails.text, rr.exceptionDetails.exception && rr.exceptionDetails.exception.description);
    process.exitCode = 1;
  } else {
    console.log("OK", rr.result ? rr.result.type : "no-result");
  }
  ws.close();
}
main().catch((e) => { console.error(e); process.exit(1); });