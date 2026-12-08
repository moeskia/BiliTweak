#!/usr/bin/env node
/*
 * cdp-eval.js — evaluate JS in the running client's main window.
 *
 *   node tools/cdp-eval.js "JSON.stringify({flag:!!window.__BILI_ENHANCE_V1__})"
 *
 * The client must be started with --remote-debugging-port=9333 (set PORT to change).
 */
"use strict";
const { connect } = require("./cdp");
const expr = process.argv.slice(2).join(" ") || "1+1";

async function main() {
  const { send, close } = await connect(null, true);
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
  close();
}
main().catch((e) => { console.error(e); process.exit(1); });
