"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { webcrypto } = require("node:crypto");

const root = path.resolve(__dirname, "../src/main-hook");

function modules(globals = {}, overrides = {}, exposed = {}) {
  const cache = new Map();
  const context = vm.createContext({
    console, URL, URLSearchParams, TextEncoder, TextDecoder, Uint8Array,
    AbortController, crypto: webcrypto, ...globals,
  });
  function load(name) {
    const filename = path.resolve(root, name.endsWith(".js") ? name : name + ".js");
    if (Object.hasOwn(overrides, filename)) return overrides[filename];
    if (cache.has(filename)) return cache.get(filename).exports;
    const current = { exports: {} };
    cache.set(filename, current);
    let source = fs.readFileSync(filename, "utf8");
    if (exposed[name]) source += "\nmodule.exports.testing = { " + exposed[name].join(",") + " };";
    const wrapped = vm.runInContext("(function(require,module,exports){" + source + "\n})", context, { filename });
    wrapped((id) => load(path.relative(root, path.resolve(path.dirname(filename), id))), current, current.exports);
    return current.exports;
  }
  return { load, context };
}

test("text and object filtering agree on every supported ad discriminator", () => {
  const { load } = modules();
  load("inject/config").state.cfgLoaded = true;
  const api = load("inject/api");
  const url = "https://api.bilibili.com/x/web-interface/index/top/feed/rcmd";
  const variants = [
    { is_ad: 1 }, { is_ad: true }, { goto: "ad" }, { goto: "banner" },
    { card_goto: "ad" }, { card_goto: "ad_web" }, { card_type: "banner" }, { card_type: "video_ad" },
    { business_mark: { text: "广告" } }, { business_mark: { img_url: "marker" } },
    { business_info: { creative_id: 1 } },
    { business_info: { is_ad: true, archive: { aid: 1 } } },
  ];
  for (const variant of variants) {
    const body = { data: { item: [{ title: "commercial", ...variant }, { title: "normal" }] } };
    const object = structuredClone(body);
    api.rewriteObject(object, url);
    const text = JSON.parse(api.rewrite(JSON.stringify(body), url));
    assert.deepEqual(text, object);
    assert.deepEqual(text.data.item, [{ title: "normal" }]);
  }
});

test("marker-free responses are returned verbatim without parsing", () => {
  let parses = 0;
  const { load } = modules({ JSON: {
    parse(text) { parses++; return JSON.parse(text); }, stringify: JSON.stringify,
  } });
  load("inject/config").state.cfgLoaded = true;
  const api = load("inject/api");
  const text = '{ "data": { "item": [{ "title": "normal" }] } }';
  for (const url of ["/x/web-interface/index/top/feed/rcmd", "/x/v2/reply/main?oid=1"]) {
    assert.equal(api.rewrite(text, url), text);
  }
  assert.equal(parses, 0);
});

test("prefilters do not gate feed rules, live cards, CDN rewrites or escaped keys", () => {
  const { load } = modules();
  const { cfg, state } = load("inject/config");
  state.cfgLoaded = true;
  const api = load("inject/api");
  const feed = "/x/web-interface/index/top/feed/rcmd";
  cfg.blockKeywords = ["spam"];
  state.matchers.title = ["spam"];
  assert.equal(JSON.parse(api.rewrite('{"data":{"item":[{"title":"spam"}]}}', feed)).data.item.length, 0);
  cfg.blockKeywords = [];
  cfg.hideLivePgcCards = true;
  assert.equal(JSON.parse(api.rewrite('{"data":{"item":[{"room_info":{}}]}}', feed)).data.item.length, 0);
  cfg.hideLivePgcCards = false;
  cfg.cdnHost = "cdn.example.com";
  const playurl = { data: { durl: [{ url: "https://foo.bilivideo.com/upgcxcode/video.m4s" }] } };
  assert.match(JSON.parse(api.rewrite(JSON.stringify(playurl), "/x/player/playurl?aid=1")).data.durl[0].url, /cdn\.example\.com/);
  const escaped = JSON.stringify({ data: { item: [{ is_ad: 1 }] } }).replace("is_ad", "is_\\u0061d");
  assert.equal(JSON.parse(api.rewrite(escaped, feed)).data.item.length, 0);
});

