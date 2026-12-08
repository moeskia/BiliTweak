"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");

const ROOT = path.join(process.env.LOCALAPPDATA || os.tmpdir(), "BiliEnhance");
const LOG = path.join(ROOT, "hook.log");
const CFG_FILE = path.join(ROOT, "settings.json");

function log() {
  try {
    const line = "[hook " + new Date().toISOString() + "] " + Array.prototype.join.call(arguments, " ") + "\n";
    fs.mkdirSync(ROOT, { recursive: true });
    try {
      if (fs.statSync(LOG).size > 512 * 1024) fs.writeFileSync(LOG, "");
    } catch (e) {}
    fs.appendFileSync(LOG, line);
  } catch (e) {}
}

module.exports = { ROOT, LOG, CFG_FILE, log };
