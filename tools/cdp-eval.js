#!/usr/bin/env node
/*
 * cdp-eval.js — evaluate JS in the running client's main window.
 *
 *   node tools/cdp-eval.js "JSON.stringify({flag:!!window.__BILI_TWEAK__})"
 *
 * The client must be started with --remote-debugging-port=9333 (set PORT to change).
 */
"use strict";
const { connect, evaluate } = require("./cdp");
const expr = process.argv.slice(2).join(" ") || "1+1";

async function main() {
  const { send, close } = await connect(null, true);
  let timer;
  try {
    const { value: v } = await Promise.race([
      evaluate(send, expr),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("CDP evaluate timeout")), 30000);
      }),
    ]);
    console.log(typeof v === "string" ? v : JSON.stringify(v, null, 2));
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  } finally {
    clearTimeout(timer);
    close();
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
