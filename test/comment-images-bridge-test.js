"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const INJECT_SRC = fs.readFileSync(path.resolve(__dirname, "../src/main-hook/inject/comment-images.js"), "utf8");
const MENU_CHANNEL = "bilitweak/showCommentImageMenu";

function element(tagName) {
  const style = {
    cssText: "",
    setProperty(name, value) { this[name] = value; },
    removeProperty(name) { delete this[name]; },
  };
  const node = {
    tagName: tagName.toUpperCase(), className: "", style, children: [], handlers: {}, attributes: {}, hidden: false,
    getAttribute(name) { return this.attributes[name] ?? null; },
    setAttribute(name, value) { this.attributes[name] = value; },
    addEventListener(name, handler) { this.handlers[name] = handler; },
    removeEventListener(name) { delete this.handlers[name]; },
    appendChild(child) { child.parentNode = this; this.children.push(child); return child; },
    removeChild(child) { this.children = this.children.filter((item) => item !== child); child.parentNode = null; return child; },
    getBoundingClientRect() { return { left: 0, top: 0, width: 800, height: 600 }; },
    getClientRects() { return this.style.display === "none" ? [] : [this.getBoundingClientRect()]; },
    get isConnected() { for (let node = this; node; node = node.parentNode) if (node.tagName === "HTML") return true; return false; },
    setPointerCapture(pointerId) { this.pointerId = pointerId; },
    removeAttribute(name) { delete this.attributes[name]; },
    remove() { if (this.parentNode) this.parentNode.removeChild(this); },
    matches(selector) { return selector.split(",").some((part) => part.trim().startsWith(".") && this.className.split(/\s+/).includes(part.trim().slice(1))); },
    closest(selector) {
      for (let current = this; current; current = current.parentNode) if (current.matches(selector)) return current;
      return null;
    },
    querySelector(selector) { return this.querySelectorAll(selector)[0] || null; },
    querySelectorAll(selector) {
      const result = [];
      const matches = (item) => selector.startsWith(".") && item.className.split(/\s+/).includes(selector.slice(1));
      const visit = (item) => {
        for (const child of item.children || []) {
          if (matches(child)) result.push(child);
          visit(child);
        }
      };
      visit(this);
      return result;
    },
  };
  return node;
}

