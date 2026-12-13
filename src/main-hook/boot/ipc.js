"use strict";

// ---------------------------------------------------------------- IPC wrappers

const { cfg, saveCfg, publicCfg, broadcast, applySettingsPayload } = require("./settings");
const { log } = require("./log");
const { augmentFonts, isSysFont } = require("./fonts");
const { info } = require("./sb-servers");
const { showCommentImageMenu } = require("./comment-image");

let electron;

// Hard cap on the anonymous-danmu getDanmuInfo JSON we relay to the renderer.
const MAX_ANON_DANMU_BYTES = 256 * 1024;

const UPDATE_BLOCK = new Set([
  "update/checkForUpdate",
  "update/updatePatchNow",
  "update/downloadUpdate",
  "update/quitAndInstall",
  "update/updatePatchLater",
]);

// Answers a call without the original listener; returns { value } or null.
function interceptCall(channel, args) {
  if (channel === "store/getData" && typeof args[0] === "string" && args[0].startsWith("bilitweak.anonDanmu:")) {
    const url = args[0].slice("bilitweak.anonDanmu:".length);
    const prefix = "https://api.live.bilibili.com/xlive/web-room/v1/index/getDanmuInfo?";
    return { value: !url.startsWith(prefix) ? null : electron.session.defaultSession.cookies.get({ name: "buvid3" }).then((cookies) => new Promise((resolve) => {
      const cookie = cookies.find((c) => /\.bilibili\.com$/.test(c.domain));
      if (!cookie) return resolve(null);
      let settled = false;
      const finish = (val) => { if (!settled) { settled = true; resolve(val); } };
      const req = require("https").get(url, { headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/106.0.0.0 Safari/537.36",
        Referer: "https://live.bilibili.com/",
        Cookie: "buvid3=" + cookie.value,
      } }, (res) => {
        const chunks = [];
        let size = 0;
        res.on("data", (chunk) => {
          size += chunk.length;
          if (size > MAX_ANON_DANMU_BYTES) { req.destroy(); finish(null); return; }
          chunks.push(chunk);
        });
        res.on("end", () => { try { finish(JSON.parse(Buffer.concat(chunks).toString("utf8"))); } catch (e) { finish(null); } });
        res.on("error", () => finish(null));
      });
      req.setTimeout(8000, () => { req.destroy(); finish(null); });
      req.on("error", () => finish(null));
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
  if (channel === "store/getData" && args[0] === "bilitweak.settings") return { value: publicCfg() };
  if (channel === "store/getData" && args[0] === "bilitweak.sbServers") return { value: info() };
  if (channel === "store/setData" && args[0] === "bilitweak.settings") {
    if (!applySettingsPayload(args[1])) throw new Error("settings persistence failed");
    return { value: true };
  }
  if (channel === "config/getSystemFont" && cfg.systemFont) return { value: cfg.systemFont };
  if (channel === "config/setSystemFont") {
    const font = args[0];
    if (isSysFont(font)) {
      const previous = cfg.systemFont;
      cfg.systemFont = font;
      if (!saveCfg()) {
        cfg.systemFont = previous;
        throw new Error("settings persistence failed");
      }
      broadcast("config/systemFontChange", {});
      log("virtual font selected:", font.name);
      return { value: true };
    }
    if (cfg.systemFont) {
      const previous = cfg.systemFont;
      cfg.systemFont = null;
      if (!saveCfg()) {
        cfg.systemFont = previous;
        throw new Error("settings persistence failed");
      }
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
  const quit = require("./quit");
  return async function (event, ...args) {
    try {
      quit.record(channel);
      if (channel === "bilitweak/showCommentImageMenu") return showCommentImageMenu(electron, event, args[0]);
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
  const quit = require("./quit");
  return function (event, ...args) {
    let hit;
    try {
      quit.record(channel);
      hit = interceptCall(channel, args);
    } catch (e) {
      // A failed interception must still answer the sendSync caller and must not
      // fall through to the original listener.
      log("ipc intercept failed:", channel, e && e.message);
      event.returnValue = false;
      return;
    }
    if (hit) {
      if (channel === "store/getData" && typeof args[0] === "string" && args[0].startsWith("bilitweak.anonDanmu:")) {
        event.returnValue = null;
        return;
      }
      event.returnValue = hit.value;
      return;
    }
    try {
      const transform = resultTransform(channel);
      if (transform) runCaptured(listener, event, args, transform);
      else listener.apply(this, [event].concat(args));
    } catch (e) {
      log("ipc sync handler error:", channel, e && e.message);
      event.returnValue = false;
    }
  };
}

function install(electronValue) {
  electron = electronValue;
  const { ipcMain } = electron;
  const originalHandle = ipcMain.handle.bind(ipcMain);
  const originalHandleOnce = typeof ipcMain.handleOnce === "function" ? ipcMain.handleOnce.bind(ipcMain) : null;
  const originalOn = ipcMain.on.bind(ipcMain);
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
  originalHandle("bilitweak/showCommentImageMenu", wrapAsyncHandler("bilitweak/showCommentImageMenu", function () {}));
}

module.exports = { install };
