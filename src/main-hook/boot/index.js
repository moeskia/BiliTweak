"use strict";
/*
 * enhance-boot.js — main-process half of BiliEnhance.
 *
 * Loaded by a require() prepended to /index.js and /main/index.js inside the
 * rebuilt app.asar. Responsibilities:
 *
 *   1. inject enhance-inject.js into every webContents at document start
 *   2. expose all installed Windows font families through system/getFontsInfo
 *      and intercept config/setSystemFont for the synthetic "sysfont_*" entries
 *   3. honour settings stored in %LOCALAPPDATA%\BiliEnhance\settings.json:
 *        - disableUpdate: block update IPC and electron-updater calls
 *        - fakeVersion:   spoof app/version + app/getAppInfo.version
 *        - filterFeedAds/filterPromotedVideos/hidePageAds/hideGameEntry: per-feature ad/UI toggles
 *        - blockKeywords/blockUpNames/blockReasons/blockMids/minDuration/minViews/maxAgeDays: feed content blocking rules
 *        - customCss: user-supplied CSS injected into every page
 *        - safeModeOnce:  skip all hooks for the next single launch
 *      The renderer reads/writes that object through store/getData /
 *      store/setData with the key "bilienhance.settings".
 *
 * Compatibility is verified against the versions below; publicCfg() exposes the
 * result as a read-only `compat` object so the UI can warn on mismatch.
 */
if (global.__BILI_ENHANCE_BOOT__) return;
global.__BILI_ENHANCE_BOOT__ = 1;

const VERIFIED = { app: ["1.11.0"], electron: ["21.3.3"] };

let electron;
try {
  electron = require("electron");
} catch (e) {
  return;
}

const settings = require("./settings");
settings.init(electron, VERIFIED);
if (settings.consumeSafeMode()) return;
settings.logCompat();
require("./version").install(electron);
require("./updater").install();
require("./ipc").install(electron);
require("./inject").install(electron);

module.exports = {};