function galleryPicture(source, withPicture = true) {
  const gallery = element("div");
  gallery.className = "v_gallery";
  const screen = element("div");
  screen.className = "v_gallery--screen";
  let picture = null;
  if (withPicture) {
    picture = element("div");
    picture.className = "v_gallery--screen--pic";
    picture.matches = (selector) => selector === ".v_gallery .v_gallery--screen--pic";
    picture.style.backgroundImage = 'url("' + source + '")';
    screen.appendChild(picture);
  }
  gallery.appendChild(screen);
  return { gallery, picture, screen };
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
  const windowListeners = {};
  const observers = [];
  const root = element("html");
  const document = {
    baseURI: "https://www.bilibili.com/",
    documentElement: root,
    body: root,
    createElement: (tag) => element(tag),
    addEventListener(name, handler) { listeners[name] = handler; },
    querySelectorAll(selector) { return root.querySelectorAll(selector); },
  };
  const window = {
    innerWidth: 800,
    innerHeight: 600,
    addEventListener(name, handler) { windowListeners[name] = handler; },
    removeEventListener(name) { delete windowListeners[name]; },
  };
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
  const sandbox = {
    URL,
    document,
    window,
    MutationObserver: class {
      constructor(callback) { this.callback = callback; this.targets = []; observers.push(this); }
      observe(target, config) { this.disconnected = false; this.targets.push({ target, config }); }
      disconnect() { this.disconnected = true; this.targets = []; }
    },
    getComputedStyle(node) { return { display: node.style.display || "block" }; },
    setTimeout(callback) { callback(); return 1; },
    clearTimeout() {},
  };
  vm.runInNewContext("(function(module,exports,require){" + INJECT_SRC + "})", vm.createContext(sandbox))(
    module, module.exports, (id) => {
      if (id === "./config") return { bridge: () => options.localBridge };
      throw new Error("unexpected require: " + id);
    }
  );
  return { api: module.exports, listeners, windowListeners, observers, root };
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

test("comment image keeps the native gallery mask and close controls", () => {
  const ctx = loadInject({ localBridge: null });
  ctx.api.install();
  const { gallery, picture: galleryPictureNode } = galleryPicture("https://i0.hdslb.com/bfs/reply/pic.png@.webp");
  ctx.root.appendChild(gallery);
  const source = "https://pre-i0.hdslb.com/bfs/reply/pic.png@640w_360h.webp?width=640&keep=yes";
  const { image, host } = commentImage(source);
  const state = contextmenuEvent([image, host]);
  state.event.button = 0;
  ctx.listeners.click(state.event);
  assert.equal(state.prevented, false);
  assert.equal(state.stopped, false);
  assert.equal(ctx.root.children.length, 1);
  assert.equal(ctx.root.children[0], gallery);
  assert.equal(gallery.querySelector(".v_gallery--screen--pic"), galleryPictureNode);
  const toolbar = gallery.querySelector(".bila-comment-image-tools");
  assert.ok(toolbar);
  assert.equal(toolbar.parentNode, gallery);
  assert.equal(toolbar.getAttribute("role"), "group");
  assert.ok(ctx.windowListeners.keydown);
  const nativeClose = { prevented: false, stopped: false };
  ctx.windowListeners.keydown({
    key: "Escape",
    composedPath: () => [],
    preventDefault() { nativeClose.prevented = true; },
    stopPropagation() { nativeClose.stopped = true; },
  });
  assert.deepEqual(nativeClose, { prevented: false, stopped: false });
  const nativeSlide = { prevented: false, stopped: false };
  ctx.windowListeners.keydown({
    key: "ArrowRight",
    composedPath: () => [],
    preventDefault() { nativeSlide.prevented = true; },
    stopPropagation() { nativeSlide.stopped = true; },
  });
  assert.deepEqual(nativeSlide, { prevented: false, stopped: false });
  gallery.style.display = "none";
  ctx.observers[0].callback();
  assert.equal(gallery.querySelector(".bila-comment-image-tools"), null);
  assert.equal(ctx.windowListeners.keydown, undefined);
  assert.equal(ctx.windowListeners.wheel, undefined);
});

test("native gallery tools zoom, rotate and pan without taking native shortcuts", () => {
  const ctx = loadInject({ localBridge: null });
  ctx.api.install();
  const { gallery, picture } = galleryPicture("https://i0.hdslb.com/bfs/reply/pic.png@.webp");
  ctx.root.appendChild(gallery);
  const { image, host } = commentImage("https://i0.hdslb.com/bfs/reply/pic.png");
  const click = contextmenuEvent([image, host]);
  click.event.button = 0;
  ctx.listeners.click(click.event);

  const buttons = gallery.querySelector(".bila-comment-image-tools").children;
  const clickButton = (title) => buttons.find((button) => button.title === title).handlers.click({ stopPropagation() {} });
  const wheel = (values) => {
    const state = { prevented: false, stopped: false };
    ctx.windowListeners.wheel({
      deltaX: 0, deltaMode: 0, clientX: 400, clientY: 300, target: picture,
      preventDefault() { state.prevented = true; },
      stopPropagation() { state.stopped = true; },
      ...values,
    });
    return state;
  };
  for (const target of [ctx.root, buttons[0]]) {
    assert.deepEqual(wheel({ target, deltaY: -100 }), { prevented: false, stopped: false });
  }
  for (let index = 0; index < 30; index++) wheel({ deltaY: -3 });
  const trackpadScale = Number(/scale\(([^)]+)\)/.exec(picture.style["--bila-image-transform"])[1]);
  assert.ok(trackpadScale > 1.1 && trackpadScale < 1.2, `unexpected trackpad scale: ${trackpadScale}`);
  clickButton("重置缩放、旋转和位置");
  for (let index = 0; index < 30; index++) wheel({ deltaY: -3, altKey: true });
  const trackpadRotation = Number(/rotate\(([^)]+)deg\)/.exec(picture.style["--bila-image-transform"])[1]);
  assert.ok(Math.abs(trackpadRotation + 4.5) < 0.001, `unexpected trackpad rotation: ${trackpadRotation}`);
  clickButton("重置缩放、旋转和位置");
  wheel({ deltaY: 12, shiftKey: true });
  assert.equal(picture.style["--bila-image-transform"], "translate(-12px,0px) rotate(0deg) scale(1)");
  clickButton("重置缩放、旋转和位置");

  const pressKey = (key) => {
    const state = { prevented: false, stopped: false };
    ctx.windowListeners.keydown({
      key, composedPath: () => [],
      preventDefault() { state.prevented = true; },
      stopPropagation() { state.stopped = true; },
    });
    return state;
  };
  assert.deepEqual(pressKey("+"), { prevented: true, stopped: true });
  assert.match(picture.style["--bila-image-transform"], /scale\(1\.15\)/);
  pressKey("-");
  assert.equal(picture.style["--bila-image-transform"], "translate(0px,0px) rotate(0deg) scale(1)");
  pressKey("R");
  assert.match(picture.style["--bila-image-transform"], /rotate\(90deg\)/);
  pressKey("0");
  assert.equal(picture.style["--bila-image-transform"], "translate(0px,0px) rotate(0deg) scale(1)");

  const screen = gallery.querySelector(".v_gallery--screen");
  screen.scrollHeight = 8000;
  screen.clientHeight = 600;
  const nativeScroll = wheel({ deltaY: 120 });
  assert.deepEqual(nativeScroll, { prevented: false, stopped: false });
  assert.equal(picture.style["--bila-image-transform"], "translate(0px,0px) rotate(0deg) scale(1)");
  const ctrlWheel = wheel({ deltaY: -100, ctrlKey: true });
  assert.deepEqual(ctrlWheel, { prevented: true, stopped: true });
  assert.match(picture.style["--bila-image-transform"], /scale\(1\.15\)/);
  clickButton("重置缩放、旋转和位置");
  assert.equal(picture.style["--bila-image-transform"], "translate(0px,0px) rotate(0deg) scale(1)");

  clickButton("放大");
  assert.match(picture.style["--bila-image-transform"], /scale\(1\.15\)/);
  clickButton("顺时针旋转 90°");
  assert.match(picture.style["--bila-image-transform"], /rotate\(90deg\)/);
  picture.handlers.pointerdown({ button: 0, clientX: 100, clientY: 120, pointerId: 1, preventDefault() {} });
  picture.handlers.pointermove({ pointerId: 1, clientX: 140, clientY: 150 });
  assert.equal(picture.style["--bila-image-transform"], "translate(40px,30px) rotate(90deg) scale(1.15)");
  picture.handlers.pointerup({ pointerId: 1 });
  assert.equal(Object.hasOwn(picture.attributes, "data-bila-dragging"), false);
});

