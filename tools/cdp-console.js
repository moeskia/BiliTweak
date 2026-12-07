#!/usr/bin/env node
/*
 * cdp-console.js — reload the main page and print console + exceptions.
 *   node tools/cdp-console.js [seconds]
 */
"use strict";
const PORT = Number(process.env.PORT || 9333);
const secs = Number(process.argv[2] || 12);

async function main() {
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const page = list.find((t) => t.type === "page" && /index\.html/.test(t.url));
  if (!page) throw new Error("main page not found");
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0;
  const pending = new Map();
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
    if (m.method === "Runtime.exceptionThrown") {
      const d = m.params.exceptionDetails;
      console.log("EXCEPTION", d.text, d.exception && d.exception.description);
    }
    if (m.method === "Runtime.consoleAPICalled" && ["error", "warning", "assert"].includes(m.params.type)) {
      console.log("CONSOLE", m.params.type, m.params.args.map((a) => a.value ?? a.description ?? a.type).join(" ").slice(0, 500));
    }
    if (m.method === "Log.entryAdded") {
      console.log("LOG", m.params.entry.level, m.params.entry.text.slice(0, 500));
    }
  };
  await new Promise((r) => (ws.onopen = r));
  const send = (method, params = {}) =>
    new Promise((res) => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
  await send("Runtime.enable");
  await send("Log.enable");
  await send("Page.enable");
  await send("Page.reload", { ignoreCache: false });
  await new Promise((r) => setTimeout(r, secs * 1000));
  console.log("done");
  ws.close();
}
main().catch((e) => { console.error(e); process.exit(1); });