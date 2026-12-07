"use strict";
/*
 * adblock-boot.js — main-process half of BiliAdBlock.
 *
 * Loaded by a require() prepended to /index.js and /main/index.js inside the
 * rebuilt app.asar. Responsibilities:
 *
 *   1. inject adblock-inject.js into every webContents at document start
 *   2. expose all installed Windows font families through system/getFontsInfo
 *      and intercept config/setSystemFont for the synthetic "sysfont_*" entries
 *   3. honour settings stored in %LOCALAPPDATA%\BiliAdBlock\settings.json:
 *        - disableUpdate: block update IPC and electron-updater calls
 *        - fakeVersion:   spoof app/version + app/getAppInfo.version
 *      The renderer reads/writes that object through store/getData /
 *      store/setData with the key "biliadblock.settings".
 */
(function () {
  if (global.__BILI_ADBLOCK_BOOT__) return;
  global.__BILI_ADBLOCK_BOOT__ = 1;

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

  const ROOT = path.join(process.env.LOCALAPPDATA || os.tmpdir(), "BiliAdBlock");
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

  const cfg = { disableUpdate: false, fakeVersion: "", systemFont: null };
  try {
    const raw = JSON.parse(fs.readFileSync(CFG_FILE, "utf8"));
    if (typeof raw.disableUpdate === "boolean") cfg.disableUpdate = raw.disableUpdate;
    if (typeof raw.fakeVersion === "string") cfg.fakeVersion = raw.fakeVersion;
    if (raw.systemFont && typeof raw.systemFont === "object") cfg.systemFont = raw.systemFont;
  } catch (e) {}

  function saveCfg() {
    try {
      fs.mkdirSync(ROOT, { recursive: true });
      fs.writeFileSync(CFG_FILE, JSON.stringify(cfg, null, 2));
    } catch (e) {
      log("settings write failed:", e && e.message);
    }
  }

  function publicCfg() {
    return { disableUpdate: !!cfg.disableUpdate, fakeVersion: cfg.fakeVersion || "" };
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

  function hexEncode(text) {
    return Buffer.from(String(text), "utf8").toString("hex");
  }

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
        const id = "sysfont_" + hexEncode(family);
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
          const wrapped = {};
          for (const name of ["checkForUpdates", "checkForUpdatesAndNotify", "downloadUpdate"]) {
            if (typeof au[name] === "function" && !wrapped[name]) {
              const original = au[name].bind(au);
              wrapped[name] = 1;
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
    saveCfg();
    broadcast("biliadblock/settingsChange", publicCfg());
    log("settings changed:", JSON.stringify(publicCfg()));
    applyUpdaterVersion();
    return true;
  }

  function wrapAsyncHandler(channel, listener) {
    return async function (event) {
      const args = Array.prototype.slice.call(arguments, 1);
      try {
        if (cfg.disableUpdate && (channel === "update/checkForUpdate" || channel === "update/updatePatchNow")) {
          log("update IPC blocked:", channel);
          return true;
        }
        if (channel === "config/setSystemFont") {
          const font = args[0];
          if (isSysFont(font)) {
            cfg.systemFont = font;
            saveCfg();
            broadcast("config/systemFontChange", {});
            log("virtual font selected:", font.name);
            return true;
          }
          if (cfg.systemFont) {
            cfg.systemFont = null;
            saveCfg();
          }
        }
        if (channel === "store/setData" && args[0] === "biliadblock.settings") {
          return applySettingsPayload(args[1]);
        }
        let result = await listener.apply(this, [event].concat(args));
        if (channel === "app/version" && cfg.fakeVersion) {
          result = result && typeof result === "object" ? Object.assign({}, result, { data: cfg.fakeVersion }) : cfg.fakeVersion;
        } else if (channel === "app/getAppInfo" && cfg.fakeVersion && result && typeof result === "object") {
          result = Object.assign({}, result, { version: cfg.fakeVersion, install_version: cfg.fakeVersion });
        } else if (channel === "system/getFontsInfo") {
          result = augmentFonts(result);
        } else if (channel === "config/getSystemFont" && cfg.systemFont) {
          result = cfg.systemFont;
        } else if (channel === "store/getData" && args[0] === "biliadblock.settings") {
          result = publicCfg();
        }
        return result;
      } catch (e) {
        log("ipc handler error:", channel, e && e.message);
        throw e;
      }
    };
  }

  function runCaptured(listener, event, args, transform) {
    const proxied = new Proxy(event, {
      set(target, prop, value) {
        if (prop === "returnValue") {
          target.returnValue = transform ? transform(value) : value;
          return true;
        }
        target[prop] = value;
        return true;
      },
      get(target, prop, receiver) {
        return Reflect.get(target, prop, receiver);
      },
    });
    listener.apply(this, [proxied].concat(args));
  }

  function wrapSyncHandler(channel, listener) {
    return function (event) {
      const args = Array.prototype.slice.call(arguments, 1);
      try {
        if (cfg.disableUpdate && (channel === "update/checkForUpdate" || channel === "update/updatePatchNow")) {
          log("update IPC blocked (sync):", channel);
          event.returnValue = true;
          return;
        }
        if (channel === "store/getData" && args[0] === "biliadblock.settings") {
          event.returnValue = publicCfg();
          return;
        }
        if (channel === "store/setData" && args[0] === "biliadblock.settings") {
          event.returnValue = applySettingsPayload(args[1]);
          return;
        }
        if (channel === "config/setSystemFont") {
          const font = args[0];
          if (isSysFont(font)) {
            cfg.systemFont = font;
            saveCfg();
            broadcast("config/systemFontChange", {});
            event.returnValue = true;
            return;
          }
          if (cfg.systemFont) {
            cfg.systemFont = null;
            saveCfg();
          }
        }
        if (channel === "config/getSystemFont" && cfg.systemFont) {
          event.returnValue = cfg.systemFont;
          return;
        }
        if (channel === "system/getFontsInfo") {
          runCaptured(listener, event, args, augmentFonts);
          return;
        }
        if (channel === "app/getAppInfo" && cfg.fakeVersion) {
          runCaptured(listener, event, args, function (value) {
            return value && typeof value === "object" ? Object.assign({}, value, { version: cfg.fakeVersion, install_version: cfg.fakeVersion }) : value;
          });
          return;
        }
        if (channel === "app/version" && cfg.fakeVersion) {
          runCaptured(listener, event, args, function (value) {
            return value && typeof value === "object" ? Object.assign({}, value, { data: cfg.fakeVersion }) : value;
          });
          return;
        }
        listener.apply(this, [event].concat(args));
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
    source = fs.readFileSync(path.join(__dirname, "adblock-inject.js"), "utf8");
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





