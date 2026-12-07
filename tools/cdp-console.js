#!/usr/bin/env node
/*
 * cdp-console.js — reload the main page and print console + exceptions.
 *   node tools/cdp-console.js [seconds]
 */
"use strict";
const { connect } = require("./cdp");
const secs = Number(process.argv[2] || 12);

async function main() {
  const { send, close } = await connect((m) => {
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
  });
  await send("Runtime.enable");
  await send("Log.enable");
  await send("Page.enable");
  await send("Page.reload", { ignoreCache: false });
  await new Promise((r) => setTimeout(r, secs * 1000));
  console.log("done");
  close();
}
main().catch((e) => { console.error(e); process.exit(1); });