test("comment text filtering removes all supported shopping URLs", () => {
  const { load } = modules();
  load("inject/config").state.cfgLoaded = true;
  const api = load("inject/api");
  for (const host of ["mall.bilibili.com", "gaoneng.test", "cm.bilibili.com", "taobao.com", "tb.cn", "jd.com", "pinduoduo.test"]) {
    const body = { data: { replies: [{ content: { jump_url: { buy: { pc_url: "https://" + host + "/item" } } } }] } };
    const result = JSON.parse(api.rewrite(JSON.stringify(body), "https://api.bilibili.com/x/v2/reply/main?oid=1"));
    assert.deepEqual(result.data.replies[0].content.jump_url, {});
  }
});

test("global and sticky regex rules match independently across cards and responses", () => {
  const { load } = modules();
  const { cfg, state } = load("inject/config");
  const { scrubFeed } = load("inject/feed");
  cfg.blockKeywords = ["/spam/g"];
  for (const flags of ["g", "y", "gy"]) {
    state.matchers.title = [new RegExp("spam", flags)];
    for (let round = 0; round < 2; round++) {
      const payload = { data: { item: [{ title: "spam" }, { title: "spam" }, { title: "allowed" }, { title: "spam" }] } };
      scrubFeed(payload, true);
      assert.deepEqual(payload.data.item, [{ title: "allowed" }]);
    }
  }
});

test("font broadcasts refresh windows without a settings panel and allow restoring native fonts", () => {
  const listeners = new Map();
  let dataFont = "sysfont_41";
  let currentFont = "";
  const window = {
    biliBridgePc: {
      addListener(channel, listener) { listeners.set(channel, listener); },
      callNativeSync(channel) { return channel === "config/getSystemFont" ? { dataFont } : {}; },
    },
  };
  const document = { documentElement: {
    getAttribute() { return currentFont; },
    setAttribute(name, value) { currentFont = value; },
  } };
  const { load } = modules({ window, document });
  const config = load("inject/config");
  const page = load("inject/page");
  config.onChange(() => page.applyConfiguredFont());
  assert.equal(config.listenCfg(), true);
  page.applyConfiguredFont();
  assert.equal(currentFont, "sysfont_41");
  dataFont = "sysfont_42";
  listeners.get("config/systemFontChange")();
  assert.equal(currentFont, "sysfont_42");
  dataFont = "native";
  listeners.get("config/systemFontChange")();
  assert.equal(currentFont, "native");
});

function panel() {
  const inputs = new Map();
  const section = {
    __bilaRender: {}, __bilaDirty: new Set(),
    querySelector(selector) { return inputs.get(selector) || null; },
    querySelectorAll() { return []; },
  };
  const storage = { fakeVersion: "", cdnHost: "" };
  let complete, reject;
  const bridge = { callNative: () => new Promise((resolve, fail) => { complete = resolve; reject = fail; }) };
  const font = { key: "systemFont", ui: { kind: "font", el: "font" } };
  const entries = [font, ...["fakeVersion", "cdnHost"].map((key) => ({ key, ui: { kind: key === "cdnHost" ? "combo" : "text", el: key } }))];
  for (const entry of entries.slice(1)) inputs.set('[data-bila="' + entry.ui.el + '"]', { value: "" });
  const overrides = {
    [path.join(root, "shared/settings-schema.js")]: { SETTINGS: entries, GROUPS: [] },
    [path.join(root, "inject/config.js")]: { cfg: storage, state: {}, bridge: () => bridge, readCfg() {} },
    [path.join(root, "inject/styles.js")]: { applyStyles() {} },
    [path.join(root, "inject/page.js")]: {},
    [path.join(root, "inject/sponsorblock.js")]: {},
  };
  const { load } = modules({ document: { activeElement: null } }, overrides, { "inject/settings-panel": ["persist"] });
  const controls = load("inject/settings-panel");
  return { section, inputs, storage, controls, complete(value) { complete(value); }, reject() { reject(new Error("IPC failed")); } };
}

