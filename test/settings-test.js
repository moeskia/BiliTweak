"use strict";

// Focused, isolated tests for the transactional settings persistence (#4) and the
// SponsorBlock server-list broadcast (#9). Modules are loaded in a VM with a mocked
// `fs` so partial/write/fsync/rename failures can be injected deterministically.

const test = require("node:test");
const assert = require("node:assert");
const fsReal = require("node:fs");
const pathReal = require("node:path");
const vm = require("node:vm");

const REPO = pathReal.resolve(__dirname, "..");
const SETTINGS_SRC = fsReal.readFileSync(pathReal.join(REPO, "src/main-hook/boot/settings.js"), "utf8");
const IPC_SRC = fsReal.readFileSync(pathReal.join(REPO, "src/main-hook/boot/ipc.js"), "utf8");
const SB_SRC = fsReal.readFileSync(pathReal.join(REPO, "src/main-hook/boot/sb-servers.js"), "utf8");
const schema = require(pathReal.join(REPO, "src/main-hook/shared/settings-schema.js"));

function loadModule(source, requireMap) {
  const module = { exports: {} };
  const sandbox = { Buffer: Buffer, process: process, setTimeout: setTimeout, clearTimeout: clearTimeout, console: console };
  const fn = vm.runInNewContext("(function (module, exports, require) {\n" + source + "\n})", sandbox);
  fn(module, module.exports, function (id) {
    if (Object.prototype.hasOwnProperty.call(requireMap, id)) return requireMap[id];
    throw new Error("unexpected require: " + id);
  });
  return module.exports;
}

// Virtual filesystem: records temp-file writes on open fds, materialises on close,
// and injects a failure at a chosen syscall to exercise the atomic-write rollback.
function makeFs() {
  const api = {
    files: new Map(),
    fail: null,
    renameCalls: 0,
    _fds: new Map(),
    _nextFd: 1,
    mkdirSync: function () { if (api.fail === "mkdir") throw new Error("mkdir fail"); },
    readFileSync: function (p) {
      if (!api.files.has(p)) { const e = new Error("ENOENT: " + p); e.code = "ENOENT"; throw e; }
      return api.files.get(p);
    },
    writeFileSync: function (p, data) { api.files.set(p, Buffer.from(data)); },
    openSync: function (p) {
      if (api.fail === "open") throw new Error("open fail");
      const fd = api._nextFd++;
      api._fds.set(fd, { path: p, chunks: [] });
      return fd;
    },
    writeSync: function (fd, buf, offset, length) {
      const meta = api._fds.get(fd);
      if (!meta) throw new Error("bad fd");
      if (api.fail === "write") throw new Error("write fail");
      if (api.fail === "write0") return 0; // partial: no progress
      if (api.fail === "writeShortOnce") {
        api.fail = null;
        const half = Math.max(1, Math.floor(length / 2));
        meta.chunks.push(Buffer.from(buf.subarray(offset, offset + half)));
        return half;
      }
      meta.chunks.push(Buffer.from(buf.subarray(offset, offset + length)));
      return length;
    },
    fsyncSync: function () { if (api.fail === "fsync") throw new Error("fsync fail"); },
    closeSync: function (fd) {
      const meta = api._fds.get(fd);
      if (meta) { api.files.set(meta.path, Buffer.concat(meta.chunks)); api._fds.delete(fd); }
    },
    renameSync: function (a, b) {
      api.renameCalls++;
      if (api.fail === "EPERM" || api.fail === "EPERMOnce" && api.renameCalls === 1) {
        const e = new Error("rename EPERM"); e.code = "EPERM"; throw e;
      }
      if (api.fail === "rename") throw new Error("rename fail");
      if (!api.files.has(a)) throw new Error("rename ENOENT");
      api.files.set(b, api.files.get(a));
      api.files.delete(a);
    },
    unlinkSync: function (p) { api.files.delete(p); },
  };
  return api;
}

const ROOT = "/data";
const CFG_FILE = "/data/settings.json";
const CFG_TMP = CFG_FILE + "." + process.pid + ".tmp";

function makeSettings(opts) {
  opts = opts || {};
  const fs = makeFs();
  if (opts.file != null) fs.files.set(CFG_FILE, Buffer.from(opts.file, "utf8"));
  fs.fail = opts.fail || null;
  const logs = [];
  const broadcasts = [];
  const wc = { isDestroyed: function () { return false; }, send: function (ch, p) { broadcasts.push([ch, p]); } };
  const electron = {
    app: { once: function () {}, on: function () {} },
    webContents: { getAllWebContents: function () { return [wc]; } },
  };
  const mod = loadModule(SETTINGS_SRC, {
    "fs": fs,
    "./log": { ROOT: ROOT, CFG_FILE: CFG_FILE, log: function () { logs.push(Array.prototype.join.call(arguments, " ")); } },
    "../shared/settings-schema": schema,
  });
  mod.init(electron);
  return { mod: mod, fs: fs, broadcasts: broadcasts };
}

