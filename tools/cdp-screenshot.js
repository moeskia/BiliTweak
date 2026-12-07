#!/usr/bin/env node
/*
 * cdp-screenshot.js — capture the client's main window.
 *
 *   node tools/cdp-screenshot.js out.png
 *
 * The client must be started with --remote-debugging-port=9333.
 */
"use strict";
const fs = require("fs");
const PORT = Number(process.env.PORT || 9333);
const out = process.argv[2] || "home.png";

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
  const shot = await send("Page.captureScreenshot", { format: "png" });
  if (!shot.result || !shot.result.data) throw new Error(JSON.stringify(shot).slice(0, 300));
  fs.writeFileSync(out, Buffer.from(shot.result.data, "base64"));
  console.log("saved", out);
  ws.close();
}
main().catch((e) => { console.error(e); process.exit(1); });