test("settings broadcasts preserve dirty controls after focus moves", () => {
  const fixture = panel();
  for (const key of ["fakeVersion", "cdnHost"]) {
    fixture.section.__bilaDirty.add(key);
    fixture.inputs.get('[data-bila="' + key + '"]').value = "draft";
  }
  fixture.controls.syncEnhanceSection(fixture.section);
  assert.equal(fixture.inputs.get('[data-bila="fakeVersion"]').value, "draft");
  assert.equal(fixture.inputs.get('[data-bila="cdnHost"]').value, "draft");
});

test("successful saves clear only the submitted unchanged drafts", async () => {
  const fixture = panel();
  const input = fixture.inputs.get('[data-bila="fakeVersion"]');
  input.value = "draft";
  fixture.section.__bilaDirty.add("cdnHost");
  const saving = fixture.controls.testing.persist(fixture.section, "basic", { fakeVersion: "draft" });
  fixture.controls.syncEnhanceSection(fixture.section);
  assert.equal(input.value, "draft");
  fixture.storage.fakeVersion = "draft";
  fixture.complete(true);
  assert.equal(await saving, true);
  assert.equal(fixture.section.__bilaDirty.has("fakeVersion"), false);
  assert.equal(fixture.section.__bilaDirty.has("cdnHost"), true);
});

test("failed saves and edits made during a save retain the draft", async () => {
  for (const success of [false, true]) {
    const fixture = panel();
    const input = fixture.inputs.get('[data-bila="fakeVersion"]');
    input.value = "submitted";
    fixture.section.__bilaDirty.add("fakeVersion");
    const saving = fixture.controls.testing.persist(fixture.section, "basic", { fakeVersion: "submitted" });
    if (success) input.value = "newer draft";
    fixture.complete(success);
    assert.equal(await saving, success);
    assert.equal(fixture.section.__bilaDirty.has("fakeVersion"), true);
    fixture.controls.syncEnhanceSection(fixture.section);
    assert.equal(input.value, success ? "newer draft" : "submitted");
  }
});

test("failed saves release only submit-added dirty keys so later broadcasts update combos", async () => {
  for (const rejects of [false, true]) {
    const fixture = panel();
    fixture.section.__bilaDirty.add("fakeVersion");
    fixture.inputs.get('[data-bila="fakeVersion"]').value = "draft";
    const combo = fixture.inputs.get('[data-bila="cdnHost"]');
    combo.value = "preset";
    const saving = fixture.controls.testing.persist(fixture.section, "basic", { fakeVersion: "draft", cdnHost: "preset" });
    if (rejects) fixture.reject();
    else fixture.complete(false);
    assert.equal(await saving, false);
    assert.equal(fixture.section.__bilaDirty.has("fakeVersion"), true);
    assert.equal(fixture.section.__bilaDirty.has("cdnHost"), false);
    combo.value = fixture.storage.cdnHost; // bindCombo restores cfg after a failed pick.
    fixture.storage.cdnHost = "broadcast";
    fixture.controls.syncEnhanceSection(fixture.section);
    assert.equal(combo.value, "broadcast");
    assert.equal(fixture.inputs.get('[data-bila="fakeVersion"]').value, "draft");
  }
});