test("tools bind a replacement image node when the native gallery changes slides", () => {
  const ctx = loadInject({ localBridge: null });
  ctx.api.install();
  const { gallery, picture } = galleryPicture("https://i0.hdslb.com/bfs/reply/first.jpg@.webp");
  ctx.root.appendChild(gallery);
  const { image, host } = commentImage("https://i0.hdslb.com/bfs/reply/first.jpg");
  const click = contextmenuEvent([image, host]);
  click.event.button = 0;
  ctx.listeners.click(click.event);

  const screen = gallery.querySelector(".v_gallery--screen");
  const next = element("div");
  next.className = "v_gallery--screen--pic";
  next.matches = picture.matches;
  next.style.backgroundImage = 'url("https://i1.hdslb.com/bfs/reply/second.jpg@.webp")';
  const toolbar = gallery.querySelector(".bila-comment-image-tools");
  screen.removeChild(picture);
  ctx.observers[0].callback();
  assert.equal(gallery.querySelector(".bila-comment-image-tools"), toolbar);
  assert.equal(toolbar.children.filter((child) => child.tagName === "BUTTON").every((button) => button.disabled), true);

  screen.appendChild(next);
  ctx.observers[0].callback();

  assert.equal(gallery.querySelector(".bila-comment-image-tools"), toolbar);
  assert.equal(toolbar.children.filter((child) => child.tagName === "BUTTON").every((button) => !button.disabled), true);
  assert.equal(Object.hasOwn(next.attributes, "data-bila-image-tools"), true);
  assert.equal(gallery.querySelector(".bila-comment-image-tools").parentNode, gallery);
  assert.equal(next.style["--bila-image-transform"], "translate(0px,0px) rotate(0deg) scale(1)");
  assert.equal(picture.getAttribute("data-bila-image-tools"), null);
});

