"use strict";

// ---------------------------------------------------------------- page injection

const fs = require("fs");
const path = require("path");
const { log } = require("./log");
const { systemFonts } = require("./fonts");

let webContents;
let source = "";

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

function all() {
  try {
    webContents.getAllWebContents().forEach(function (wc) { ensure(wc, "sweep"); });
  } catch (e) {}
}

function install(electron) {
  const { app } = electron;
  webContents = electron.webContents;
  try {
    source = fs.readFileSync(path.join(__dirname, "enhance-inject.js"), "utf8");
  } catch (e) {
    log("payload read failed:", e && e.message);
  }
  if (!source) return;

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

  try {
    if (app.isReady()) all();
    else app.whenReady().then(all).catch(function () {});
  } catch (e) {}

  try {
    setInterval(all, 4000);
  } catch (e) {}

  log("boot installed, payload bytes:", source.length, "fonts:", systemFonts().length);
}

module.exports = { install };
