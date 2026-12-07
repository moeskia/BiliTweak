#!/usr/bin/env node
/*
 * cdp-run-file.js — evaluate a JS file in the client page.
 *   node tools/cdp-run-file.js path/to/script.js
 */
"use strict";
const fs = require("fs");
const { connect } = require("./cdp");

async function main() {
  const file = process.argv[2];
  if (!file) throw new Error("usage: node tools/cdp-run-file.js <file.js>");
  const source = fs.readFileSync(file, "utf8");
  const { send, close } = await connect();
  const r = await send("Runtime.evaluate", { expression: source, returnByValue: true, awaitPromise: true, userGesture: true });
  const rr = r.result || {};
  if (rr.exceptionDetails) {
    console.log("EXCEPTION", rr.exceptionDetails.text, rr.exceptionDetails.exception && rr.exceptionDetails.exception.description);
    process.exitCode = 1;
  } else {
    console.log("OK", rr.result ? rr.result.type : "no-result");
  }
  close();
}
main().catch((e) => { console.error(e); process.exit(1); });