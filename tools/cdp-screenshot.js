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
const { connect } = require("./cdp");
const out = process.argv[2] || "home.png";

async function main() {
  const { send, close } = await connect(null, true);
  const shot = await send("Page.captureScreenshot", { format: "png" });
  if (!shot.result || !shot.result.data) throw new Error(JSON.stringify(shot).slice(0, 300));
  fs.writeFileSync(out, Buffer.from(shot.result.data, "base64"));
  console.log("saved", out);
  close();
}
main().catch((e) => { console.error(e); process.exit(1); });