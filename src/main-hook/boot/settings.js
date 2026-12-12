"use strict";

// ---------------------------------------------------------------- settings

const fs = require("fs");
const { ROOT, CFG_FILE, log } = require("./log");

let app;
let webContents;

const { SETTINGS, defaults, normalize } = require("../shared/settings-schema");

const cfg = Object.assign({}, defaults());

function init(electron) {
  app = electron.app;
  webContents = electron.webContents;
  try {
    const raw = JSON.parse(fs.readFileSync(CFG_FILE, "utf8"));
    for (const entry of SETTINGS) {
      const value = normalize(entry, raw[entry.key]);
      if (value !== undefined) cfg[entry.key] = value;
    }
  } catch (e) {}
}

// Safe mode: consume the one-shot flag and exit before any patching.
function consumeSafeMode() {
  if (!cfg.safeModeOnce) return false;
  cfg.safeModeOnce = false;
  // Two main processes run boot per launch; the first reaches ready and exits without a window, so only clear the flag in the one that opens a window.
  app.once("browser-window-created", function () {
    saveCfg();
  });
  log("safe mode: skipped all hooks for this launch");
  return true;
}

// Write cfg atomically: full write + fsync to a temp file, then rename over the
// original, so a crash never leaves a truncated settings.json. Throws on failure.
function writeCfgAtomic() {
  const tmp = CFG_FILE + "." + process.pid + ".tmp";
  const buf = Buffer.from(JSON.stringify(cfg, null, 2), "utf8");
  fs.mkdirSync(ROOT, { recursive: true });
  let fd;
  try {
    fd = fs.openSync(tmp, "w");
    let off = 0;
    while (off < buf.length) {
      const n = fs.writeSync(fd, buf, off, buf.length - off);
      if (!n || n < 0) throw new Error("short write");
      off += n;
    }
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = undefined;
    for (let attempt = 0; ; attempt++) {
      try {
        fs.renameSync(tmp, CFG_FILE);
        break;
      } catch (e) {
        if (attempt >= 4 || !["EPERM", "EBUSY", "EACCES"].includes(e.code)) throw e;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20 * (2 ** attempt));
      }
    }
  } catch (e) {
    if (fd !== undefined) { try { fs.closeSync(fd); } catch (e2) {} }
    try { fs.unlinkSync(tmp); } catch (e2) {}
    throw e;
  }
}

// Persist current cfg; returns true on success, false (original file kept) on failure.
function saveCfg() {
  try {
    writeCfgAtomic();
    return true;
  } catch (e) {
    log("settings write failed:", e && e.message);
    return false;
  }
}

function publicCfg() {
  const out = {};
  for (const entry of SETTINGS) {
    if (entry.public === false) continue;
    const value = cfg[entry.key];
    out[entry.key] = Array.isArray(value) ? value.slice() : value;
  }
  return out;
}

function broadcast(channel, payload) {
  try {
    for (const wc of webContents.getAllWebContents()) {
      if (wc && !wc.isDestroyed()) {
        try { wc.send(channel, payload); } catch (e) {}
      }
    }
  } catch (e) {}
}

const changeListeners = [];

function onChange(fn) {
  changeListeners.push(fn);
}

// Snapshot keys so a failed write can be rolled back into the same cfg object.
function snapshotCfg() {
  const snap = {};
  for (const key of Object.keys(cfg)) {
    snap[key] = Array.isArray(cfg[key]) ? cfg[key].slice() : cfg[key];
  }
  return snap;
}

function restoreCfg(snap) {
  for (const key of Object.keys(snap)) cfg[key] = snap[key];
}

function applySettingsPayload(value) {
  const patch = value && typeof value === "object" ? value : {};
  const previous = snapshotCfg();
  for (const entry of SETTINGS) {
    if (entry.public === false) continue;
    const next = normalize(entry, patch[entry.key]);
    if (next !== undefined) cfg[entry.key] = next;
  }
  if (!saveCfg()) {
    restoreCfg(previous);
    return false;
  }
  broadcast("bilitweak/settingsChange", publicCfg());
  const fields = [];
  for (const entry of SETTINGS) {
    if (entry.public === false) continue;
    const value = cfg[entry.key];
    let text = value;
    if (Array.isArray(value)) text = entry.type === "keys" ? value.join(",") : "[" + value.length + "]";
    else if (typeof value === "string" && (entry.key === "customCss" || value.length > 40)) text = value.length;
    fields.push(entry.key + "=" + text);
  }
  log("settings changed:", ...fields);
  for (const fn of changeListeners) fn();
  return true;
}

module.exports = { cfg, init, consumeSafeMode, saveCfg, publicCfg, broadcast, onChange, applySettingsPayload };
