"use strict";
(function () {
  const __defs = {
    // ---- module: comment-image
    "comment-image": function (module, exports, require) {
"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { log } = require("./log");

const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
const REDIRECTS = new Set([301, 302, 303, 307, 308]);
const IMAGE_TYPES = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".bmp": "image/bmp",
};
const TYPE_EXTENSIONS = {
  "image/jpeg": ".jpg",
  "image/jpg": ".jpg",
  "image/pjpeg": ".jpg",
  "image/png": ".png",
  "image/gif": ".gif",
  "image/webp": ".webp",
  "image/avif": ".avif",
  "image/bmp": ".bmp",
  "image/x-bmp": ".bmp",
  "image/x-ms-bmp": ".bmp",
  "image/svg+xml": ".svg",
  "image/tiff": ".tif",
  "image/x-icon": ".ico",
  "image/vnd.microsoft.icon": ".ico",
};

function validatedUrl(value) {
  let url;
  try { url = new URL(value); } catch (e) { throw new Error("invalid image URL"); }
  if (url.protocol !== "https:" || url.username || url.password || url.port && url.port !== "443" ||
      !/(?:^|\.)(?:bilibili\.com|hdslb\.com)$/i.test(url.hostname) || !/\/bfs\//i.test(url.pathname)) {
    throw new Error("unsupported image URL");
  }
  return url;
}

function originalImageUrl(value) {
  const url = validatedUrl(value);
  url.hostname = url.hostname.replace(/^pre-(?=i\d+\.hdslb\.com$)/i, "");
  url.pathname = url.pathname.replace(/@[^/]*$/, "");
  for (const key of [...url.searchParams.keys()]) {
    if (/^(?:x-oss-process|x-bce-process|imageview2(?:\/.*)?|imagemogr2(?:\/.*)?|format|width|height|resize|quality)$/i.test(key)) {
      url.searchParams.delete(key);
    }
  }
  return url;
}

function filenameFromUrl(value, contentType) {
  const url = originalImageUrl(value);
  let name = url.pathname.slice(url.pathname.lastIndexOf("/") + 1);
  try { name = decodeURIComponent(name); } catch (e) {}
  name = name.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").replace(/[. ]+$/g, "").trim();
  const sourceExtension = path.extname(name).toLowerCase();
  const subtype = (contentType || "").match(/^image\/([a-z0-9]{1,16})$/);
  let extension = TYPE_EXTENSIONS[contentType] || (subtype ? "." + subtype[1] :
    !contentType && IMAGE_TYPES[sourceExtension] ? sourceExtension : ".img");
  if (extension === ".jpg" && sourceExtension === ".jpeg") extension = ".jpeg";
  if (sourceExtension) name = name.slice(0, -sourceExtension.length);
  if (!name || name === "." || name === "..") name = "评论图片";
  if (/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(name)) name = "_" + name;
  return name.slice(0, 180 - extension.length) + extension;
}

function fetchImage(net, value, session, redirects = 0) {
  const url = originalImageUrl(value);
  const imageType = IMAGE_TYPES[path.extname(url.pathname).toLowerCase()] || "image/*";
  return new Promise((resolve, reject) => {
    const request = net.request({ url: url.toString(), session, redirect: "manual" });
    let settled = false;
    const timer = setTimeout(() => fail(new Error("image request timed out")), 15000);
    function fail(error) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(error);
      request.abort();
    }
    request.on("error", fail);
    request.on("abort", () => fail(new Error("image request aborted")));
    request.on("close", () => fail(new Error("image request closed")));
    request.on("redirect", (statusCode, method, location) => {
      if (settled) return;
      if (!REDIRECTS.has(statusCode) || !location || redirects >= 4) return fail(new Error("too many image redirects"));
      let next;
      try { next = originalImageUrl(new URL(location, url).toString()); } catch (error) { return fail(error); }
      settled = true;
      clearTimeout(timer);
      request.abort();
      fetchImage(net, next.toString(), session, redirects + 1).then(resolve, reject);
    });
    request.on("response", (response) => {
      response.on("error", fail);
      response.on("aborted", () => fail(new Error("image response aborted")));
      if (settled) return;
      if (response.statusCode !== 200) return fail(new Error("image request failed: HTTP " + response.statusCode));
      const header = response.headers["content-type"];
      const contentType = String(Array.isArray(header) ? header[0] : header || "").split(";")[0].trim().toLowerCase();
      if (contentType && !/^image\//.test(contentType)) return fail(new Error("response is not an image"));
      const contentLength = Number(response.headers["content-length"]);
      if (Number.isFinite(contentLength) && contentLength > MAX_IMAGE_BYTES) return fail(new Error("image is too large"));
      const chunks = [];
      let size = 0;
      response.on("end", () => {
        if (settled) return;
        if (!size) return fail(new Error("empty image"));
        settled = true;
        clearTimeout(timer);
        resolve({ data: Buffer.concat(chunks), contentType });
      });
      response.on("data", (chunk) => {
        if (settled) return;
        size += chunk.length;
        if (size > MAX_IMAGE_BYTES) return fail(new Error("image is too large"));
        chunks.push(chunk);
      });
    });
    try {
      request.setHeader("User-Agent", "Mozilla/5.0 BiliTweak");
      request.setHeader("Referer", "https://www.bilibili.com/");
      request.setHeader("Accept", imageType + ", */*;q=0.1");
      request.end();
    } catch (error) { fail(error); }
  });
}

async function saveCommentImage(electron, value, owner) {
  const url = originalImageUrl(value);
  const image = await fetchImage(electron.net, url.toString(), owner && owner.webContents && owner.webContents.session);
  const filename = filenameFromUrl(url.toString(), image.contentType);
  const options = {
    defaultPath: path.join(electron.app.getPath("downloads"), filename),
    filters: [{ name: "图片", extensions: [path.extname(filename).slice(1)] }, { name: "所有文件", extensions: ["*"] }],
  };
  const result = await (owner ? electron.dialog.showSaveDialog(owner, options) : electron.dialog.showSaveDialog(options));
  if (result.canceled || !result.filePath) return { cancelled: true };

  const tempPath = path.join(path.dirname(result.filePath), ".t" + crypto.randomBytes(4).toString("hex"));
  try {
    await fs.promises.writeFile(tempPath, image.data, { flag: "wx" });
    await fs.promises.rename(tempPath, result.filePath);
  } catch (error) {
    try { await fs.promises.unlink(tempPath); } catch (e) {}
    throw error;
  }
  return true;
}

function showCommentImageMenu(electron, event, value) {
  const url = originalImageUrl(value).toString();
  const owner = electron.BrowserWindow.fromWebContents(event.sender);
  const menu = electron.Menu.buildFromTemplate([{
    label: "保存图片",
    click() {
      return saveCommentImage(electron, url, owner).catch((error) => {
        log("comment image save failed:", error && error.message);
        try { electron.dialog.showErrorBox("保存图片失败", "图片下载或保存失败，请检查网络和保存路径。"); } catch (e) {}
      });
    },
  }]);
  menu.popup(owner ? { window: owner } : {});
  return true;
}

module.exports = { saveCommentImage, showCommentImageMenu, filenameFromUrl, originalImageUrl, validatedUrl };

    },
    // ---- module: fonts
    "fonts": function (module, exports, require) {
"use strict";

// ---------------------------------------------------------------- fonts

const cp = require("child_process");
const { log } = require("./log");

let fontsCache = null;

// PowerShell + GDI+ returns real font family names (localized, including
// families whose names contain spaces); reg.exe is only a fallback.
const PS_ARGS = ["-NoProfile", "-NonInteractive", "-Command",
  "Add-Type -AssemblyName System.Drawing;" +
  "[Console]::OutputEncoding=[Text.Encoding]::UTF8;" +
  "(New-Object System.Drawing.Text.InstalledFontCollection).Families | ForEach-Object { $_.Name } | ConvertTo-Json -Compress"];
const PS_OPTS = { encoding: "utf8", windowsHide: true, timeout: 20000 };

function addName(families, raw) {
  if (!raw || typeof raw !== "string") return;
  const name = raw.replace(/\s*\((TrueType|OpenType|All res)\)\s*$/i, "").trim();
  for (const part of name.split("&")) {
    const family = part.trim();
    if (family && family.charAt(0) !== "@") families.add(family);
  }
}

function parsePowerShell(out) {
  const families = new Set();
  const parsed = JSON.parse(String(out));
  for (const name of Array.isArray(parsed) ? parsed : [parsed]) addName(families, name);
  return families;
}

// Fill the cache off the main thread so startup never waits on PowerShell;
// systemFonts() still enumerates synchronously if asked before this finishes.
function warmFonts() {
  cp.execFile("powershell.exe", PS_ARGS, PS_OPTS, function (err, out) {
    if (fontsCache || err) return;
    try {
      const families = parsePowerShell(out);
      if (families.size > 0) setCache(families, "(powershell, async)");
    } catch (e) {}
  });
}

function systemFonts() {
  if (fontsCache) return fontsCache;
  let families = new Set();
  try {
    families = parsePowerShell(cp.execFileSync("powershell.exe", PS_ARGS, PS_OPTS));
  } catch (e) {
    log("powershell font enumeration failed:", e && e.message);
  }
  const usedPowerShell = families.size > 0;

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
          if (m) addName(families, m[1]);
        }
      } catch (e) {
        log("reg font enumeration failed:", root, e && e.message);
      }
    }
  }
  return setCache(families, usedPowerShell ? "(powershell)" : "(reg)");
}