for (const fail of ["write", "write0", "fsync", "rename"]) {
  const label = fail === "write0" ? "partial write" : fail + " failure";
  test("settings: " + label + " keeps original cfg and file, no broadcast", function () {
    const original = '{"disableUpdate":false,"minViews":7,"customCss":"keep"}';
    const ctx = makeSettings({ file: original, fail: fail });
    const before = JSON.stringify(ctx.mod.cfg);
    const ok = ctx.mod.applySettingsPayload({ disableUpdate: true, minViews: 99, customCss: "changed" });
    assert.strictEqual(ok, false, "applySettingsPayload reports failure");
    assert.strictEqual(JSON.stringify(ctx.mod.cfg), before, "in-memory cfg rolled back");
    assert.strictEqual(ctx.fs.files.get(CFG_FILE).toString("utf8"), original, "original file preserved");
    assert.strictEqual(ctx.broadcasts.length, 0, "no settingsChange broadcast on failure");
    assert.strictEqual(ctx.fs.files.has(CFG_TMP), false, "temp file cleaned up");
  });
}

test("settings: transient EPERM retries rename and saves", function () {
  const ctx = makeSettings({ file: '{"minViews":1}', fail: "EPERMOnce" });
  assert.strictEqual(ctx.mod.applySettingsPayload({ minViews: 42 }), true);
  assert.strictEqual(ctx.fs.renameCalls, 2);
  assert.strictEqual(JSON.parse(ctx.fs.files.get(CFG_FILE)).minViews, 42);
  assert.strictEqual(ctx.mod.cfg.minViews, 42);
  assert.strictEqual(ctx.broadcasts.length, 1);
  assert.strictEqual(ctx.fs.files.has(CFG_TMP), false);
  assert.strictEqual(ctx.fs._fds.size, 0);
});

test("settings: persistent EPERM stops retrying and cleans the temp file", function () {
  const original = '{"minViews":1}';
  const ctx = makeSettings({ file: original, fail: "EPERM" });
  assert.strictEqual(ctx.mod.applySettingsPayload({ minViews: 42 }), false);
  assert.strictEqual(ctx.fs.renameCalls, 5);
  assert.strictEqual(ctx.fs.files.get(CFG_FILE).toString(), original);
  assert.strictEqual(ctx.mod.cfg.minViews, 1);
  assert.strictEqual(ctx.broadcasts.length, 0);
  assert.strictEqual(ctx.fs.files.has(CFG_TMP), false);
  assert.strictEqual(ctx.fs._fds.size, 0);
});

test("settings: short write loops to full content and persists", function () {
  const ctx = makeSettings({ file: '{"minViews":1}', fail: "writeShortOnce" });
  const ok = ctx.mod.applySettingsPayload({ disableUpdate: true });
  assert.strictEqual(ok, true);
  const saved = JSON.parse(ctx.fs.files.get(CFG_FILE).toString("utf8"));
  assert.strictEqual(saved.disableUpdate, true);
});

test("settings: success persists atomically and broadcasts once", function () {
  const ctx = makeSettings({ file: '{"minViews":1}' });
  const ok = ctx.mod.applySettingsPayload({ disableUpdate: true, minViews: 42, blockMids: [1, 2, 3] });
  assert.strictEqual(ok, true);
  assert.strictEqual(ctx.mod.cfg.disableUpdate, true);
  assert.strictEqual(ctx.mod.cfg.minViews, 42);
  const saved = JSON.parse(ctx.fs.files.get(CFG_FILE).toString("utf8"));
  assert.strictEqual(saved.disableUpdate, true);
  assert.strictEqual(saved.minViews, 42);
  assert.deepStrictEqual(Array.from(saved.blockMids), [1, 2, 3]);
  assert.strictEqual(ctx.fs.files.has(CFG_TMP), false, "temp removed after rename");
  assert.strictEqual(ctx.broadcasts.length, 1);
  assert.strictEqual(ctx.broadcasts[0][0], "bilitweak/settingsChange");
});

