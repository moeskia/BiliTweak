"use strict";

// ---------------------------------------------------------------- settings

const fs = require("fs");
const { ROOT, CFG_FILE, log } = require("./log");

let app;
let webContents;
const compat = { app: "", electron: "", verified: false };

const { SETTINGS, defaults, normalize } = require("../shared/settings-schema");

const cfg = Object.assign({}, defaults());

function init(electron, VERIFIED) {
  app = electron.app;
  webContents = electron.webContents;
  try {
    const raw = JSON.parse(fs.readFileSync(CFG_FILE, "utf8"));
    for (const entry of SETTINGS) {
      const value = normalize(entry, raw[entry.key]);
      if (value !== undefined) cfg[entry.key] = value;
    }
  } catch (e) {}

  const realAppVersion = app.getVersion();
  const electronVersion = process.versions.electron || "";
  Object.assign(compat, {
    app: realAppVersion,
    electron: electronVersion,
    verified: VERIFIED.app.indexOf(realAppVersion) !== -1 && VERIFIED.electron.indexOf(electronVersion) !== -1,
  });
}

// Safe mode: consume the one-shot flag and exit before any patching.
function consumeSafeMode() {
  if (!cfg.safeModeOnce) return false;
  cfg.safeModeOnce = false;
  // Two main processes run boot per launch; the first reaches ready and exits without a window, so only clear the flag in the one that opens a window.
  app.once("browser-window-created", function () {
    try { fs.writeFileSync(CFG_FILE, JSON.stringify(cfg, null, 2)); } catch (e) {}
  });
  log("safe mode: skipped all hooks for this launch");
  return true;
}

function saveCfg() {
  try {
    fs.mkdirSync(ROOT, { recursive: true });
    fs.writeFileSync(CFG_FILE, JSON.stringify(cfg, null, 2));
  } catch (e) {
    log("settings write failed:", e && e.message);
  }
}

function logCompat() {
  log("compat: app=" + compat.app + " electron=" + compat.electron + " verified=" + compat.verified);
}

function publicCfg() {
  const out = {};
  for (const entry of SETTINGS) {
    if (entry.public === false) continue;
    const value = cfg[entry.key];
    out[entry.key] = Array.isArray(value) ? value.slice() : value;
  }
  out.compat = { app: compat.app, electron: compat.electron, verified: compat.verified };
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

function applySettingsPayload(value) {
  const v = value && typeof value === "object" ? value : {};
  for (const entry of SETTINGS) {
    if (entry.public === false) continue;
    const value = normalize(entry, v[entry.key]);
    if (value !== undefined) cfg[entry.key] = value;
  }
  saveCfg();
  broadcast("bilienhance/settingsChange", publicCfg());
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

module.exports = { cfg, compat, init, consumeSafeMode, saveCfg, logCompat, publicCfg, broadcast, onChange, applySettingsPayload };