function setCache(families, source) {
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
  log("system fonts discovered:", fontsCache.length, source);
  return fontsCache;
}

function augmentFonts(list) {
  if (!Array.isArray(list)) return list;
  return list.concat(systemFonts());
}

function isSysFont(font) {
  return !!(font && typeof font.id === "string" && font.id.indexOf("sysfont_") === 0);
}

module.exports = { warmFonts, augmentFonts, isSysFont };

    },
    // ---- module: index
    "index": function (module, exports, require) {
"use strict";
/*
 * tweak-boot.js — main-process half of BiliTweak.
 *
 * Loaded by a require() prepended to /index.js and /main/index.js inside the
 * rebuilt app.asar. Responsibilities:
 *
 *   1. inject tweak-inject.js into every webContents at document start
 *   2. expose all installed Windows font families through system/getFontsInfo
 *      and intercept config/setSystemFont for the synthetic "sysfont_*" entries
 *   3. honour settings stored in %LOCALAPPDATA%\BiliTweak\settings.json:
 *      (keys, defaults and validation: see src/main-hook/shared/settings-schema.js)
 *      The renderer reads/writes that object through store/getData /
 *      store/setData with the key "bilitweak.settings".
 */
if (global.__BILI_TWEAK_BOOT__) return;
global.__BILI_TWEAK_BOOT__ = 1;

let electron;
try {
  electron = require("electron");
} catch (e) {
  return;
}

const settings = require("./settings");
settings.init(electron);
if (settings.consumeSafeMode()) return;
require("./version").install(electron);
require("./updater").install(electron);
require("./sb-servers").install(electron);
require("./quit").install(electron);
require("./ipc").install(electron);
require("./inject").install(electron);

module.exports = {};

    },
    // ---- module: inject
    "inject": function (module, exports, require) {
"use strict";

// ---------------------------------------------------------------- page injection

const fs = require("fs");
const path = require("path");
const { log } = require("./log");
const { warmFonts } = require("./fonts");

let webContents;
let source = "";

const attached = new WeakSet();
const injected = new WeakSet();
const observed = new WeakSet();
const evaluated = new WeakSet();

function evalNow(wc) {
  if (!wc || wc.isDestroyed() || evaluated.has(wc)) return;
  evaluated.add(wc);
  try {
    const p = wc.executeJavaScript(source, true);
    if (p && typeof p.catch === "function") p.catch(function () { evaluated.delete(wc); });
  } catch (e) { evaluated.delete(wc); }
}

function ensure(wc, why) {
  if (!wc || wc.isDestroyed()) return;
  if (!observed.has(wc)) {
    observed.add(wc);
    wc.debugger.on("detach", function () {
      attached.delete(wc);
      injected.delete(wc);
      log("debugger detached");
    });
  }
  if (!attached.has(wc)) {
    try {
      wc.debugger.attach("1.3");
      attached.add(wc);
      log("debugger attached:", why, wc.getType(), wc.getURL());
      wc.debugger
        .sendCommand("Page.enable")
        .then(function () {
          return wc.debugger.sendCommand("Page.addScriptToEvaluateOnNewDocument", { source: source });
        })
        .then(function () {
          injected.add(wc);
          log("document-start injection armed:", wc.getURL());
          evalNow(wc);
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
    source = fs.readFileSync(path.join(__dirname, "tweak-inject.js"), "utf8");
  } catch (e) {
    log("payload read failed:", e && e.message);
  }
  if (!source) return;

  try {
    app.on("web-contents-created", function (_event, wc) {
      ensure(wc, "created");
      try {
        wc.on("did-start-loading", function () { evaluated.delete(wc); ensure(wc, "start-loading"); });
        wc.on("dom-ready", function () { evaluated.delete(wc); ensure(wc, "dom-ready"); });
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

  warmFonts();
  log("boot installed, payload bytes:", source.length);
}

module.exports = { install };

    },
    // ---- module: ipc
    "ipc": function (module, exports, require) {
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

    },
    // ---- module: log
    "log": function (module, exports, require) {
"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");

const ROOT = path.join(process.env.LOCALAPPDATA || os.tmpdir(), "BiliTweak");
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

    },
    // ---- module: quit
    "quit": function (module, exports, require) {
"use strict";

// Quit diagnostics: an unexpected app exit otherwise leaves no trace, so record the
// last IPC channels and log every path that can end the main process.

const { log } = require("./log");

const ring = [];

function record(channel) {
  ring.push(channel);
  if (ring.length > 32) ring.shift();
}

function install(electron) {
  const { app } = electron;
  const why = () => log("quit: recent IPC:", ring.join(" ;; "));
  for (const name of ["quit", "exit", "relaunch", "relaunchWithSwitch"]) {
    if (typeof app[name] !== "function") continue;
    const orig = app[name].bind(app);
    app[name] = function () {
      why();
      log("quit: app." + name, "pid=" + process.pid, String(new Error().stack).split("\n").slice(1, 4).join(" | "));
      return orig.apply(null, arguments);
    };
  }
  for (const event of ["before-quit", "will-quit", "window-all-closed", "render-process-gone", "child-process-gone"]) {
    app.on(event, function (_event, detail) {
      why();
      log("quit: event", event, "pid=" + process.pid, JSON.stringify(detail || {}).slice(0, 160));
    });
  }
  process.on("exit", function (code) {
    log("quit: process exit pid=" + process.pid, "code=" + code);
  });
}

module.exports = { record, install };
    },
    // ---- module: sb-servers
    "sb-servers": function (module, exports, require) {
"use strict";

// ---------------------------------------------------------------- SponsorBlock server list

const fs = require("fs");
const path = require("path");
const { ROOT, log } = require("./log");
const { cfg, broadcast } = require("./settings");
const { SB_SERVERS, normalizeSbServer } = require("../shared/settings-schema");

// 主源失败时用备源（国内镜像）；name 供设置面板显示
const SOURCES = [
  { name: "GitHub 主源", url: "https://raw.githubusercontent.com/BilibiliSponsorBlock/server_list/main/data/servers.json" },
  { name: "nkbe.top 镜像", url: "https://nkbe.top/bilisponsorblock/servers.v4.json" },
];
const CACHE_FILE = path.join(ROOT, "sb-servers.json");
const REGIONS = { "CN-GZ": "广州", HK: "香港", TW: "台湾" };
const MAX_SERVER_LIST_BYTES = 256 * 1024;

let list = SB_SERVERS;
let source = "内置列表";

// 上游 schema v4 → [{ label, url }]；无可用项返回 null
function parse(text) {
  let json;
  try { json = JSON.parse(text); } catch (e) { return null; }
  if (!json || !Array.isArray(json.servers)) return null;
  const out = [];
  for (const s of json.servers) {
    const url = s && typeof s.url === "string" ? normalizeSbServer(s.url) : "";
    if (!url || out.some((item) => item.url === url)) continue;
    const region = typeof s.region === "string" ? s.region.trim() : "";
    out.push({ label: (s.role === "primary" ? "主站" : "镜像") + (region ? " " + (REGIONS[region] || region) : ""), url });
    if (out.length >= 50) break;
  }
  return out.length ? out : null;
}

function fetchText(net, url) {
  return new Promise((resolve, reject) => {
    const req = net.request(url);
    const timer = setTimeout(() => { req.abort(); reject(new Error("timeout")); }, 10000);
    req.on("response", (res) => {
      if (res.statusCode !== 200) {
        clearTimeout(timer);
        req.abort();
        return reject(new Error("http " + res.statusCode));
      }
      const chunks = [];
      let size = 0;
      res.on("data", (chunk) => {
        size += chunk.length;
        if (size > MAX_SERVER_LIST_BYTES) {
          clearTimeout(timer);
          req.abort();
          reject(new Error("body too large"));
          return;
        }
        chunks.push(chunk);
      });
      res.on("end", () => { clearTimeout(timer); resolve(Buffer.concat(chunks).toString("utf8")); });
      res.on("error", (e) => { clearTimeout(timer); reject(e); });
    });
    req.on("error", (e) => { clearTimeout(timer); reject(e); });
    req.end();
  });
}

async function refresh(net) {
  let error = "";
  for (const item of SOURCES) {
    try {
      const text = await fetchText(net, item.url);
      const parsed = parse(text);
      if (!parsed) throw new Error("bad payload");
      list = parsed;
      source = item.name;
      try {
        fs.mkdirSync(ROOT, { recursive: true });
        fs.writeFileSync(CACHE_FILE, text);
      } catch (e) {}
      broadcast("bilitweak/sbServersChange", info());
      log("sb servers updated:", list.length, "from", item.url);
      return;
    } catch (e) {
      error = (e && e.message) || String(e);
    }
  }
  log("sb servers fetch failed:", error);
}

function install(electron) {
  try {
    const cached = parse(fs.readFileSync(CACHE_FILE, "utf8"));
    if (cached) {
      list = cached;
      source = "本地缓存";
    }
  } catch (e) {}
  electron.app.once("browser-window-created", () => {
    if (cfg.sponsorBlock) refresh(electron.net);
  });
}

function info() {
  return { servers: list, source };
}

module.exports = { install, info, parse };

    },
    // ---- module: settings
    "settings": function (module, exports, require) {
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

    },
    // ---- module: updater
    "updater": function (module, exports, require) {
"use strict";

// ---------------------------------------------------------------- updater

const Module = require("module");
const { cfg } = require("./settings");
const { log } = require("./log");
const { updaterInstances, applyUpdaterVersion } = require("./version");

// Hot patches are fetched by the client's own UpdateService (not electron-updater) from
// https://dl.hdslb.com/mobile/pack/bili_win/<jobId>/public/... ; the HTTP library is
// unknown (bundle is encrypted), so both Node http(s) and Electron net are covered.
const PATCH_URL = /^https?:\/\/[^/]*hdslb\.com\/mobile\/pack\/bili_win\//i;

function urlOf(input) {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  if (input && typeof input === "object") {
    if (typeof input.url === "string") return input.url;
    const host = input.hostname || input.host || "";
    return (input.protocol || "https:") + "//" + host + (input.path || "/");
  }
  return "";
}

function blockPatchRequests(electron) {
  for (const mod of [require("http"), require("https")]) {
    for (const name of ["request", "get"]) {
      const original = mod[name];
      mod[name] = function (input) {
        const req = original.apply(this, arguments);
        const url = urlOf(input);
        if (cfg.disableUpdate && PATCH_URL.test(url)) {
          log("hot patch request blocked:", url);
          req.destroy(new Error("blocked by BiliTweak"));
        }
        return req;
      };
    }
  }
  const net = electron.net;
  const originalNet = net.request.bind(net);
  net.request = function (input) {
    const url = urlOf(input);
    if (cfg.disableUpdate && PATCH_URL.test(url)) {
      log("hot patch request blocked:", url);
      // An unreachable target makes the request fail with a normal error event.
      return originalNet(typeof input === "string" ? "http://127.0.0.1:9/" : Object.assign({}, input, { url: "http://127.0.0.1:9/" }));
    }
    return originalNet.apply(null, arguments);
  };
}

// Keep the original methods but short-circuit them while disableUpdate is on.
function install(electron) {
  blockPatchRequests(electron);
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
}

module.exports = { install };

    },
    // ---- module: version
    "version": function (module, exports, require) {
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

    },
    // ---- module: settings-schema
    "settings-schema": function (module, exports, require) {
"use strict";

function normalizeCdnHost(value) {
  const host = value.trim().toLowerCase();
  return host.length <= 253 && /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host) ? host : "";
}

// 内置兜底列表：远程列表拉取失败且无缓存时使用；首项为默认线路
const SB_SERVERS = [
  { label: "主站 SG", url: "https://bsb.prts.cc" },
  { label: "主站", url: "https://bsb.mugendaimewtype.com" },
  { label: "镜像 广州", url: "https://120-25-171-215.sslip.io" },
  { label: "镜像 Cloudflare", url: "https://bsb.958008.xyz" },
  { label: "镜像 香港", url: "https://bsb.nekoha149.dpdns.org" },
  { label: "镜像 Vercel", url: "https://bsbvc.nekoha149.dpdns.org" },
  { label: "镜像 台湾", url: "https://bsb.yqu.moe" },
  { label: "镜像 Cloudflare", url: "https://bsb.9612306.xyz" },
  { label: "镜像 EdgeOne", url: "https://eo.bsb.9612306.xyz" },
  { label: "镜像 EdgeOne", url: "https://bsb.nkbe.top" },
];

function normalizeSbServer(value) {
  const url = value.trim().replace(/\/+$/, "");
  return /^https:\/\/[a-z0-9.-]+(:\d{1,5})?$/i.test(url) ? url : "";
}

// 类别中文名沿用上游 BilibiliSponsorBlock 配置
const SB_CATEGORIES = [
  { value: "sponsor", label: "广告" },
  { value: "selfpromo", label: "自我推广" },
  { value: "exclusive_access", label: "品牌合作" },
  { value: "interaction", label: "互动提醒" },
  { value: "intro", label: "片头" },
  { value: "outro", label: "片尾" },
  { value: "preview", label: "预览/回顾" },
  { value: "filler", label: "闲聊" },
  { value: "music_offtopic", label: "非音乐部分" },
  { value: "poi_highlight", label: "精彩时刻" },
];

const CDN_HOSTS = [{ value: "", label: "默认（不替换）" }].concat([
  "upos-sz-mirrorali.bilivideo.com",
  "upos-sz-mirrorcos.bilivideo.com",
  "upos-sz-mirrorhw.bilivideo.com",
  "upos-sz-mirror08c.bilivideo.com",
  "upos-sz-mirroraliov.bilivideo.com",
  "upos-hz-mirrorakam.akamaized.net",
].map((host) => ({ value: host, label: host })));

// A group holding text-like controls gets a save button in its title; save: "inline" moves it
// after the group's last text field instead. Other controls persist on change.
const GROUPS = [
  { id: "basic", title: "基础", save: "inline" },
  { id: "ads", title: "广告过滤" },
  { id: "page", title: "页面精简" },
  { id: "privacy", title: "播放与隐私" },
  { id: "sponsor", title: "空降助手" },
  { id: "block", title: "推荐屏蔽", hint: "每行一条，/正则/flags 形式按正则匹配；数值填 0 不限制" },
  { id: "advanced", title: "高级" },
];

// Panel controls render in this order within each group (toggles always come first).
// ui.kind: toggle | check | text | textarea | lines | intLines | number | group | combo.
// font (systemFont) and server (sbServer, with speed test) are single-use controls in settings-panel.js.
const SETTINGS = [
  { key: "systemFont", type: "object", def: null, public: false, ui: { kind: "font", el: "font", label: "字体选择（支持系统任意字体）：" }, group: "basic" },
  {
    key: "cdnHost", type: "string", def: "", trim: true, normalize: normalizeCdnHost, group: "basic",
    ui: { kind: "combo", el: "cdn-host", label: "视频 CDN 线路（留空使用默认）：", placeholder: "例如 upos-sz-mirrorcos.bilivideo.com", note: "保存后对新打开的视频生效", options: CDN_HOSTS },
  },
  { key: "fakeVersion", type: "string", def: "", trim: true, ui: { kind: "text", el: "fakever", label: "伪装版本号（留空使用真实版本）：", placeholder: "例如 1.21.0" }, group: "basic" },
  { key: "disableUpdate", type: "bool", def: false, ui: { kind: "check", el: "noupdate", label: "禁止检查 / 下载更新" }, group: "basic" },
  { key: "filterFeedAds", type: "bool", def: true, label: "接口层广告过滤", hint: "推荐流硬广、运营位", ui: "toggle", group: "ads" },
  { key: "filterPromotedVideos", type: "bool", def: true, label: "推荐流隐藏推广视频", hint: "带稿件的商业推广", ui: "toggle", group: "ads" },
  { key: "hidePageAds", type: "bool", def: true, label: "页面广告元素隐藏", hint: "CSS 隐藏与清扫", ui: "toggle", group: "ads" },
  { key: "hideGameEntry", type: "bool", def: true, label: "隐藏侧栏「游戏」入口", ui: "toggle", group: "page" },
  { key: "hideLivePgcCards", type: "bool", def: false, label: "推荐流隐藏直播、番剧、课程卡片", ui: "toggle", group: "ads" },
  { key: "hidePlayerOverlays", type: "bool", def: true, label: "播放器隐藏片尾浮层", hint: "推荐、充电、关注", ui: "toggle", group: "privacy" },
  { key: "hideCommentAds", type: "bool", def: true, label: "评论区去除商品推广", ui: "toggle", group: "ads" },
  { key: "cleanShareLinks", type: "bool", def: true, label: "分享链接去除跟踪参数", ui: "toggle", group: "privacy" },
  { key: "showAvId", type: "bool", def: true, label: "播放页显示 AV 号", ui: "toggle", group: "privacy" },
  { key: "blockTelemetry", type: "bool", def: false, label: "拦截埋点上报", hint: "data.bilibili.com 日志", ui: "toggle", group: "privacy" },
  { key: "stealthLive", type: "bool", def: false, label: "隐身进入直播间", hint: "不发送进房通知，弹幕以游客身份连接", ui: "toggle", group: "privacy" },
  { key: "sponsorBlock", type: "bool", def: true, label: "自动跳过片段", hint: "BilibiliSponsorBlock 数据", ui: "toggle", group: "sponsor" },
  { key: "sbServer", type: "string", def: "", trim: true, normalize: normalizeSbServer, ui: { kind: "server", el: "sb-server", label: "数据服务器" }, group: "sponsor" },
  {
    key: "sbCategories", type: "keys",
    def: ["sponsor", "selfpromo", "exclusive_access", "interaction", "intro", "outro", "preview", "filler", "music_offtopic"],
    ui: { kind: "group", attr: "data-bila-sb-category", label: "处理类别" }, group: "sponsor",
    options: SB_CATEGORIES,
  },
  { key: "blockKeywords", type: "strings", def: [], ui: { kind: "lines", el: "block-keywords", label: "标题关键字", placeholder: "关键字或 /pattern/flags" }, group: "block" },
  { key: "blockUpNames", type: "strings", def: [], ui: { kind: "lines", el: "block-upnames", label: "UP 主名", placeholder: "UP 主名或 /pattern/flags" }, group: "block" },
  { key: "blockReasons", type: "strings", def: [], ui: { kind: "lines", el: "block-reasons", label: "推荐理由", placeholder: "如 已关注、1万点赞，或 /pattern/flags" }, group: "block" },
  { key: "blockMids", type: "ids", def: [], ui: { kind: "intLines", el: "block-mids", label: "UP 主 mid", placeholder: "数字 mid" }, group: "block" },
  {
    key: "hideSidebarKeys", type: "keys", def: [], ui: { kind: "group", attr: "data-bila-side", label: "侧栏" }, group: "page",
    options: [
      { value: "selected", label: "精选" },
      { value: "dynamic", label: "动态" },
      { value: "mine", label: "我的" },
      { value: "upload", label: "投稿" },
      { value: "message", label: "消息" },
      { value: "theme", label: "主题" },
    ],
  },
  {
    key: "hideHomeTabs", type: "keys", def: [], ui: { kind: "group", attr: "data-bila-hometab", label: "首页标签" }, group: "page",
    options: [
      { value: "live", label: "直播" },
      { value: "hot", label: "热门" },
      { value: "bangumi", label: "追番" },
      { value: "cinema", label: "影视" },
    ],
  },
  { key: "minDuration", type: "int", def: 0, ui: { kind: "number", el: "min-duration", label: "最短时长（秒）" }, group: "block" },
  { key: "minViews", type: "int", def: 0, ui: { kind: "number", el: "min-views", label: "最低播放量" }, group: "block" },
  { key: "maxAgeDays", type: "int", def: 0, ui: { kind: "number", el: "max-age-days", label: "最长发布天数" }, group: "block" },
  // Custom CSS is limited to 64 KB.
  { key: "customCss", type: "string", def: "", max: 65536, ui: { kind: "textarea", el: "custom-css", rows: 5, placeholder: "/* 自定义样式，保存后立即生效 */" }, group: "advanced" },
  { key: "safeModeOnce", type: "bool", def: false, ui: { kind: "check", el: "safe-mode", label: "下次启动临时禁用全部增强（仅一次）" }, group: "advanced" },
];

function defaults() {
  const out = {};
  for (const entry of SETTINGS) out[entry.key] = Array.isArray(entry.def) ? entry.def.slice() : entry.def;
  return out;
}

function normalize(entry, value) {
  switch (entry.type) {
    case "bool":
      return typeof value === "boolean" ? value : undefined;
    case "string": {
      if (typeof value !== "string") return undefined;
      let out = entry.trim ? value.trim() : value;
      if (entry.max) out = out.slice(0, entry.max);
      return entry.normalize ? entry.normalize(out) : out;
    }
    case "int":
      return typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.floor(value)) : undefined;
    case "strings":
      // At most 500 rules, each truncated to 100 characters.
      return Array.isArray(value) ? value
        .filter((item) => typeof item === "string")
        .map((item) => item.slice(0, 100))
        .filter((item) => item.length > 0)
        .slice(0, 500) : undefined;
    case "ids":
      // At most 2000 positive integer UP主 IDs.
      return Array.isArray(value) ? value.filter((item) => Number.isInteger(item) && item > 0).slice(0, 2000) : undefined;
    case "keys": {
      if (!Array.isArray(value)) return undefined;
      const out = [];
      for (const item of value) {
        if (typeof item === "string" && entry.options.some((option) => option.value === item) && out.indexOf(item) === -1) out.push(item);
      }
      return out;
    }
    case "object":
      return value !== null && typeof value === "object" ? value : undefined;
    default:
      return undefined;
  }
}

module.exports = { SETTINGS, GROUPS, SB_SERVERS, SB_CATEGORIES, defaults, normalize, normalizeSbServer };

    },
  };
  const __cache = {};
  function __require(id) {
    const m = /^\.\.?\/(?:shared\/)?([\w-]+?)(?:\.js)?$/.exec(id);
    if (!m) return (require)(id);
    const name = m[1];
    if (__cache[name]) return __cache[name].exports;
    if (!__defs[name]) throw new Error("bundle: unknown module " + id);
    const module = (__cache[name] = { exports: {} });
    __defs[name].call(module.exports, module, module.exports, __require);
    return module.exports;
  }
  __require("./index");
})();