function makeIpc(opts) {
  opts = opts || {};
  const cfg = { systemFont: opts.systemFont === undefined ? null : opts.systemFont, disableUpdate: false };
  const saveResult = opts.saveResult !== false;
  const broadcasts = [];
  const cookies = opts.cookies || [{ domain: ".bilibili.com", value: "BUV" }];
  const settingsMod = {
    cfg: cfg,
    saveCfg: function () { return saveResult; },
    publicCfg: function () { return {}; },
    broadcast: function (ch, p) { broadcasts.push([ch, p]); },
    applySettingsPayload: function () { return saveResult; },
  };
  const fontsMod = {
    augmentFonts: function (x) { return x; },
    isSysFont: function (f) { return !!(f && typeof f.id === "string" && f.id.indexOf("sysfont_") === 0); },
  };
  const handlers = { handle: new Map(), on: new Map() };
  const ipcMain = {
    handle: function (ch, fn) { handlers.handle.set(ch, fn); },
    handleOnce: function (ch, fn) { handlers.handle.set(ch, fn); },
    on: function (ch, fn) { handlers.on.set(ch, fn); },
  };
  const electron = {
    ipcMain: ipcMain,
    session: { defaultSession: { cookies: { get: function () { return Promise.resolve(cookies); } } } },
  };
  const mod = loadModule(IPC_SRC, {
    "./settings": settingsMod,
    "./log": { log: function () {} },
    "./fonts": fontsMod,
    "./sb-servers": { info: function () { return { servers: [], source: "x" }; } },
    "./quit": { record: function () {}, install: function () {} },
    "./comment-image": { showCommentImageMenu: opts.showCommentImageMenu || function () { return true; } },
    "https": opts.https || { get: function () { throw new Error("https not stubbed"); } },
  });
  mod.install(electron);
  return { cfg: cfg, broadcasts: broadcasts, handlers: handlers, electron: electron };
}

test("ipc: store/setData rejects and does not broadcast on persist failure", async function () {
  const ctx = makeIpc({ saveResult: false });
  ctx.electron.ipcMain.handle("store/setData", function () { return true; });
  const wrapped = ctx.handlers.handle.get("store/setData");
  await assert.rejects(wrapped({}, "bilitweak.settings", { disableUpdate: true }), /persistence/);
  assert.strictEqual(ctx.broadcasts.length, 0);
});

test("ipc: store/setData resolves true on success", async function () {
  const ctx = makeIpc({ saveResult: true });
  ctx.electron.ipcMain.handle("store/setData", function () { return true; });
  const wrapped = ctx.handlers.handle.get("store/setData");
  assert.strictEqual(await wrapped({}, "bilitweak.settings", { disableUpdate: true }), true);
});

test("ipc: comment image menu has a registered dedicated async handler", async function () {
  let called = null;
  const ctx = makeIpc({ showCommentImageMenu: function (electron, event, url) {
    called = [electron, event, url];
    return Promise.resolve(true);
  } });
  const wrapped = ctx.handlers.handle.get("bilitweak/showCommentImageMenu");
  const event = { sender: {} };
  assert.equal(typeof wrapped, "function");
  assert.equal(await wrapped(event, "https://i0.hdslb.com/bfs/reply/a.jpg"), true);
  assert.equal(called[0], ctx.electron);
  assert.equal(called[1], event);
  assert.equal(called[2], "https://i0.hdslb.com/bfs/reply/a.jpg");
});

test("ipc: setSystemFont sysfont write failure rolls back and does not broadcast", async function () {
  const old = { id: "sysfont_old", name: "Old", dataFont: "sysfont_old" };
  const ctx = makeIpc({ systemFont: old, saveResult: false });
  ctx.electron.ipcMain.handle("config/setSystemFont", function () { return { native: true }; });
  const wrapped = ctx.handlers.handle.get("config/setSystemFont");
  await assert.rejects(wrapped({}, { id: "sysfont_new", name: "New", dataFont: "sysfont_new" }), /persistence/);
  assert.strictEqual(ctx.cfg.systemFont, old, "systemFont rolled back");
  assert.strictEqual(ctx.broadcasts.length, 0);
});

test("ipc: clearing systemFont write failure rolls back", async function () {
  const old = { id: "sysfont_old", name: "Old", dataFont: "sysfont_old" };
  const ctx = makeIpc({ systemFont: old, saveResult: false });
  ctx.electron.ipcMain.handle("config/setSystemFont", function () { return { native: true }; });
  const wrapped = ctx.handlers.handle.get("config/setSystemFont");
  await assert.rejects(wrapped({}, { id: "native_arial", name: "Arial" }), /persistence/);
  assert.strictEqual(ctx.cfg.systemFont, old, "systemFont rollback on clear");
  assert.strictEqual(ctx.broadcasts.length, 0);
});

