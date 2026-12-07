#!/usr/bin/env node
/*
 * cdp-dump-scripts.js — dump every script the client's main window loads.
 *
 *   node tools/cdp-dump-scripts.js [outDir]
 *
 * Requires the client to run with --remote-debugging-port=9333.
 * Reloads the main page, then stores Debugger.getScriptSource() output.
 */
"use strict";
const fs = require("fs");
const path = require("path");
const PORT = Number(process.env.PORT || 9333);
const outDir = path.resolve(process.argv[2] || "analysis/scripts");

async function main() {
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const page = list.find((t) => t.type === "page" && /index\.html/.test(t.url));
  if (!page) throw new Error("main page not found");
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0;
  const pending = new Map();
  const scripts = [];
  const listeners = [];
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
    for (const fn of listeners) fn(m);
  };
  await new Promise((r) => (ws.onopen = r));
  const send = (method, params = {}) =>
    new Promise((res) => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });

  listeners.push((m) => {
    if (m.method === "Debugger.scriptParsed") scripts.push(m.params);
  });

  await send("Debugger.enable");
  await send("Page.enable");
  await send("Page.reload", { ignoreCache: true });
  await new Promise((r) => setTimeout(r, 25000));

  fs.mkdirSync(outDir, { recursive: true });
  const manifest = [];
  let total = 0;
  for (const s of scripts) {
    const url = s.url || "";
    if (!/^https?:\/\//.test(url) && !/^webpack|^file:/.test(url)) {
      if (!url && (s.endLine || 0) < 50) continue;
    }
    let src;
    try {
      const r = await send("Debugger.getScriptSource", { scriptId: s.scriptId });
      if (!r.result || typeof r.result.scriptSource !== "string") continue;
      src = r.result.scriptSource;
    } catch (e) { continue; }
    if (src.length < 200) continue;
    const base = (url ? path.basename(url.split("?")[0]) : "inline") .replace(/[^\w.\-]/g, "_") || "script";
    const name = `${s.scriptId}-${base}`.slice(0, 120);
    fs.writeFileSync(path.join(outDir, name), src);
    manifest.push({ scriptId: s.scriptId, url, file: name, bytes: src.length });
    total += src.length;
  }
  fs.writeFileSync(path.join(outDir, "manifest.json"), JSON.stringify(manifest, null, 1));
  console.log("saved", manifest.length, "scripts, bytes:", total, "->", outDir);
  for (const m of manifest) console.log(m.bytes.toString().padStart(9), m.url || "(inline)", "->", m.file);
  ws.close();
}
main().catch((e) => { console.error(e); process.exit(1); });