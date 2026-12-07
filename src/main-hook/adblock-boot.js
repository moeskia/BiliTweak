"use strict";
/*
 * adblock-boot.js — runs inside the Electron main process (prepended require in /main/index.js).
 *
 * For every webContents it attaches the Chrome DevTools protocol and registers
 * Page.addScriptToEvaluateOnNewDocument, so adblock-inject.js is installed at
 * document start, before the renderer's own scripts issue the feed request.
 * Falls back to executeJavaScript when another debugger already owns the target.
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
  const { app, webContents } = electron;
  const fs = require("fs");
  const os = require("os");
  const path = require("path");

  const ROOT = path.join(process.env.LOCALAPPDATA || os.tmpdir(), "BiliAdBlock");
  const LOG = path.join(ROOT, "hook.log");

  function log() {
    try {
      const line = "[hook " + new Date().toISOString() + "] " + Array.prototype.join.call(arguments, " ") + "\n";
      fs.mkdirSync(ROOT, { recursive: true });
      try {
        const st = fs.statSync(LOG);
        if (st.size > 512 * 1024) fs.writeFileSync(LOG, "");
      } catch (e) {}
      fs.appendFileSync(LOG, line);
    } catch (e) {}
  }

  let source = "";
  try {
    source = fs.readFileSync(path.join(__dirname, "adblock-inject.js"), "utf8");
  } catch (e) {
    log("payload read failed:", e && e.message);
  }
  if (!source) return;

  const attached = new WeakSet();
  const injected = new WeakSet();

  function evalNow(wc, why) {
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
            evalNow(wc, "cdp-fallback");
          });
      } catch (e) {
        log("debugger.attach failed:", why, e && e.message);
      }
    }
    if (!injected.has(wc)) evalNow(wc, why);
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

  log("boot installed, payload bytes:", source.length);
})();