test("ipc: setSystemFont sysfont success applies and broadcasts", async function () {
  const ctx = makeIpc({ systemFont: null, saveResult: true });
  ctx.electron.ipcMain.handle("config/setSystemFont", function () { return { native: true }; });
  const wrapped = ctx.handlers.handle.get("config/setSystemFont");
  const font = { id: "sysfont_new", name: "New", dataFont: "sysfont_new" };
  assert.strictEqual(await wrapped({}, font), true);
  assert.strictEqual(ctx.cfg.systemFont, font);
  assert.deepStrictEqual(Array.from(ctx.broadcasts.map(function (b) { return b[0]; })), ["config/systemFontChange"]);
});

function fakeNet(body) {
  return {
    request: function () {
      const handlers = {};
      const req = {
        on: function (ev, cb) { handlers[ev] = cb; return req; },
        end: function () {
          const res = {
            statusCode: 200,
            on: function (ev, cb) {
              if (ev === "data") cb(Buffer.from(body, "utf8"));
              else if (ev === "end") cb();
            },
          };
          if (handlers.response) handlers.response(res);
        },
        abort: function () {},
      };
      return req;
    },
  };
}

function fakeNetError() {
  return {
    request: function () {
      const handlers = {};
      const req = {
        on: function (ev, cb) { handlers[ev] = cb; return req; },
        end: function () { if (handlers.error) handlers.error(new Error("net fail")); },
        abort: function () {},
      };
      return req;
    },
  };
}

function makeSb(opts) {
  opts = opts || {};
  const fs = makeFs();
  const broadcasts = [];
  const mod = loadModule(SB_SRC, {
    "fs": fs,
    "path": { join: function () { return Array.prototype.slice.call(arguments).join("/"); } },
    "./log": { ROOT: ROOT, log: function () {} },
    "./settings": { cfg: { sponsorBlock: opts.sponsorBlock !== false }, broadcast: function (ch, p) { broadcasts.push([ch, p]); } },
    "../shared/settings-schema": schema,
  });
  return { mod: mod, broadcasts: broadcasts };
}

test("sb-servers: successful refresh broadcasts bilitweak/sbServersChange", async function () {
  const body = JSON.stringify({ servers: [
    { url: "https://a.example.com", role: "primary", region: "CN-GZ" },
    { url: "https://b.example.com", role: "mirror" },
  ] });
  const ctx = makeSb({});
  let onceCb = null;
  ctx.mod.install({ app: { once: function (ev, cb) { if (ev === "browser-window-created") onceCb = cb; } }, net: fakeNet(body) });
  assert.strictEqual(typeof onceCb, "function");
  onceCb();
  await new Promise(function (r) { setImmediate(r); });
  const ev = ctx.broadcasts.filter(function (b) { return b[0] === "bilitweak/sbServersChange"; });
  assert.strictEqual(ev.length, 1, "list-change broadcast fired once");
  assert.strictEqual(ev[0][1].source, "GitHub 主源");
  assert.strictEqual(ev[0][1].servers.length, 2);
  assert.strictEqual(ev[0][1].servers[0].label, "主站 广州");
});

test("sb-servers: failed refresh does not broadcast list change", async function () {
  const ctx = makeSb({});
  let onceCb = null;
  ctx.mod.install({ app: { once: function (ev, cb) { if (ev === "browser-window-created") onceCb = cb; } }, net: fakeNetError() });
  onceCb();
  await new Promise(function (r) { setImmediate(r); });
  assert.strictEqual(ctx.broadcasts.length, 0);
});

// ---- sync (sendSync) persistence failures must reply false, not hang ---------------------

test("ipc sync: store/setData persist failure replies false and skips original", function () {
  const ctx = makeIpc({ saveResult: false });
  let nativeCalled = false;
  ctx.electron.ipcMain.on("store/setData", function (event) { nativeCalled = true; event.returnValue = "native"; });
  const wrapped = ctx.handlers.on.get("store/setData");
  const ev = {};
  wrapped(ev, "bilitweak.settings", { disableUpdate: true });
  assert.strictEqual(ev.returnValue, false, "definite false reply, no hang");
  assert.strictEqual(nativeCalled, false, "original listener not called");
});

test("ipc sync: store/setData success replies true and skips original", function () {
  const ctx = makeIpc({ saveResult: true });
  let nativeCalled = false;
  ctx.electron.ipcMain.on("store/setData", function (event) { nativeCalled = true; event.returnValue = "native"; });
  const wrapped = ctx.handlers.on.get("store/setData");
  const ev = {};
  wrapped(ev, "bilitweak.settings", { disableUpdate: true });
  assert.strictEqual(ev.returnValue, true);
  assert.strictEqual(nativeCalled, false);
});

