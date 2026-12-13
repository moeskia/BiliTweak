"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const INJECT_SRC = fs.readFileSync(path.resolve(__dirname, "../src/main-hook/inject/comment-images.js"), "utf8");
const MENU_CHANNEL = "bilitweak/showCommentImageMenu";

function element(tagName) {
  return {
    tagName: tagName.toUpperCase(), className: "", style: {}, children: [], handlers: {}, attributes: {},
    getAttribute(name) { return this.attributes[name] || null; },
    setAttribute(name, value) { this[name] = value; },
    addEventListener(name, handler) { this.handlers[name] = handler; },
    appendChild(child) { this.children.push(child); },
  };
}

function galleryPicture(source) {
  const gallery = element("div");
  gallery.className = "v_gallery";
  const picture = element("div");
  picture.className = "v_gallery--screen--pic";
  picture.matches = (selector) => selector === ".v_gallery .v_gallery--screen--pic";
  picture.style.backgroundImage = 'url("' + source + '")';
  return { gallery, picture };
}

function commentImage(source) {
  const image = element("img");
  image.attributes["data-original"] = source;
  image.attributes.src = source;
  image.src = source;
  image.currentSrc = source;
  const host = element("bili-comments");
  return { image, host };
}

function makeBridge(calls) {
  return { callNative(...args) { calls.push(args); return true; } };
}

function loadInject(options) {
  const listeners = {};
  const root = element("html");
  const document = {
    baseURI: "https://www.bilibili.com/",
    documentElement: root,
    createElement: (tag) => element(tag),
    addEventListener(name, handler) { listeners[name] = handler; },
  };
  const window = { innerWidth: 800, innerHeight: 600, addEventListener() {} };
  if (options.parentAccessThrows) {
    const parent = {};
    Object.defineProperty(parent, "biliBridgePc", { get() { throw new Error("cross-origin"); } });
    window.parent = parent;
  } else if (options.parentBridge !== undefined) {
    window.parent = { biliBridgePc: options.parentBridge };
  } else {
    window.parent = window;
  }
  const module = { exports: {} };
  const sandbox = { URL, document, window, setTimeout: () => 1, clearTimeout() {} };
  vm.runInNewContext("(function(module,exports,require){" + INJECT_SRC + "})", vm.createContext(sandbox))(
    module, module.exports, (id) => {
      if (id === "./config") return { bridge: () => options.localBridge };
      throw new Error("unexpected require: " + id);
    }
  );
  return { api: module.exports, listeners };
}

function contextmenuEvent(nodes) {
  const state = { prevented: false, stopped: false };
  state.event = {
    composedPath: () => nodes,
    preventDefault() { state.prevented = true; },
    stopPropagation() { state.stopped = true; },
  };
  return state;
}

test("local bridge handles a comment image", () => {
  const calls = [];
  const ctx = loadInject({ localBridge: makeBridge(calls) });
  ctx.api.install();
  const { image, host } = commentImage("https://i0.hdslb.com/bfs/reply/pic.png");
  const state = contextmenuEvent([image, host]);
  ctx.listeners.contextmenu(state.event);
  assert.equal(state.prevented, true);
  assert.equal(state.stopped, true);
  assert.deepEqual(calls, [[MENU_CHANNEL, "https://i0.hdslb.com/bfs/reply/pic.png"]]);
});

test("parent bridge is used when the current bridge is absent", () => {
  const calls = [];
  const ctx = loadInject({ localBridge: null, parentBridge: makeBridge(calls) });
  ctx.api.install();
  const { image, host } = commentImage("https://i0.hdslb.com/bfs/reply/pic.png");
  const state = contextmenuEvent([image, host]);
  ctx.listeners.contextmenu(state.event);
  assert.equal(state.prevented, true);
  assert.equal(state.stopped, true);
  assert.deepEqual(calls, [[MENU_CHANNEL, "https://i0.hdslb.com/bfs/reply/pic.png"]]);
});

test("no bridge leaves the event untouched", () => {
  const calls = [];
  const ctx = loadInject({ localBridge: null });
  ctx.api.install();
  const { image, host } = commentImage("https://i0.hdslb.com/bfs/reply/pic.png");
  const state = contextmenuEvent([image, host]);
  ctx.listeners.contextmenu(state.event);
  assert.equal(state.prevented, false);
  assert.equal(state.stopped, false);
  assert.deepEqual(calls, []);
});

test("non-callable current callNative falls back to the parent bridge", () => {
  const calls = [];
  const ctx = loadInject({ localBridge: { callNative: null }, parentBridge: makeBridge(calls) });
  ctx.api.install();
  const { image, host } = commentImage("https://i0.hdslb.com/bfs/reply/pic.png");
  const state = contextmenuEvent([image, host]);
  ctx.listeners.contextmenu(state.event);
  assert.equal(state.prevented, true);
  assert.equal(state.stopped, true);
  assert.deepEqual(calls, [[MENU_CHANNEL, "https://i0.hdslb.com/bfs/reply/pic.png"]]);
});

test("non-callable callNative with no usable parent leaves the event untouched", () => {
  const calls = [];
  const ctx = loadInject({ localBridge: { callNative: 42 } });
  ctx.api.install();
  const { image, host } = commentImage("https://i0.hdslb.com/bfs/reply/pic.png");
  const state = contextmenuEvent([image, host]);
  ctx.listeners.contextmenu(state.event);
  assert.equal(state.prevented, false);
  assert.equal(state.stopped, false);
  assert.deepEqual(calls, []);
});

test("inaccessible cross-origin parent leaves the event untouched", () => {
  const ctx = loadInject({ localBridge: null, parentAccessThrows: true });
  ctx.api.install();
  const { image, host } = commentImage("https://i0.hdslb.com/bfs/reply/pic.png");
  const state = contextmenuEvent([image, host]);
  assert.doesNotThrow(() => ctx.listeners.contextmenu(state.event));
  assert.equal(state.prevented, false);
  assert.equal(state.stopped, false);
});

test("parent bridge handles a gallery CSS background image", () => {
  const calls = [];
  const ctx = loadInject({ localBridge: null, parentBridge: makeBridge(calls) });
  ctx.api.install();
  const { gallery, picture } = galleryPicture("https://i1.hdslb.com/bfs/new_dyn/slide.gif@.webp");
  const state = contextmenuEvent([picture, gallery]);
  ctx.listeners.contextmenu(state.event);
  assert.equal(state.prevented, true);
  assert.equal(state.stopped, true);
  assert.deepEqual(calls, [[MENU_CHANNEL, "https://i1.hdslb.com/bfs/new_dyn/slide.gif@.webp"]]);
});

test("gallery background with no bridge leaves the event untouched", () => {
  const ctx = loadInject({ localBridge: null });
  ctx.api.install();
  const { gallery, picture } = galleryPicture("https://i1.hdslb.com/bfs/new_dyn/slide.gif@.webp");
  const state = contextmenuEvent([picture, gallery]);
  ctx.listeners.contextmenu(state.event);
  assert.equal(state.prevented, false);
  assert.equal(state.stopped, false);
});