function sponsor() {
  let now = 0;
  let calls = 0;
  let serverInfo = { servers: [{ url: "https://first.test", label: "first" }], source: "本地缓存" };
  let request = async () => { throw new Error("network error"); };
  const video = { currentTime: 2.25, duration: 100, muted: false, addEventListener() {}, removeEventListener() {} };
  const window = { crypto: webcrypto, biliBridgePc: { callNativeSync: () => serverInfo } };
  const document = {
    querySelector(selector) { return selector === "video" ? video : null; },
    querySelectorAll() { return []; },
    createElement() { throw new Error("no player UI in isolated test"); },
  };
  const globals = {
    window, document, location: { pathname: "/player.html", search: "?bvid=BV17x411w7KC&cid=123" },
    Date: { now: () => now },
    fetch(...args) { calls++; return request(...args); },
    setTimeout: () => 1, clearTimeout() {}, setInterval() {},
  };
  const { load } = modules(globals, {}, { "inject/sponsorblock": ["state", "onTimeUpdate", "sync"] });
  const config = load("inject/config");
  config.state.cfgLoaded = true;
  config.cfg.sbCategories = ["sponsor"];
  const module = load("inject/sponsorblock");
  const api = module.testing;
  api.state.video = video;
  const settle = async () => {
    for (let round = 0; round < 20 && api.state.requesting; round++) await new Promise(setImmediate);
    assert.equal(api.state.requesting, false);
  };
  return {
    ...api, module, cfg: config.cfg, video, settle,
    calls: () => calls, advance(ms) { now += ms; },
    request(fn) { request = fn; }, servers(value) { serverInfo = value; },
  };
}

test("server-list broadcasts invalidate the cache in existing windows", () => {
  const fixture = sponsor();
  assert.equal(fixture.module.currentServer().url, "https://first.test");
  fixture.servers({ servers: [{ url: "https://new.test", label: "new" }], source: "GitHub 主源" });
  fixture.cfg.sponsorBlock = false;
  fixture.module.onSettingsChange("bilitweak/sbServersChange");
  assert.equal(fixture.module.currentServer().url, "https://new.test");
  assert.equal(fixture.module.sbServerInfo().source, "GitHub 主源");
});

test("segment requests retry after transient failure with delay and a fixed attempt limit", async () => {
  const fixture = sponsor();
  fixture.sync();
  await fixture.settle();
  assert.equal(fixture.calls(), 1);
  fixture.sync();
  assert.equal(fixture.calls(), 1);
  fixture.advance(2000);
  fixture.request(async () => ({ ok: true, json: async () => [] }));
  fixture.sync();
  await fixture.settle();
  assert.equal(fixture.calls(), 2);
  assert.equal(fixture.state.loaded, true);
  fixture.sync();
  assert.equal(fixture.calls(), 2);

  const failing = sponsor();
  for (let round = 0; round < 6; round++) {
    failing.sync();
    await failing.settle();
    failing.advance(30000);
  }
  assert.equal(failing.calls(), 3);
});

test("an obsolete request cannot replace the current video's segments", async () => {
  const fixture = sponsor();
  let release;
  fixture.request(() => new Promise((resolve) => { release = resolve; }));
  fixture.sync();
  while (!release) await new Promise(setImmediate);
  fixture.cfg.sponsorBlock = false;
  fixture.module.onSettingsChange();
  release({ ok: true, json: async () => [{ videoID: "BV17x411w7KC", segments: [{ UUID: "old" }] }] });
  await new Promise(setImmediate);
  await new Promise(setImmediate);
  assert.equal(fixture.state.raw, null);
  assert.equal(fixture.state.loaded, false);
});

test("disabled overlapping categories do not hide enabled segments", () => {
  const fixture = sponsor();
  fixture.state.segments = [
    { UUID: "intro", actionType: "skip", category: "intro", segment: [0, 10] },
    { UUID: "ad", actionType: "skip", category: "sponsor", segment: [2, 8] },
  ];
  fixture.onTimeUpdate();
  assert.equal(fixture.video.currentTime, 8);
});

test("disabling a muted category immediately restores the previous mute state", () => {
  for (const initial of [false, true]) {
    const fixture = sponsor();
    fixture.video.muted = initial;
    fixture.state.segments = [{ UUID: "mute", actionType: "mute", category: "sponsor", segment: [0, 10] }];
    fixture.onTimeUpdate();
    assert.equal(fixture.video.muted, true);
    fixture.cfg.sbCategories = [];
    fixture.onTimeUpdate();
    assert.equal(fixture.video.muted, initial);
    assert.equal(fixture.state.mute, null);
  }
});