test("ipc sync: setSystemFont persist failure replies false, rolls back, skips original", function () {
  const old = { id: "sysfont_old", name: "Old", dataFont: "sysfont_old" };
  const ctx = makeIpc({ systemFont: old, saveResult: false });
  let nativeCalled = false;
  ctx.electron.ipcMain.on("config/setSystemFont", function (event) { nativeCalled = true; event.returnValue = "native"; });
  const wrapped = ctx.handlers.on.get("config/setSystemFont");
  const ev = {};
  wrapped(ev, { id: "sysfont_new", name: "New", dataFont: "sysfont_new" });
  assert.strictEqual(ev.returnValue, false);
  assert.strictEqual(ctx.cfg.systemFont, old, "systemFont rolled back");
  assert.strictEqual(nativeCalled, false);
});

// ---- anonymous-danmu (ipc) response guards ----------------------------------------------

const ANON_URL = "https://api.live.bilibili.com/xlive/web-room/v1/index/getDanmuInfo?room_id=1";

function fakeHttps(opts) {
  const state = { destroyed: false };
  return {
    state: state,
    get: function (url, options, cb) {
      const req = {
        _err: null,
        setTimeout: function () { return req; },
        on: function (ev, f) { if (ev === "error") req._err = f; return req; },
        destroy: function () { state.destroyed = true; },
      };
      const res = { _h: {}, statusCode: 200, on: function (ev, f) { res._h[ev] = f; return res; } };
      setImmediate(function () {
        if (opts.mode === "reqError") { if (req._err) req._err(new Error("req error")); return; }
        cb(res);
        setImmediate(function () {
          if (opts.mode === "reset") { if (res._h.error) res._h.error(new Error("reset")); return; }
          if (opts.mode === "oversize") { if (res._h.data) res._h.data(Buffer.alloc(5 * 1024 * 1024, 0x61)); return; }
          if (res._h.data && opts.body != null) res._h.data(Buffer.from(opts.body, "utf8"));
          if (res._h.end) res._h.end();
        });
      });
      return req;
    },
  };
}

function anonCall(https) {
  const ctx = makeIpc({ https: https });
  ctx.electron.ipcMain.handle("store/getData", function () { return null; });
  const wrapped = ctx.handlers.handle.get("store/getData");
  return wrapped({}, "bilitweak.anonDanmu:" + ANON_URL);
}

test("ipc: anonDanmu returns parsed JSON for small body", async function () {
  const r = await anonCall(fakeHttps({ mode: "ok", body: '{"code":0,"data":{"token":"t"}}' }));
  assert.strictEqual(r.code, 0);
  assert.strictEqual(r.data.token, "t");
});

test("ipc: anonDanmu resolves null on response-stream reset (no hang)", async function () {
  assert.strictEqual(await anonCall(fakeHttps({ mode: "reset" })), null);
});

test("ipc: anonDanmu destroys request and resolves null when body exceeds cap", async function () {
  const https = fakeHttps({ mode: "oversize" });
  assert.strictEqual(await anonCall(https), null);
  assert.strictEqual(https.state.destroyed, true, "request destroyed on oversize");
});

// ---- server-list body guards ------------------------------------------------------------

function fakeNetReset() {
  return {
    request: function () {
      const handlers = {};
      const req = {
        on: function (ev, cb) { handlers[ev] = cb; return req; },
        end: function () {
          const res = { statusCode: 200, on: function (ev, cb) { if (ev === "error") setImmediate(function () { cb(new Error("reset")); }); } };
          if (handlers.response) handlers.response(res);
        },
        abort: function () {},
      };
      return req;
    },
  };
}

test("sb-servers: oversized body aborts and does not broadcast", async function () {
  const big = "a".repeat(5 * 1024 * 1024);
  const ctx = makeSb({});
  let onceCb = null;
  ctx.mod.install({ app: { once: function (ev, cb) { if (ev === "browser-window-created") onceCb = cb; } }, net: fakeNet(big) });
  onceCb();
  await new Promise(function (r) { setImmediate(r); });
  assert.strictEqual(ctx.broadcasts.length, 0);
});

test("sb-servers: response-stream reset does not broadcast", async function () {
  const ctx = makeSb({});
  let onceCb = null;
  ctx.mod.install({ app: { once: function (ev, cb) { if (ev === "browser-window-created") onceCb = cb; } }, net: fakeNetReset() });
  onceCb();
  await new Promise(function (r) { setImmediate(r); });
  assert.strictEqual(ctx.broadcasts.length, 0);
});
