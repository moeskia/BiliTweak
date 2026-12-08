"use strict";

// ---------------------------------------------------------------- version spoof

const settings = require("./settings");
const { log } = require("./log");
const { cfg } = settings;

// electron-updater (ElectronAppAdapter) calls app.getVersion() on every check,
// so overriding it makes the fake version participate in update comparison.
let realGetVersion;
let semver = null;
try {
  semver = require("semver");
} catch (e) {
  log("semver not available:", e && e.message);
}

const updaterInstances = new Set();

// Only feed a syntactically valid version to electron-updater; otherwise an
// invalid string makes AppUpdater's constructor throw.
function fakeVersionForUpdate() {
  if (!cfg.fakeVersion) return "";
  if (!semver) return cfg.fakeVersion;
  const valid = semver.valid(cfg.fakeVersion);
  return valid || "";
}

function applyUpdaterVersion() {
  if (!semver) return;
  let parsed = null;
  try {
    parsed = semver.parse(fakeVersionForUpdate() || realGetVersion());
  } catch (e) {
    return;
  }
  if (!parsed) return;
  for (const au of updaterInstances) {
    try {
      // AppUpdater caches currentVersion at construction; refresh it so a
      // version changed in settings takes effect without restarting.
      // The app's UpdateService expects this field to be a plain version
      // string, not a SemVer object.
      if (cfg.fakeVersion) {
        au.currentVersion = parsed.version;
        au.__bilaVersionPatched = true;
      } else if (au.__bilaVersionPatched) {
        au.currentVersion = String(realGetVersion());
        au.__bilaVersionPatched = false;
      }
    } catch (e) {}
  }
}

function install(electron) {
  const { app } = electron;
  realGetVersion = app.getVersion.bind(app);
  settings.onChange(applyUpdaterVersion);
  try {
    app.getVersion = function () {
      return fakeVersionForUpdate() || realGetVersion();
    };
    log("app.getVersion patched");
  } catch (e) {
    log("app.getVersion patch failed:", e && e.message);
  }
}

module.exports = { install, updaterInstances, applyUpdaterVersion };
