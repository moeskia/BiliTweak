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
(function () {
  if (global.__BILI_ENHANCE_BOOT__) return;
  global.__BILI_ENHANCE_BOOT__ = 1;

  const VERIFIED = { app: ["1.11.0"], electron: ["21.3.3"] };

  let electron;
  try {
    electron = require("electron");
  } catch (e) {
    return;
  }
  const { app, webContents, ipcMain } = electron;
  const fs = require("fs");
  const os = require("os");
  const path = require("path");
  const cp = require("child_process");
  const Module = require("module");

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

  // ---------------------------------------------------------------- settings

  const cfg = {
    disableUpdate: false,
    fakeVersion: "",
    cdnHost: "",
    systemFont: null,
    filterFeedAds: true,
    filterPromotedVideos: true,
    hidePageAds: true,
    hideGameEntry: true,
    hideLivePgcCards: false,
    hidePlayerOverlays: true,
    hideCommentAds: true,
    cleanShareLinks: true,
    showAvId: true,
    blockTelemetry: false,
    stealthLive: false,
    blockKeywords: [],
    blockUpNames: [],
    blockReasons: [],
    blockMids: [],
    hideSidebarKeys: [],
    hideHomeTabs: [],
    minDuration: 0,
    minViews: 0,
    maxAgeDays: 0,
    customCss: "",
    safeModeOnce: false,
  };

  const SIDEBAR_KEYS = new Set(["selected", "dynamic", "mine", "upload", "message", "theme"]);
  const HOME_TAB_KEYS = new Set(["live", "hot", "bangumi", "cinema"]);

  function normalizeKeywords(arr) {
    return arr
      .filter((k) => typeof k === "string")
      .map((k) => k.slice(0, 100))
      .filter((k) => k.length > 0)
      .slice(0, 500);
  }
  function normalizeMids(arr) {
    return arr.filter((m) => Number.isInteger(m) && m > 0).slice(0, 2000);
  }
  function normalizeSidebarKeys(arr) {
    const out = [];
    for (const k of arr) {
      if (typeof k === "string" && SIDEBAR_KEYS.has(k) && out.indexOf(k) === -1) out.push(k);
    }
    return out;
  }
  function normalizeHomeTabs(arr) {
    const out = [];
    for (const k of arr) {
      if (typeof k === "string" && HOME_TAB_KEYS.has(k) && out.indexOf(k) === -1) out.push(k);
    }
    return out;
  }
  function normalizeCdnHost(v) {
    const host = v.trim().toLowerCase();
    return host.length <= 253 && /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host) ? host : "";
  }
  function normalizeCount(v) {
    if (typeof v !== "number" || !Number.isFinite(v)) return 0;
    return Math.max(0, Math.floor(v));
  }

  try {
    const raw = JSON.parse(fs.readFileSync(CFG_FILE, "utf8"));
    if (typeof raw.disableUpdate === "boolean") cfg.disableUpdate = raw.disableUpdate;
    if (typeof raw.fakeVersion === "string") cfg.fakeVersion = raw.fakeVersion;
    if (typeof raw.cdnHost === "string") cfg.cdnHost = normalizeCdnHost(raw.cdnHost);
    if (raw.systemFont && typeof raw.systemFont === "object") cfg.systemFont = raw.systemFont;
    if (typeof raw.filterFeedAds === "boolean") cfg.filterFeedAds = raw.filterFeedAds;
    if (typeof raw.filterPromotedVideos === "boolean") cfg.filterPromotedVideos = raw.filterPromotedVideos;
    if (typeof raw.hidePageAds === "boolean") cfg.hidePageAds = raw.hidePageAds;
    if (typeof raw.hideGameEntry === "boolean") cfg.hideGameEntry = raw.hideGameEntry;
    if (typeof raw.hideLivePgcCards === "boolean") cfg.hideLivePgcCards = raw.hideLivePgcCards;
    if (typeof raw.hidePlayerOverlays === "boolean") cfg.hidePlayerOverlays = raw.hidePlayerOverlays;
    if (typeof raw.hideCommentAds === "boolean") cfg.hideCommentAds = raw.hideCommentAds;
    if (typeof raw.cleanShareLinks === "boolean") cfg.cleanShareLinks = raw.cleanShareLinks;
    if (typeof raw.showAvId === "boolean") cfg.showAvId = raw.showAvId;
    if (typeof raw.blockTelemetry === "boolean") cfg.blockTelemetry = raw.blockTelemetry;
    if (typeof raw.stealthLive === "boolean") cfg.stealthLive = raw.stealthLive;
    if (Array.isArray(raw.blockKeywords)) cfg.blockKeywords = normalizeKeywords(raw.blockKeywords);
    if (Array.isArray(raw.blockUpNames)) cfg.blockUpNames = normalizeKeywords(raw.blockUpNames);
    if (Array.isArray(raw.blockReasons)) cfg.blockReasons = normalizeKeywords(raw.blockReasons);
    if (Array.isArray(raw.blockMids)) cfg.blockMids = normalizeMids(raw.blockMids);
    if (Array.isArray(raw.hideSidebarKeys)) cfg.hideSidebarKeys = normalizeSidebarKeys(raw.hideSidebarKeys);
    if (Array.isArray(raw.hideHomeTabs)) cfg.hideHomeTabs = normalizeHomeTabs(raw.hideHomeTabs);
    if (Number.isInteger(raw.minDuration) && raw.minDuration >= 0) cfg.minDuration = raw.minDuration;
    if (Number.isInteger(raw.minViews) && raw.minViews >= 0) cfg.minViews = raw.minViews;
    if (Number.isInteger(raw.maxAgeDays) && raw.maxAgeDays >= 0) cfg.maxAgeDays = raw.maxAgeDays;
    if (typeof raw.customCss === "string") cfg.customCss = raw.customCss.slice(0, 65536);
    if (typeof raw.safeModeOnce === "boolean") cfg.safeModeOnce = raw.safeModeOnce;
  } catch (e) {}

  // Safe mode: consume the one-shot flag and exit before any patching.
  if (cfg.safeModeOnce) {
    cfg.safeModeOnce = false;
    try { fs.writeFileSync(CFG_FILE, JSON.stringify(cfg, null, 2)); } catch (e) {}
    log("safe mode: skipped all hooks for this launch");
    return;
  }

  function saveCfg() {
    try {
      fs.mkdirSync(ROOT, { recursive: true });
      fs.writeFileSync(CFG_FILE, JSON.stringify(cfg, null, 2));
    } catch (e) {
      log("settings write failed:", e && e.message);
    }
  }

  const realAppVersion = app.getVersion();
  const electronVersion = process.versions.electron || "";
  const compat = {
    app: realAppVersion,
    electron: electronVersion,
    verified: VERIFIED.app.indexOf(realAppVersion) !== -1 && VERIFIED.electron.indexOf(electronVersion) !== -1,
  };
  log("compat: app=" + compat.app + " electron=" + compat.electron + " verified=" + compat.verified);

  function publicCfg() {
    return {
      disableUpdate: !!cfg.disableUpdate,
      fakeVersion: cfg.fakeVersion || "",
      cdnHost: cfg.cdnHost || "",
      filterFeedAds: !!cfg.filterFeedAds,
      filterPromotedVideos: !!cfg.filterPromotedVideos,
      hidePageAds: !!cfg.hidePageAds,
      hideGameEntry: !!cfg.hideGameEntry,
      hideLivePgcCards: !!cfg.hideLivePgcCards,
      hidePlayerOverlays: !!cfg.hidePlayerOverlays,
      hideCommentAds: !!cfg.hideCommentAds,
      cleanShareLinks: !!cfg.cleanShareLinks,
      showAvId: !!cfg.showAvId,
      blockTelemetry: !!cfg.blockTelemetry,
      stealthLive: !!cfg.stealthLive,
      blockKeywords: cfg.blockKeywords.slice(),
      blockUpNames: cfg.blockUpNames.slice(),
      blockReasons: cfg.blockReasons.slice(),
      blockMids: cfg.blockMids.slice(),
      hideSidebarKeys: cfg.hideSidebarKeys.slice(),
      hideHomeTabs: cfg.hideHomeTabs.slice(),
      minDuration: cfg.minDuration,
      minViews: cfg.minViews,
      maxAgeDays: cfg.maxAgeDays,
      customCss: cfg.customCss,
      safeModeOnce: !!cfg.safeModeOnce,
      compat: { app: compat.app, electron: compat.electron, verified: compat.verified },
    };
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

  // ---------------------------------------------------------------- fonts

  let fontsCache = null;

  function systemFonts() {
    if (fontsCache) return fontsCache;
    const families = new Set();

    function addName(raw) {
      if (!raw || typeof raw !== "string") return;
      const name = raw.replace(/\s*\((TrueType|OpenType|All res)\)\s*$/i, "").trim();
      for (const part of name.split("&")) {
        const family = part.trim();
        if (family && family.charAt(0) !== "@") families.add(family);
      }
    }

    // PowerShell + GDI+ returns real font family names (localized, including
    // families whose names contain spaces); reg.exe is only a fallback.
    let usedPowerShell = false;
    try {
      const script =
        "Add-Type -AssemblyName System.Drawing;" +
        "[Console]::OutputEncoding=[Text.Encoding]::UTF8;" +
        "(New-Object System.Drawing.Text.InstalledFontCollection).Families | ForEach-Object { $_.Name } | ConvertTo-Json -Compress";
      const out = cp.execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
        encoding: "utf8",
        windowsHide: true,
        timeout: 20000,
      });
      const parsed = JSON.parse(String(out));
      const names = Array.isArray(parsed) ? parsed : [parsed];
      for (const name of names) addName(name);
      usedPowerShell = families.size > 0;
    } catch (e) {
      log("powershell font enumeration failed:", e && e.message);
    }

    if (!usedPowerShell) {
      const roots = [
        "HKLM\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Fonts",
        "HKCU\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Fonts",
      ];
      for (const root of roots) {
        try {
          const out = cp.execFileSync("reg.exe", ["query", root], {
            encoding: "utf8",
            windowsHide: true,
            timeout: 8000,
          });
          for (const line of String(out).split(/\r?\n/)) {
            const m = line.match(/^\s{4}(.+?)\s{2,}REG_\w+\s{2,}(.+)$/);
            if (m) addName(m[1]);
          }
        } catch (e) {
          log("reg font enumeration failed:", root, e && e.message);
        }
      }
    }

    fontsCache = Array.from(families)
      .sort(function (a, b) { return a.localeCompare(b, "zh-CN"); })
      .map(function (family) {
        const id = "sysfont_" + Buffer.from(family, "utf8").toString("hex");
        return {
          id: id,
          name: family,
          isDefaultFont: false,
          isReady: true,
          dataFont: id,
          path: "",
          cssFile: "",
          zipPath: "",
          url: "",
          hrefs: [],
        };
      });
    log("system fonts discovered:", fontsCache.length, usedPowerShell ? "(powershell)" : "(reg)");
    return fontsCache;
  }

  function augmentFonts(list) {
    if (!Array.isArray(list)) return list;
    return list.concat(systemFonts());
  }

  function isSysFont(font) {
    return !!(font && typeof font.id === "string" && font.id.indexOf("sysfont_") === 0);
  }

  // ---------------------------------------------------------------- version spoof

  // electron-updater (ElectronAppAdapter) calls app.getVersion() on every check,
  // so overriding it makes the fake version participate in update comparison.
  const realGetVersion = app.getVersion.bind(app);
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

  try {
    app.getVersion = function () {
      return fakeVersionForUpdate() || realGetVersion();
    };
    log("app.getVersion patched");
  } catch (e) {
    log("app.getVersion patch failed:", e && e.message);
  }
  // ---------------------------------------------------------------- updater

  // Keep the original methods but short-circuit them while disableUpdate is on.
  (function patchUpdaterModule() {
    const originalLoad = Module._load;
    Module._load = function (request, parent, isMain) {
      const exportsValue = originalLoad.apply(this, arguments);
      try {
        if (typeof request === "string" && request.indexOf("electron-updater") !== -1 &&
            exportsValue && exportsValue.autoUpdater) {
          const au = exportsValue.autoUpdater;
          for (const name of ["checkForUpdates", "checkForUpdatesAndNotify", "downloadUpdate"]) {
            if (typeof au[name] === "function") {
              const original = au[name].bind(au);
              au[name] = function () {
                if (cfg.disableUpdate) {
                  log("updater call blocked:", name);
                  return Promise.resolve(null);
                }
                return original.apply(null, arguments);
              };
            }
          }
          if (typeof au.quitAndInstall === "function") {
            const originalQuit = au.quitAndInstall.bind(au);
            au.quitAndInstall = function () {
              if (cfg.disableUpdate) {
                log("updater quitAndInstall blocked");
                return;
              }
              return originalQuit.apply(null, arguments);
            };
          }
          log("electron-updater patched");
          updaterInstances.add(au);
          applyUpdaterVersion();
        }
      } catch (e) {
        log("updater patch failed:", e && e.message);
      }
      return exportsValue;
    };
  })();

  // ---------------------------------------------------------------- IPC wrappers

  const originalHandle = ipcMain.handle.bind(ipcMain);
  const originalHandleOnce = typeof ipcMain.handleOnce === "function" ? ipcMain.handleOnce.bind(ipcMain) : null;
  const originalOn = ipcMain.on.bind(ipcMain);

  function applySettingsPayload(value) {
    const v = value && typeof value === "object" ? value : {};
    if (typeof v.disableUpdate === "boolean") cfg.disableUpdate = v.disableUpdate;
    if (typeof v.fakeVersion === "string") cfg.fakeVersion = v.fakeVersion.trim();
    if (typeof v.cdnHost === "string") cfg.cdnHost = normalizeCdnHost(v.cdnHost);
    if (typeof v.filterFeedAds === "boolean") cfg.filterFeedAds = v.filterFeedAds;
    if (typeof v.filterPromotedVideos === "boolean") cfg.filterPromotedVideos = v.filterPromotedVideos;
    if (typeof v.hidePageAds === "boolean") cfg.hidePageAds = v.hidePageAds;
    if (typeof v.hideGameEntry === "boolean") cfg.hideGameEntry = v.hideGameEntry;
    if (typeof v.hideLivePgcCards === "boolean") cfg.hideLivePgcCards = v.hideLivePgcCards;
    if (typeof v.hidePlayerOverlays === "boolean") cfg.hidePlayerOverlays = v.hidePlayerOverlays;
    if (typeof v.hideCommentAds === "boolean") cfg.hideCommentAds = v.hideCommentAds;
    if (typeof v.cleanShareLinks === "boolean") cfg.cleanShareLinks = v.cleanShareLinks;
    if (typeof v.showAvId === "boolean") cfg.showAvId = v.showAvId;
    if (typeof v.blockTelemetry === "boolean") cfg.blockTelemetry = v.blockTelemetry;
    if (typeof v.stealthLive === "boolean") cfg.stealthLive = v.stealthLive;
    if (Array.isArray(v.blockKeywords)) cfg.blockKeywords = normalizeKeywords(v.blockKeywords);
    if (Array.isArray(v.blockUpNames)) cfg.blockUpNames = normalizeKeywords(v.blockUpNames);
    if (Array.isArray(v.blockReasons)) cfg.blockReasons = normalizeKeywords(v.blockReasons);
    if (Array.isArray(v.blockMids)) cfg.blockMids = normalizeMids(v.blockMids);
    if (Array.isArray(v.hideSidebarKeys)) cfg.hideSidebarKeys = normalizeSidebarKeys(v.hideSidebarKeys);
    if (Array.isArray(v.hideHomeTabs)) cfg.hideHomeTabs = normalizeHomeTabs(v.hideHomeTabs);
    if (typeof v.minDuration === "number" && Number.isFinite(v.minDuration)) {
      cfg.minDuration = normalizeCount(v.minDuration);
    }
    if (typeof v.minViews === "number" && Number.isFinite(v.minViews)) {
      cfg.minViews = normalizeCount(v.minViews);
    }
    if (typeof v.maxAgeDays === "number" && Number.isFinite(v.maxAgeDays)) {
      cfg.maxAgeDays = normalizeCount(v.maxAgeDays);
    }
    if (typeof v.customCss === "string") cfg.customCss = v.customCss.slice(0, 65536);
    if (typeof v.safeModeOnce === "boolean") cfg.safeModeOnce = v.safeModeOnce;
    saveCfg();
    broadcast("bilienhance/settingsChange", publicCfg());
    log("settings changed:",
      "disableUpdate=" + !!cfg.disableUpdate,
      "fakeVersion=" + (cfg.fakeVersion || ""),
      "cdnHost=" + (cfg.cdnHost || ""),
      "filterFeedAds=" + !!cfg.filterFeedAds,
      "filterPromotedVideos=" + !!cfg.filterPromotedVideos,
      "hidePageAds=" + !!cfg.hidePageAds,
      "hideGameEntry=" + !!cfg.hideGameEntry,
      "livePgc=" + !!cfg.hideLivePgcCards,
      "playerOv=" + !!cfg.hidePlayerOverlays,
      "cmAds=" + !!cfg.hideCommentAds,
      "cleanShareLinks=" + !!cfg.cleanShareLinks,
      "showAvId=" + !!cfg.showAvId,
      "telemetry=" + !!cfg.blockTelemetry,
      "stealthLive=" + !!cfg.stealthLive,
      "keywords=" + cfg.blockKeywords.length,
      "upNames=" + cfg.blockUpNames.length,
      "reasons=" + cfg.blockReasons.length,
      "mids=" + cfg.blockMids.length,
      "sidebar=" + cfg.hideSidebarKeys.join(","),
      "homeTabs=" + cfg.hideHomeTabs.join(","),
      "minDuration=" + cfg.minDuration,
      "minViews=" + cfg.minViews,
      "maxAgeDays=" + cfg.maxAgeDays,
      "css=" + cfg.customCss.length,
      "safeMode=" + !!cfg.safeModeOnce);
    applyUpdaterVersion();
    return true;
  }

  const UPDATE_BLOCK = new Set([
    "update/checkForUpdate",
    "update/updatePatchNow",
    "update/downloadUpdate",
    "update/quitAndInstall",
    "update/updatePatchLater",
  ]);

  // Answers a call without the original listener; returns { value } or null.
  function interceptCall(channel, args) {
    if (channel === "store/getData" && typeof args[0] === "string" && args[0].startsWith("bilienhance.anonDanmu:")) {
      const url = args[0].slice(22);
      const prefix = "https://api.live.bilibili.com/xlive/web-room/v1/index/getDanmuInfo?";
      return { value: !url.startsWith(prefix) ? null : electron.session.defaultSession.cookies.get({ name: "buvid3" }).then((cookies) => new Promise((resolve) => {
        const cookie = cookies.find((c) => /\.bilibili\.com$/.test(c.domain));
        if (!cookie) return resolve(null);
        const req = require("https").get(url, { headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/106.0.0.0 Safari/537.36",
          Referer: "https://live.bilibili.com/",
          Cookie: "buvid3=" + cookie.value,
        } }, (res) => {
          let text = "";
          res.setEncoding("utf8");
          res.on("data", (chunk) => { text += chunk; });
          res.on("end", () => { try { resolve(JSON.parse(text)); } catch (e) { resolve(null); } });
        });
        req.setTimeout(8000, () => { req.destroy(); resolve(null); });
        req.on("error", () => resolve(null));
      })).catch(() => null) };
    }
    if (cfg.disableUpdate && UPDATE_BLOCK.has(channel)) {
      log("update IPC blocked:", channel);
      return { value: true };
    }
    if (cfg.disableUpdate && channel === "config/getIsAutoUpdate") return { value: false };
    if (cfg.disableUpdate && (channel === "config/setIsAutoUpdate" || channel === "config/setIsForceUpdate")) {
      return { value: true };
    }
    if (channel === "store/getData" && args[0] === "bilienhance.settings") return { value: publicCfg() };
    if (channel === "store/setData" && args[0] === "bilienhance.settings") return { value: applySettingsPayload(args[1]) };
    if (channel === "config/getSystemFont" && cfg.systemFont) return { value: cfg.systemFont };
    if (channel === "config/setSystemFont") {
      const font = args[0];
      if (isSysFont(font)) {
        cfg.systemFont = font;
        saveCfg();
        broadcast("config/systemFontChange", {});
        log("virtual font selected:", font.name);
        return { value: true };
      }
      if (cfg.systemFont) {
        cfg.systemFont = null;
        saveCfg();
      }
    }
    return null;
  }

  function resultTransform(channel) {
    if (channel === "system/getFontsInfo") return augmentFonts;
    const v = cfg.fakeVersion;
    if (!v) return null;
    if (channel === "app/version") {
      return (r) => (r && typeof r === "object" ? Object.assign({}, r, { data: v }) : v);
    }
    if (channel === "app/getAppInfo") {
      return (r) => (r && typeof r === "object" ? Object.assign({}, r, { version: v, install_version: v }) : r);
    }
    return null;
  }

  function wrapAsyncHandler(channel, listener) {
    return async function (event, ...args) {
      try {
        const hit = interceptCall(channel, args);
        if (hit) return hit.value;
        const result = await listener.apply(this, [event].concat(args));
        const transform = resultTransform(channel);
        return transform ? transform(result) : result;
      } catch (e) {
        log("ipc handler error:", channel, e && e.message);
        throw e;
      }
    };
  }

  function runCaptured(listener, event, args, transform) {
    const proxied = new Proxy(event, {
      set(target, prop, value) {
        target[prop] = prop === "returnValue" ? transform(value) : value;
        return true;
      },
    });
    listener.apply(this, [proxied].concat(args));
  }

  function wrapSyncHandler(channel, listener) {
    return function (event, ...args) {
      try {
        const hit = interceptCall(channel, args);
        if (hit) {
          if (channel === "store/getData" && typeof args[0] === "string" && args[0].startsWith("bilienhance.anonDanmu:")) {
            event.returnValue = null;
            return;
          }
          event.returnValue = hit.value;
          return;
        }
        const transform = resultTransform(channel);
        if (transform) runCaptured(listener, event, args, transform);
        else listener.apply(this, [event].concat(args));
      } catch (e) {
        log("ipc sync handler error:", channel, e && e.message);
      }
    };
  }

  ipcMain.handle = function (channel, listener) {
    return originalHandle(channel, wrapAsyncHandler(channel, listener));
  };
  if (originalHandleOnce) {
    ipcMain.handleOnce = function (channel, listener) {
      return originalHandleOnce(channel, wrapAsyncHandler(channel, listener));
    };
  }
  ipcMain.on = function (channel, listener) {
    return originalOn(channel, wrapSyncHandler(channel, listener));
  };

  // ---------------------------------------------------------------- page injection

  let source = "";
  try {
    source = fs.readFileSync(path.join(__dirname, "enhance-inject.js"), "utf8");
  } catch (e) {
    log("payload read failed:", e && e.message);
  }
  if (!source) return;

  const attached = new WeakSet();
  const injected = new WeakSet();

  function evalNow(wc) {
    if (!wc || wc.isDestroyed()) return;
    try {
      const p = wc.executeJavaScript(source, true);
      if (p && typeof p.catch === "function") p.catch(function () {});
    } catch (e) {}
  }

  function ensure(wc, why) {
    if (!wc || wc.isDestroyed()) return;
    if (!attached.has(wc)) {
      try {
        wc.debugger.attach("1.3");
        attached.add(wc);
        log("debugger attached:", why, wc.getType(), wc.getURL());
        wc.debugger.on("detach", function () {
          attached.delete(wc);
          injected.delete(wc);
          log("debugger detached");
        });
        wc.debugger
          .sendCommand("Page.enable")
          .then(function () {
            return wc.debugger.sendCommand("Page.addScriptToEvaluateOnNewDocument", { source: source });
          })
          .then(function () {
            injected.add(wc);
            log("document-start injection armed:", wc.getURL());
          })
          .catch(function (e) {
            log("addScriptToEvaluateOnNewDocument failed:", e && e.message);
            evalNow(wc);
          });
      } catch (e) {
        log("debugger.attach failed:", why, e && e.message);
      }
    }
    if (!injected.has(wc)) evalNow(wc);
  }

  try {
    app.on("web-contents-created", function (_event, wc) {
      ensure(wc, "created");
      try {
        wc.on("did-start-loading", function () { ensure(wc, "start-loading"); });
        wc.on("dom-ready", function () { ensure(wc, "dom-ready"); });
        wc.on("did-navigate", function () { ensure(wc, "did-navigate"); });
      } catch (e) {}
    });
  } catch (e) {
    log("web-contents-created hook failed:", e && e.message);
  }

  function all() {
    try {
      webContents.getAllWebContents().forEach(function (wc) { ensure(wc, "sweep"); });
    } catch (e) {}
  }

  try {
    if (app.isReady()) all();
    else app.whenReady().then(all).catch(function () {});
  } catch (e) {}

  try {
    setInterval(all, 4000);
  } catch (e) {}

  log("boot installed, payload bytes:", source.length, "fonts:", systemFonts().length);
})();
