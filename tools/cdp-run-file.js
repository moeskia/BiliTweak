#!/usr/bin/env node
/*
 * cdp-run-file.js — evaluate a JS file in the client page.
 *   node tools/cdp-run-file.js path/to/script.js
 */
"use strict";
const fs = require("fs");
const { connect, evaluate } = require("./cdp");

async function main() {
  const file = process.argv[2];
  if (!file) throw new Error("usage: node tools/cdp-run-file.js <file.js>");
  const source = fs.readFileSync(file, "utf8");
  const { send, close } = await connect();
  try {
    const r = await evaluate(send, source);
    console.log("OK", r.type || "no-result");
  } catch (e) {
    console.log("EXCEPTION", e.message);
    process.exitCode = 1;
  }
  close();
}
main().catch((e) => { console.error(e); process.exit(1); });