test("toolbar follows native gallery controls and thumbnail visibility", () => {
  const ctx = loadInject({ localBridge: null });
  ctx.api.install();
  const { gallery } = galleryPicture("https://i0.hdslb.com/bfs/reply/pic.png@.webp");
  const actions = element("div");
  actions.className = "v_gallery--actions";
  const thumbnails = element("div");
  thumbnails.className = "v_gallery--console";
  gallery.appendChild(actions);
  gallery.appendChild(thumbnails);
  ctx.root.appendChild(gallery);
  const { image, host } = commentImage("https://i0.hdslb.com/bfs/reply/pic.png");
  const click = contextmenuEvent([image, host]);
  click.event.button = 0;
  ctx.listeners.click(click.event);
  const toolbar = gallery.querySelector(".bila-comment-image-tools");
  assert.equal(toolbar.style.bottom, "76px");

  thumbnails.style.display = "none";
  actions.style.display = "none";
  ctx.observers[0].callback();
  assert.equal(toolbar.hidden, true);
  assert.equal(toolbar.style.bottom, "12px");

  actions.style.display = "block";
  ctx.observers[0].callback();
  assert.equal(toolbar.hidden, false);
  assert.equal(toolbar.style.bottom, "12px");

  actions.style.display = "none";
  thumbnails.style.display = "block";
  ctx.observers[0].callback();
  assert.equal(toolbar.hidden, false);
  assert.equal(toolbar.style.bottom, "76px");
});

test("toolbar remains mounted and disabled while a slide loads", () => {
  const ctx = loadInject({ localBridge: null });
  ctx.api.install();
  const { gallery, screen } = galleryPicture("", false);
  ctx.root.appendChild(gallery);
  const { image, host } = commentImage("https://i0.hdslb.com/bfs/reply/pic.png");
  const click = contextmenuEvent([image, host]);
  click.event.button = 0;
  ctx.listeners.click(click.event);

  const toolbar = gallery.querySelector(".bila-comment-image-tools");
  assert.ok(toolbar);
  assert.equal(toolbar.children.filter((child) => child.tagName === "BUTTON").every((button) => button.disabled), true);
  assert.equal(toolbar.children.find((child) => child.tagName === "SPAN").textContent, "加载中");

  const next = element("div");
  next.className = "v_gallery--screen--pic";
  next.style.backgroundImage = 'url("https://i0.hdslb.com/bfs/reply/pic.png")';
  screen.appendChild(next);
  ctx.observers[0].callback();
  assert.equal(gallery.querySelector(".bila-comment-image-tools"), toolbar);
  assert.equal(toolbar.children.filter((child) => child.tagName === "BUTTON").every((button) => !button.disabled), true);
});

test("ancestor moves rebind gallery observers and removal cleans listeners", () => {
  const ctx = loadInject({ localBridge: null });
  ctx.api.install();
  const firstWrapper = element("div");
  const secondWrapper = element("div");
  const holder = element("div");
  const { gallery } = galleryPicture("https://i0.hdslb.com/bfs/reply/pic.png@.webp");
  holder.appendChild(gallery);
  firstWrapper.appendChild(holder);
  ctx.root.appendChild(firstWrapper);
  ctx.root.appendChild(secondWrapper);
  const { image, host } = commentImage("https://i0.hdslb.com/bfs/reply/pic.png");
  const click = contextmenuEvent([image, host]);
  click.event.button = 0;
  ctx.listeners.click(click.event);

  const observer = ctx.observers[0];
  assert.ok(observer.targets.some(({ target }) => target === firstWrapper));
  firstWrapper.removeChild(holder);
  secondWrapper.appendChild(holder);
  observer.callback();
  assert.ok(observer.targets.some(({ target }) => target === secondWrapper));

  secondWrapper.removeChild(holder);
  observer.callback();
  assert.equal(gallery.querySelector(".bila-comment-image-tools"), null);
  assert.equal(ctx.windowListeners.wheel, undefined);
  assert.equal(observer.disconnected, true);
  assert.equal(ctx.windowListeners.keydown, undefined);
});

test("right-clicking the native gallery image keeps the original save menu", () => {
  const calls = [];
  const ctx = loadInject({ localBridge: makeBridge(calls) });
  ctx.api.install();
  const { gallery, picture: galleryPictureNode } = galleryPicture("https://i0.hdslb.com/bfs/reply/pic.png@.webp");
  ctx.root.appendChild(gallery);
  const { image, host } = commentImage("https://i0.hdslb.com/bfs/reply/pic.png");
  const click = contextmenuEvent([image, host]);
  click.event.button = 0;
  ctx.listeners.click(click.event);

  const picture = galleryPictureNode;
  const context = contextmenuEvent([picture, gallery]);
  ctx.listeners.contextmenu(context.event);
  assert.equal(context.prevented, true);
  assert.equal(context.stopped, true);
  assert.deepEqual(calls, [[MENU_CHANNEL, "https://i0.hdslb.com/bfs/reply/pic.png@.webp"]]);
});
