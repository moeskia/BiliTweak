"use strict";
(function () {
  const __defs = {
    // ---- module: api
    "api": function (module, exports, require) {
"use strict";

// ---------------------------------------------------------------- API rewriting

const { cfg, state, readCfg } = require("./config");
const { HIT_HINT, hasBlockRules, scrubFeed } = require("./feed");
const { REPLY_HIT, scrubComments } = require("./comments");

function isFeedUrl(u) {
  if (typeof u !== "string") return false;
  return (
    u.indexOf("/top/feed") !== -1 ||
    u.indexOf("/x/v2/feed") !== -1 ||
    u.indexOf("/index/top") !== -1 ||
    u.indexOf("/web-interface/popular") !== -1 ||
    u.indexOf("/web-interface/ranking") !== -1
  );
}

function isReplyUrl(u) {
  return typeof u === "string" && u.indexOf("/x/v2/reply") !== -1;
}

function rewriteHost(u) {
  try {
    const url = new URL(u);
    if (!/(?:\.bilivideo\.com|\.bilivideo\.cn|\.akamaized\.net)$/.test(url.hostname) ||
        /\.mcdn\.bilivideo\.cn$/.test(url.hostname) ||
        !/^\/(?:upgcxcode|ugaxcode)\//.test(url.pathname)) return "";
    url.host = cfg.cdnHost;
    url.port = "";
    return url.toString();
  } catch (e) { return ""; }
}

function scrubPlayurl(j) {
  const d = j.data || j.result;
  const data = d && (d.video_info || d.playurl_info && d.playurl_info.playurl) || d;
  if (!data || typeof data !== "object") return false;
  let changed = false;
  const dash = data.dash;
  const streams = dash ? [...(dash.video || []), ...(dash.audio || []),
    ...((dash.dolby && dash.dolby.audio) || []),
    ...((dash.flac && dash.flac.audio) ? [dash.flac.audio] : [])] : [];
  for (const s of streams.concat(data.durl || [])) {
    if (!s || typeof s !== "object") continue;
    const original = [s.baseUrl, s.base_url, s.url].find((u) => typeof u === "string");
    const backups = Array.isArray(s.backupUrl) ? s.backupUrl : s.backup_url;
    const urls = [original, ...(Array.isArray(backups) ? backups : [])].filter((u) => typeof u === "string");
    const primary = urls.find((u) => rewriteHost(u));
    if (!primary) continue;
    const fallback = [...new Set([original, ...urls])].filter(Boolean);
    for (const key of ["baseUrl", "base_url", "url"]) {
      if (typeof s[key] === "string") { s[key] = rewriteHost(primary); changed = true; }
    }
    if ("backupUrl" in s) s.backupUrl = fallback;
    if ("backup_url" in s) s.backup_url = fallback;
  }
  return changed;
}

const PLAYURL_PATHS = [
  "/x/player/wbi/playurl?", "/x/player/playurl?",
  "/pgc/player/web/playurl?", "/pgc/player/web/v2/playurl?", "/pgc/player/api/playurl?",
  "/pugv/player/web/playurl?", "/ogv/player/playview?",
];

function isPlayurlUrl(u) {
  return typeof u === "string" && PLAYURL_PATHS.some((p) => u.indexOf(p) !== -1);
}

function isApiUrl(u) {
  if (typeof u !== "string") return false;
  return (
    isFeedUrl(u) ||
    u.indexOf("/web-interface/") !== -1 ||
    u.indexOf("/pgc/page/index") !== -1 ||
    u.indexOf("business_card") !== -1 ||
    isReplyUrl(u) || isPlayurlUrl(u)
  );
}

// Escaped JSON keys/URLs may hide markers; parse those and already-parsed XHR objects unconditionally.
function scrubJson(j, url, text) {
  if (!state.cfgLoaded) readCfg();
  const hit = (re) => text === null || text.includes("\\") || re.test(text);
  const feed = isFeedUrl(url);
  let changed = false;
  if (((cfg.filterFeedAds || cfg.filterPromotedVideos) && hit(HIT_HINT) ||
      feed && (hasBlockRules() || cfg.hideLivePgcCards)) && scrubFeed(j(), feed)) changed = true;
  if (isReplyUrl(url) && cfg.hideCommentAds && hit(REPLY_HIT) && scrubComments(j())) changed = true;
  if (cfg.cdnHost && isPlayurlUrl(url) && scrubPlayurl(j())) changed = true;
  return changed;
}

function rewrite(text, url) {
  if (typeof text !== "string") return text;
  try {
    let parsed;
    const j = () => parsed || (parsed = JSON.parse(text));
    if (scrubJson(j, url, text)) return JSON.stringify(parsed);
  } catch (e) {}
  return text;
}

function rewriteObject(obj, url) {
  scrubJson(() => obj, url, null);
}

// Feature 4: blockTelemetry — suppress data.bilibili.com logging endpoints
function isTelemetryUrl(u) {
  if (typeof u !== "string") return false;
  if (u.indexOf("/x/click-interface/web/heartbeat") !== -1) return false;
  return (
    (u.indexOf("//data.bilibili.com/v2/log/") !== -1) ||
    (u.indexOf("/polaris_web_conf/") !== -1 && u.indexOf("event.cnf") !== -1)
  );
}

module.exports = { isApiUrl, rewrite, rewriteObject, isTelemetryUrl };

    },
    // ---- module: comment-images
    "comment-images": function (module, exports, require) {
"use strict";

const { bridge } = require("./config");

let installed = false;
let pendingGallery = null;
let activeGallery = null;

const MIN_ZOOM = 0.1;
const MAX_ZOOM = 8;
const ZOOM_FACTOR = 1.15;

function isGalleryImage(node) {
  return !!(node && typeof node.matches === "function" &&
    node.matches(".v_gallery .v_gallery--screen--pic"));
}

function imageSources(image) {
  const values = [];
  const add = (value) => {
    if (!value) return;
    try {
      const url = new URL(value, document.baseURI);
      if (url.protocol === "http:") url.protocol = "https:";
      if (url.protocol === "https:" && /(?:^|\.)(?:bilibili\.com|hdslb\.com)$/i.test(url.hostname) && /\/bfs\//i.test(url.pathname)) {
        values.push(url.toString());
      }
    } catch (e) {}
  };
  if (isGalleryImage(image)) {
    const background = image.style.backgroundImage || getComputedStyle(image).backgroundImage;
    const match = /^url\((?:"([^"]*)"|'([^']*)'|([^)]*))\)$/.exec(background);
    if (match) add(match[1] || match[2] || match[3]);
  }
  if (image && typeof image.getAttribute === "function") {
    for (const name of ["data-original", "data-original-src", "data-src", "src"]) {
      add(image.getAttribute(name));
    }
  }
  if (image && image.src) add(image.src);
  if (image && image.currentSrc) add(image.currentSrc);
  return [...new Set(values)];
}

function isExcludedImage(nodes, image) {
  for (const node of nodes) {
    if (!node || typeof node !== "object") continue;
    const className = typeof node.className === "string" ? node.className
      : node.className && typeof node.className.baseVal === "string" ? node.className.baseVal : "";
    if (/(?:^|[\s_-])(?:avatar|face|emote|emoji)(?:$|[\s_-])/i.test(className)) return true;
  }
  return /\/bfs\/(?:face|emote)\//i.test(image.currentSrc || image.src || "");
}

function commentImageFromEvent(event) {
  const nodes = typeof event.composedPath === "function" ? event.composedPath() : [event.target];
  const galleryImage = nodes.find(isGalleryImage);
  if (galleryImage) return imageSources(galleryImage).length ? galleryImage : null;
  const image = nodes.find((node) => node && typeof node === "object" &&
    typeof node.tagName === "string" && node.tagName.toUpperCase() === "IMG");
  if (!image || isExcludedImage(nodes, image)) return null;
  const inComments = nodes.some((node) => node && /^BILI-COMMENTS(?:-REPLY-DETAIL|-REPLY-DIALOG)?$/.test(node.tagName));
  return inComments ? image : null;
}

function resolveCallNative() {
  let current = null;
  try { current = bridge(); } catch (e) {}
  if (current && typeof current.callNative === "function") return current;
  try {
    const parent = window.parent;
    if (parent && parent !== window) {
      const parentBridge = parent.biliBridgePc;
      if (parentBridge && typeof parentBridge.callNative === "function") return parentBridge;
    }
  } catch (e) {}
  return null;
}

function showNativeMenu(event) {
  const image = commentImageFromEvent(event);
  if (!image) return;
  const source = imageSources(image)[0];
  if (!source) return;
  let url;
  try { url = new URL(source); } catch (e) { return; }
  if (url.protocol !== "https:") return;
  const nativeBridge = resolveCallNative();
  if (!nativeBridge) return;
  event.preventDefault();
  event.stopPropagation();
  try {
    const result = nativeBridge.callNative("bilitweak/showCommentImageMenu", url.toString());
    if (result && typeof result.catch === "function") {
      result.catch((error) => console.warn("[BiliTweak] comment image menu failed:", error));
    }
  } catch (error) {
    console.warn("[BiliTweak] comment image menu failed:", error);
  }
}

function onCommentClick(event) {
  if (event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey) return;
  const image = commentImageFromEvent(event);
  if (!image || isGalleryImage(image) || !imageSources(image).length) return;
  clearTimeout(pendingGallery);
  pendingGallery = setTimeout(() => findGallery(0), 0);
}

function findGallery(attempt) {
  const gallery = [...document.querySelectorAll(".v_gallery")].reverse().find((node) => node.getClientRects().length);
  if (!gallery) {
    if (attempt < 20) pendingGallery = setTimeout(() => findGallery(attempt + 1), 50);
    return;
  }
  if (activeGallery?.gallery === gallery) return;
  if (activeGallery) activeGallery.cleanup();
  attachGalleryTools(gallery);
}

function attachGalleryTools(gallery) {
  const toolbar = document.createElement("div");
  const status = document.createElement("span");
  const controls = [];
  const observer = new MutationObserver(syncPicture);
  let picture = null;
  let source = "";
  let observedAncestors = [];
  let state = { scale: 1, rotation: 0, x: 0, y: 0, drag: null };
  toolbar.className = "bila-comment-image-tools font_regular";
  toolbar.setAttribute("role", "group");
  toolbar.setAttribute("aria-label", "评论图片工具");

  function syncControls() {
    for (const button of controls) button.disabled = !picture;
    if (!picture) status.textContent = "加载中";
  }

  function reset() {
    if (state.drag) {
      state.drag = null;
      picture.removeAttribute("data-bila-dragging");
    }
    state = { scale: 1, rotation: 0, x: 0, y: 0, drag: null };
    render();
  }

  function render() {
    picture.style.setProperty("--bila-image-transform", `translate(${state.x}px,${state.y}px) rotate(${state.rotation}deg) scale(${state.scale})`);
    const percentage = Math.round(state.scale * 100) + "%";
    if (status.textContent !== percentage) status.textContent = percentage;
  }

  function zoom(factor, event) {
    const next = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, state.scale * factor));
    if (event) {
      const rect = picture.getBoundingClientRect();
      const shift = 1 - next / state.scale;
      state.x += (event.clientX - rect.left - rect.width / 2) * shift;
      state.y += (event.clientY - rect.top - rect.height / 2) * shift;
    }
    state.scale = next;
    render();
  }

  function rotate(degrees) {
    state.rotation += degrees;
    render();
  }

  function addButton(label, title, action) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.title = title;
    button.setAttribute("aria-label", title);
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      action();
    });
    controls.push(button);
    toolbar.appendChild(button);
  }

  addButton("−", "缩小", () => zoom(1 / ZOOM_FACTOR));
  toolbar.appendChild(status);
  addButton("+", "放大", () => zoom(ZOOM_FACTOR));
  addButton("↶", "逆时针旋转 90°", () => rotate(-90));
  addButton("↻", "顺时针旋转 90°", () => rotate(90));
  addButton("重置", "重置缩放、旋转和位置", reset);

  function onKeyDown(event) {
    if (!gallery.isConnected) return cleanup();
    if (!picture || event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return;
    const target = event.composedPath()[0];
    if (target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return;
    switch (event.key) {
      case "+": case "=": zoom(ZOOM_FACTOR); break;
      case "-": zoom(1 / ZOOM_FACTOR); break;
      case "r": case "R": rotate(90); break;
      case "0": reset(); break;
      default: return;
    }
    event.preventDefault();
    event.stopPropagation();
  }

  function onWheel(event) {
    const target = event.target;
    if (!picture || target.closest?.(".v_gallery") !== gallery) return;
    if (target.closest(".bila-comment-image-tools,.v_gallery--console,.v_gallery--actions")) return;
    const screen = target.closest(".v_gallery--screen");
    if (!event.altKey && !event.shiftKey && !event.ctrlKey && !event.metaKey &&
        screen && screen.scrollHeight > screen.clientHeight) return;
    const delta = event.deltaY || ((event.altKey || event.shiftKey) && event.deltaX);
    if (!delta) return;
    const unit = event.deltaMode === 1 ? 40 : event.deltaMode === 2 ? (screen?.clientHeight || window.innerHeight) : 1;
    const pixels = delta * unit;
    event.preventDefault();
    event.stopPropagation();
    if (event.altKey) rotate(pixels * 5 / 100);
    else if (event.shiftKey) {
      state.x -= pixels;
      render();
    } else zoom(Math.pow(ZOOM_FACTOR, -pixels / 100), event);
  }

  function onPointerDown(event) {
    if (event.button !== 0 || state.drag) return;
    event.preventDefault();
    picture.setPointerCapture(event.pointerId);
    state.drag = { id: event.pointerId, x: event.clientX, y: event.clientY };
    picture.setAttribute("data-bila-dragging", "");
  }

  function onPointerMove(event) {
    const drag = state.drag;
    if (!drag || drag.id !== event.pointerId) return;
    state.x += event.clientX - drag.x;
    state.y += event.clientY - drag.y;
    drag.x = event.clientX;
    drag.y = event.clientY;
    render();
  }

  function onPointerEnd(event) {
    if (state.drag?.id === event.pointerId) {
      state.drag = null;
      picture.removeAttribute("data-bila-dragging");
    }
  }

  function releasePicture() {
    if (!picture) return;
    picture.removeEventListener("pointerdown", onPointerDown);
    picture.removeEventListener("pointermove", onPointerMove);
    picture.removeEventListener("pointerup", onPointerEnd);
    picture.removeEventListener("pointercancel", onPointerEnd);
    picture.removeEventListener("lostpointercapture", onPointerEnd);
    picture.removeAttribute("data-bila-image-tools");
    picture.removeAttribute("data-bila-dragging");
    picture.style.removeProperty("--bila-image-transform");
    picture = null;
    syncControls();
  }

  function syncGalleryObservers() {
    const ancestors = [];
    for (let parent = gallery.parentNode; parent; parent = parent.parentNode) {
      ancestors.push(parent);
    }
    if (ancestors.length === observedAncestors.length &&
        ancestors.every((ancestor, index) => ancestor === observedAncestors[index])) return;
    observer.disconnect();
    observer.observe(gallery, { subtree: true, childList: true, attributes: true, attributeFilter: ["style"] });
    for (const ancestor of ancestors) observer.observe(ancestor, { childList: true });
    observedAncestors = ancestors;
  }

  function syncGalleryChrome() {
    const actions = gallery.querySelector(".v_gallery--actions");
    const thumbnails = gallery.querySelector(".v_gallery--console");
    const actionsVisible = actions && getComputedStyle(actions).display !== "none";
    const thumbnailsVisible = thumbnails && getComputedStyle(thumbnails).display !== "none";
    const hidden = !!(actions || thumbnails) && !actionsVisible && !thumbnailsVisible;
    const bottom = thumbnailsVisible ? "76px" : "12px";
    if (toolbar.hidden !== hidden) toolbar.hidden = hidden;
    if (toolbar.style.bottom !== bottom) toolbar.style.bottom = bottom;
  }

  function syncPicture() {
    if (!gallery.isConnected || !gallery.getClientRects().length) return cleanup();
    syncGalleryObservers();
    syncGalleryChrome();
    if (toolbar.parentNode !== gallery) gallery.appendChild(toolbar);
    const current = gallery.querySelector(".v_gallery--screen--pic");
    if (current === picture && (!current || current.style.backgroundImage === source)) return;
    releasePicture();
    if (!current) return;
    picture = current;
    source = picture.style.backgroundImage;
    picture.setAttribute("data-bila-image-tools", "");
    picture.addEventListener("pointerdown", onPointerDown);
    picture.addEventListener("pointermove", onPointerMove);
    picture.addEventListener("pointerup", onPointerEnd);
    picture.addEventListener("pointercancel", onPointerEnd);
    picture.addEventListener("lostpointercapture", onPointerEnd);
    syncControls();
    reset();
  }

  function cleanup() {
    observer.disconnect();
    releasePicture();
    toolbar.remove();
    window.removeEventListener("wheel", onWheel, true);
    window.removeEventListener("keydown", onKeyDown, true);
    activeGallery = null;
  }

  activeGallery = { gallery, cleanup };
  window.addEventListener("wheel", onWheel, { capture: true, passive: false });
  window.addEventListener("keydown", onKeyDown, true);
  syncControls();
  syncPicture();
}

function install() {
  if (installed) return;
  installed = true;
  document.addEventListener("contextmenu", showNativeMenu, true);
  document.addEventListener("click", onCommentClick, true);
}

module.exports = { install, commentImageFromEvent, imageSources };

    },
    // ---- module: comments
    "comments": function (module, exports, require) {
"use strict";

// Feature 3: hideCommentAds — strip goods/commercial jump_url entries from reply JSON
const GOODS_RE = /mall\.bilibili\.com|gaoneng|cm\.bilibili\.com|taobao\.com|tb\.cn|jd\.com|pinduoduo/i;
const REPLY_HIT = new RegExp('"(?:cm|cm_info|goods_item_id|goods_show_type)"\\s*:|' + GOODS_RE.source, "i");

function isGoodsJumpUrl(v) {
  if (!v || typeof v !== "object") return false;
  if (v.extra && typeof v.extra === "object") {
    if (v.extra.goods_item_id || v.extra.goods_show_type) return true;
    // Keep word-search links (blue search-keyword on normal comments)
    if (v.extra.is_word_search) return false;
  }
  if (v.pc_url && GOODS_RE.test(v.pc_url)) return true;
  if (v.app_url_schema && GOODS_RE.test(v.app_url_schema)) return true;
  if (v.click_report && GOODS_RE.test(v.click_report)) return true;
  return false;
}

function scrubJumpUrls(reply) {
  if (!reply || typeof reply !== "object") return false;
  const c = reply.content;
  if (!c || typeof c !== "object" || !c.jump_url || typeof c.jump_url !== "object") return false;
  let changed = false;
  for (const key of Object.keys(c.jump_url)) {
    if (isGoodsJumpUrl(c.jump_url[key])) {
      delete c.jump_url[key];
      changed = true;
    }
  }
  return changed;
}

function scrubComments(j) {
  if (!j || typeof j !== "object") return false;
  const d = j.data;
  if (!d || typeof d !== "object") return false;
  let changed = false;
  if (d.cm) { d.cm = null; changed = true; }
  if (d.cm_info) { d.cm_info = null; changed = true; }
  // UP主推荐商品 pinned card
  if (d.top && d.top.upper) {
    if (scrubJumpUrls(d.top.upper)) {
      d.top.upper = null;
      changed = true;
    }
  }
  // UP置顶回复
  if (d.upper && d.upper.top) {
    if (scrubJumpUrls(d.upper.top)) changed = true;
  }
  // Regular replies + sub-replies
  if (Array.isArray(d.replies)) {
    for (const r of d.replies) {
      if (scrubJumpUrls(r)) changed = true;
      if (r && Array.isArray(r.replies)) {
        for (const sub of r.replies) {
          if (scrubJumpUrls(sub)) changed = true;
        }
      }
    }
  }
  return changed;
}

module.exports = { REPLY_HIT, scrubComments };

    },
    // ---- module: config
    "config": function (module, exports, require) {
"use strict";

// ---------------------------------------------------------------- config (read at call time)

const { SETTINGS, defaults, normalize } = require("../shared/settings-schema");

const cfg = defaults();
const state = {
  cfgLoaded: false,
  matchers: { title: [], upName: [], reason: [] },
  scrollQuietUntil: 0,
  liveAnonymous: false,
  expectedFontData: null,
  cfgListening: false,
};

function bridge() {
  return window.biliBridgePc || null;
}

function compileMatchers(keywords) {
  const out = [];
  for (const raw of keywords) {
    if (!raw) continue;
    const m = raw.match(/^\/(.*)\/([a-z]*)$/);
    if (m) {
      try { out.push(new RegExp(m[1], m[2])); } catch (e) {}
    } else {
      out.push(raw.toLowerCase());
    }
  }
  return out;
}

function readCfg() {
  try {
    const b = window.biliBridgePc || (window.parent !== window && window.parent.biliBridgePc);
    if (!b) return cfg;
    const v = b.callNativeSync("store/getData", "bilitweak.settings");
    if (v && typeof v === "object") {
      const fallback = defaults();
      for (const entry of SETTINGS) {
        if (entry.public === false) continue;
        cfg[entry.key] = normalize(entry, v[entry.key]) ?? fallback[entry.key];
      }
      state.matchers.title = compileMatchers(cfg.blockKeywords);
      state.matchers.upName = compileMatchers(cfg.blockUpNames);
      state.matchers.reason = compileMatchers(cfg.blockReasons);
      state.cfgLoaded = true;
    }
  } catch (e) {}
  return cfg;
}

const changeListeners = [];

function onChange(fn) {
  changeListeners.push(fn);
}

function listenCfg() {
  try {
    const b = bridge();
    if (!b || typeof b.addListener !== "function") return false;
    for (const channel of ["bilitweak/settingsChange", "config/systemFontChange", "bilitweak/sbServersChange"]) {
      b.addListener(channel, () => {
        if (channel === "bilitweak/settingsChange") readCfg();
        if (channel === "config/systemFontChange") state.expectedFontData = null;
        for (const fn of changeListeners) fn(channel);
      });
    }
    return true;
  } catch (e) { return false; }
}

module.exports = { cfg, state, bridge, readCfg, onChange, listenCfg };

    },
    // ---- module: driver
    "driver": function (module, exports, require) {
"use strict";

// ---------------------------------------------------------------- driver

const { bridge, state, readCfg, listenCfg, onChange } = require("./config");
const { fixSidebar, applyHomeTabs, applyAvId, applyConfiguredFont, applyFontVar } = require("./page");
const { ensureSettings, enforceSettingsActive, removeNativeFontBlock, syncEnhanceSection } = require("./settings-panel");
const { applyStyles, sweepAds, applyVersion } = require("./styles");

let scheduled = false;
function tick() {
  fixSidebar();
  applyHomeTabs();
  ensureSettings();
  enforceSettingsActive();
  removeNativeFontBlock();
  applyConfiguredFont();
  applyFontVar();
  sweepAds();
  applyAvId();
}
function schedule() {
  if (scheduled) return;
  scheduled = true;
  setTimeout(() => { scheduled = false; tick(); }, 60);
}

function onSettingsChange() {
  const sec = document.querySelector(".bila-enhance");
  if (sec) syncEnhanceSection(sec);
  applyStyles();
  tick();
}

function refresh() {
  readCfg();
  applyStyles();
  tick();
  applyVersion();
}

function start() {
  refresh();
  schedule();
}

function install() {
  // coarse fallback: rAF/mutations can be throttled while the window is hidden
  setInterval(() => { if (Date.now() < state.scrollQuietUntil) return; try { tick(); } catch (e) {} }, 1500);

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start, { once: true });
  } else {
    start();
  }

  try {
    new MutationObserver(schedule).observe(document.documentElement, { childList: true, subtree: true });
    new MutationObserver(() => { applyFontVar(); sweepAds(); }).observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-font"],
    });
  } catch (e) {}

  // the contextBridge may not exist yet at document-start; retry briefly
  let tries = 0;
  const timer = setInterval(() => {
    if (bridge()) {
      if (!state.cfgListening) state.cfgListening = listenCfg();
      refresh();
      clearInterval(timer);
    } else if (++tries > 100) {
      clearInterval(timer);
    }
  }, 200);
}

module.exports = { onSettingsChange, install };

    },
    // ---- module: feed
    "feed": function (module, exports, require) {
"use strict";

// ---------------------------------------------------------------- feed filtering

const { cfg, state } = require("./config");

const AD_GOTO = /^(ad|ad_|ad-|banner|banner_)/i;
const AD_TYPE = /^(ad|banner)(_|$)|_(ad|banner)(_|$)/i;
const HIT_HINT = /"(?:goto|card_goto|card_type|is_ad|business_info|business_mark|business_card)"\s*:/;

function isAdItem(x) {
  if (!x || typeof x !== "object") return false;
  const g = String(x.goto || "");
  const cg = String(x.card_goto || "");
  const ct = String(x.card_type || "");
  if (AD_GOTO.test(g) || AD_GOTO.test(cg) || AD_TYPE.test(ct)) return true;
  if (x.is_ad === 1 || x.is_ad === true) return true;
  const bi = x.business_info;
  if (bi && (bi.is_ad === true || bi.creative_id || bi.ad_cb || bi.cm_mark)) return true;
  const bm = x.business_mark;
  if (bm && (bm.text === "广告" || bm.img_url)) return true;
  return false;
}

function isAdDropped(x) {
  if (!isAdItem(x)) return false;
  const promoted = !!(x.business_info && x.business_info.archive && x.business_info.archive.aid);
  return promoted ? cfg.filterPromotedVideos : cfg.filterFeedAds;
}

function hasBlockRules() {
  return (cfg.blockKeywords.length > 0) || (cfg.blockUpNames.length > 0) || (cfg.blockReasons.length > 0) ||
    (cfg.blockMids.length > 0) || (cfg.minDuration > 0) || (cfg.minViews > 0) || (cfg.maxAgeDays > 0);
}

function itemTitle(x) {
  return x && typeof x.title === "string" ? x.title : "";
}
function itemMid(x) {
  if (!x) return 0;
  if (x.owner && typeof x.owner.mid === "number") return x.owner.mid;
  if (x.args && typeof x.args.up_id === "number") return x.args.up_id;
  if (typeof x.mid === "number") return x.mid;
  return 0;
}
function itemDuration(x) {
  if (!x) return 0;
  if (typeof x.duration === "number") return x.duration;
  if (x.player_args && typeof x.player_args.duration === "number") return x.player_args.duration;
  return 0;
}
function itemViews(x) {
  if (!x) return null;
  const v = x.stat ? (x.stat.view ?? x.stat.play) : undefined;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v !== "string") return null;
  const m = v.trim().match(/^(\d+(?:\.\d+)?)(万|亿)?$/);
  if (!m) return null;
  return Number(m[1]) * (m[2] === "万" ? 1e4 : m[2] === "亿" ? 1e8 : 1);
}
function itemPubdate(x) {
  return x && typeof x.pubdate === "number" && Number.isFinite(x.pubdate) ? x.pubdate : null;
}

function matchKeyword(text, matchers) {
  const lower = text.toLowerCase();
  for (const m of matchers) {
    if (typeof m === "string") {
      if (lower.indexOf(m) !== -1) return true;
    } else if (m && typeof m.test === "function") {
      try {
        m.lastIndex = 0;
        if (m.test(text)) return true;
      } catch (e) {}
    }
  }
  return false;
}

function isBlocked(x) {
  if (!hasBlockRules()) return false;
  const title = itemTitle(x);
  if (!title) return false;
  if (cfg.blockMids.length > 0) {
    const mid = itemMid(x);
    if (mid > 0 && cfg.blockMids.indexOf(mid) !== -1) return true;
  }
  if (cfg.minDuration > 0) {
    const dur = itemDuration(x);
    if (dur > 0 && dur < cfg.minDuration) return true;
  }
  if (cfg.minViews > 0) {
    const views = itemViews(x);
    if (views !== null && views < cfg.minViews) return true;
  }
  if (cfg.maxAgeDays > 0) {
    const pubdate = itemPubdate(x);
    if (pubdate !== null && Date.now() / 1000 - pubdate > cfg.maxAgeDays * 86400) return true;
  }
  if (state.matchers.title.length > 0 && matchKeyword(title, state.matchers.title)) return true;
  const upName = x.owner && typeof x.owner.name === "string" ? x.owner.name : "";
  if (upName && state.matchers.upName.length > 0 && matchKeyword(upName, state.matchers.upName)) return true;
  const reason = x.rcmd_reason && typeof x.rcmd_reason.content === "string" ? x.rcmd_reason.content : "";
  if (reason && state.matchers.reason.length > 0 && matchKeyword(reason, state.matchers.reason)) return true;
  return false;
}

// Feature 1: hideLivePgcCards — drop live/pgc/bangumi/cheese/ogv items from feed
const LIVE_PGC_GOTO = new Set(["live", "pgc", "bangumi", "cheese", "ogv"]);
function isLivePgcItem(x) {
  if (!x || typeof x !== "object") return false;
  if (LIVE_PGC_GOTO.has(String(x.goto || "")) || LIVE_PGC_GOTO.has(String(x.card_goto || ""))) return true;
  if (x.room_info && typeof x.room_info === "object") return true;
  return false;
}

function scrubFeed(j, blockOk) {
  if (!j || typeof j !== "object") return false;
  let changed = false;
  const keep = (x) => !isAdDropped(x) && !(blockOk && ((cfg.hideLivePgcCards && isLivePgcItem(x)) || isBlocked(x)));
  // data may be a direct array (e.g. archive/related) or an object with item/items/list
  if (Array.isArray(j.data)) {
    const before = j.data.length;
    const kept = j.data.filter(keep);
    if (kept.length !== before) { j.data = kept; changed = true; }
  }
  for (const d of [j.data, j]) {
    if (!d || typeof d !== "object") continue;
    if (cfg.filterFeedAds && d.business_card) { d.business_card = null; changed = true; }
    for (const k of ["item", "items", "list"]) {
      if (Array.isArray(d[k])) {
        const before = d[k].length;
        const kept = d[k].filter(keep);
        if (kept.length !== before) { d[k] = kept; changed = true; }
      }
    }
  }
  return changed;
}

module.exports = { HIT_HINT, hasBlockRules, scrubFeed };

    },
    // ---- module: hooks
    "hooks": function (module, exports, require) {
"use strict";

// ---------------------------------------------------------------- request hooks

const { cfg, state } = require("./config");
const { isApiUrl, rewrite, rewriteObject, isTelemetryUrl } = require("./api");
const { LIVE_FAKE, isLiveFakeUrl, isDanmuInfoUrl, anonymousDanmu } = require("./live");

function install() {
  const origFetch = window.fetch;
  if (typeof origFetch === "function") {
    window.fetch = function (input, init) {
      const url = typeof input === "string" ? input : (input && input.url) || "";
      if (isLiveFakeUrl(url)) {
        return Promise.resolve(new Response(LIVE_FAKE, { status: 200, headers: { "content-type": "application/json" } }));
      }
      if (cfg.blockTelemetry && isTelemetryUrl(url)) {
        if (url.indexOf("event.cnf") !== -1) {
          return Promise.resolve(new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
        }
        return Promise.resolve(new Response(null, { status: 204 }));
      }
      if (cfg.stealthLive && isDanmuInfoUrl(url)) {
        state.liveAnonymous = false;
        return anonymousDanmu(url).then((res) => res || origFetch.apply(window, arguments));
      }
      const p = origFetch.apply(this, arguments);
      if (!isApiUrl(url)) return p;
      return p.then((res) => {
        try {
          return res.clone().text().then((t) => {
            const nt = rewrite(t, url);
            if (nt === t) return res;
            const h = new Headers(res.headers);
            h.delete("content-length");
            h.delete("content-encoding");
            return new Response(nt, { status: res.status, statusText: res.statusText, headers: h });
          }).catch(() => res);
        } catch (e) {
          return res;
        }
      });
    };
  }

  const XP = XMLHttpRequest.prototype;
  const descText = Object.getOwnPropertyDescriptor(XP, "responseText");
  const descResp = Object.getOwnPropertyDescriptor(XP, "response");
  const xo = XP.open;
  XP.open = function (method, url) {
    try {
      let u = String(url);
      if (isLiveFakeUrl(u)) {
        u = "data:application/json," + LIVE_FAKE;
      } else if (cfg.blockTelemetry && isTelemetryUrl(u)) {
        u = "data:application/json,{}";
      }
      const self = this;
      const api = isApiUrl(u);
      // the page may read responseText/response many times; filter each distinct body once
      let rawText, outText, doneObj;
      const filterText = (t) => {
        if (!api) return t;
        if (t !== rawText) {
          rawText = t;
          try { outText = rewrite(t, u); } catch (e) { outText = t; }
        }
        return outText;
      };
      // redefined on every open() so a reused XHR never keeps a previous URL's filter
      if (descText && typeof descText.get === "function") {
        Object.defineProperty(self, "responseText", {
          configurable: true,
          enumerable: false,
          get() { return filterText(descText.get.call(self)); },
        });
      }
      if (descResp && typeof descResp.get === "function") {
        Object.defineProperty(self, "response", {
          configurable: true,
          enumerable: false,
          get() {
            const r = descResp.get.call(self);
            if (typeof r === "string") return filterText(r);
            if (api && r && typeof r === "object" && r !== doneObj) {
              doneObj = r;
              try { rewriteObject(r, u); } catch (e) {}
            }
            return r;
          },
        });
      }
      arguments[1] = u;
    } catch (e) {}
    return xo.apply(this, arguments);
  };

  // sendBeacon wrapper for telemetry
  try {
    const origBeacon = navigator.sendBeacon;
    if (typeof origBeacon === "function") {
      navigator.sendBeacon = function (url, data) {
        if (cfg.blockTelemetry && isTelemetryUrl(url)) return true;
        return origBeacon.call(navigator, url, data);
      };
    }
  } catch (e) {}
}

module.exports = { install };

    },
    // ---- module: index
    "index": function (module, exports, require) {
"use strict";

if (window.__BILI_TWEAK__) return;
Object.defineProperty(window, "__BILI_TWEAK__", { value: 1, enumerable: false });

const config = require("./config");
require("./hooks").install();
require("./live").install();
require("./share").install();
require("./comment-images").install();
require("./styles").applyStyles();
require("./settings-panel").install();
const sponsorblock = require("./sponsorblock");
sponsorblock.install();
const driver = require("./driver");
config.onChange(sponsorblock.onSettingsChange);
config.onChange(driver.onSettingsChange);
config.state.cfgListening = config.listenCfg();
driver.install();

module.exports = {};

    },
    // ---- module: live
    "live": function (module, exports, require) {
"use strict";

// ---------------------------------------------------------------- live

const { cfg, state } = require("./config");

const STEALTH_LIVE = location.hostname === "live.bilibili.com";
const LIVE_FAKE = '{"code":0,"message":"0","ttl":1,"data":{}}';
function isLiveFakeUrl(u) {
  return STEALTH_LIVE && cfg.stealthLive && (u.indexOf("/xlive/web-room/v1/index/roomEntryAction") !== -1 ||
    (u.indexOf("//live-trace.bilibili.com/xlive/data-interface/v1/x25Kn/X") !== -1));
}
function isDanmuInfoUrl(u) {
  return STEALTH_LIVE && u.indexOf("/xlive/web-room/v1/index/getDanmuInfo") !== -1;
}
function anonymousDanmu(url) {
  const b = window.biliBridgePc || (window.parent !== window && window.parent.biliBridgePc);
  if (!b) return Promise.resolve(null);
  return b.callNative("store/getData", "bilitweak.anonDanmu:" + url).then((j) => {
    state.liveAnonymous = !!(j && j.code === 0 && j.data && typeof j.data.token === "string" && j.data.token);
    if (!state.liveAnonymous) return null;
    return new Response(JSON.stringify(j), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }).catch(() => null);
}

function install() {
  const send = WebSocket.prototype.send;
  WebSocket.prototype.send = function (data) {
    try {
      if (STEALTH_LIVE && cfg.stealthLive && state.liveAnonymous && this.url.indexOf(".chat.bilibili.com") !== -1 &&
          this.url.indexOf("/sub") !== -1 && (data instanceof ArrayBuffer || ArrayBuffer.isView(data))) {
        // rewrite the auth packet (op 7) body to uid 0
        const bytes = new Uint8Array(data.buffer || data, data.byteOffset || 0, data.byteLength);
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        const headerLength = view.getUint16(4);
        if (view.getUint32(8) === 7 && headerLength >= 16 && headerLength <= bytes.byteLength) {
          const body = JSON.parse(new TextDecoder().decode(bytes.subarray(headerLength)));
          body.uid = 0;
          const encoded = new TextEncoder().encode(JSON.stringify(body));
          const out = new Uint8Array(headerLength + encoded.byteLength);
          out.set(bytes.subarray(0, headerLength));
          out.set(encoded, headerLength);
          new DataView(out.buffer).setUint32(0, out.byteLength);
          return send.call(this, out);
        }
      }
    } catch (e) {}
    return send.apply(this, arguments);
  };
}

module.exports = { LIVE_FAKE, isLiveFakeUrl, isDanmuInfoUrl, anonymousDanmu, install };

    },
    // ---- module: page
    "page": function (module, exports, require) {
"use strict";
const { cfg, state, bridge } = require("./config");
const { SETTINGS } = require("../shared/settings-schema");

const HOME_TABS = SETTINGS.find((entry) => entry.key === "hideHomeTabs").options;


/* ------------------------------------------------------------------ sidebar */

function fixSidebar() {
  if (!cfg.hideGameEntry) return;
  try {
    const game = document.querySelector('li[data-fold-key="game"], li.sidebar-game');
    if (!game) return;
    const avatar = document.querySelector('li[data-fold-key="space"]');
    const parent = game.parentElement;
    const next = game.nextElementSibling;
    if (avatar && parent && avatar.parentElement === parent && next && next.parentElement === parent) {
      parent.insertBefore(avatar, next);
    }
    game.remove();
  } catch (e) {}
}

function applyHomeTabs() {
  try {
    let recommend = null;
    let activeHidden = false;
    document.querySelectorAll(".app_home .vui_tabs--nav > .vui_tabs--nav-item").forEach((el) => {
      const text = el.textContent.trim();
      if (text === "推荐") {
        recommend = el;
        return;
      }
      const tab = HOME_TABS.find((t) => t.label === text);
      const hidden = tab && cfg.hideHomeTabs.indexOf(tab.value) !== -1;
      if (hidden) {
        if (el.getAttribute("data-bila-hometab-hidden") !== "1") {
          el.setAttribute("data-bila-hometab-hidden", "1");
          el.style.display = "none";
        }
        if (el.classList.contains("vui_tabs--nav-item-active")) activeHidden = true;
      } else if (el.getAttribute("data-bila-hometab-hidden") === "1") {
        el.style.display = "";
        el.removeAttribute("data-bila-hometab-hidden");
      }
    });
    if (activeHidden && recommend) recommend.click();
  } catch (e) {}
}

/* ------------------------------------------------------------------ player AV id */

const BV_ALPHABET = "FcwAPNKTMug3GV5Lj7EJnHpWsx4tb8haYeviqBz6rkCy12mUSDQX9RdoZf";

function bvToAv(bvid) {
  if (!/^BV[0-9A-Za-z]{10}$/.test(bvid)) return "";
  const chars = bvid.split("");
  [chars[3], chars[9]] = [chars[9], chars[3]];
  [chars[4], chars[7]] = [chars[7], chars[4]];
  let tmp = 0n;
  for (let i = 3; i < chars.length; i++) {
    const index = BV_ALPHABET.indexOf(chars[i]);
    if (index < 0) return "";
    tmp = tmp * 58n + BigInt(index);
  }
  return String((tmp & 2251799813685247n) ^ 23442827791579n);
}

function playerAvId() {
  if (location.pathname !== "/player.html") return "";
  const params = new URLSearchParams(location.search);
  const aid = params.get("aid");
  if (aid && /^\d+$/.test(aid)) return "av" + aid;
  const bvid = params.get("bvid") || (document.querySelector(".app_video--detail-bvid .bvid") || {}).textContent || "";
  const decoded = bvToAv(bvid.trim());
  return decoded ? "av" + decoded : "";
}

function applyAvId() {
  try {
    const anchor = cfg.showAvId ? document.querySelector(".app_video--detail-bvid") : null;
    const text = anchor ? playerAvId() : "";
    document.querySelectorAll(".bila-avid").forEach((el) => {
      if (!text || el.parentElement !== anchor) el.remove();
    });
    if (!text) return;
    let el = anchor.querySelector(".bila-avid");
    if (!el) {
      el = document.createElement("span");
      el.className = "bila-avid";
      el.title = "点击复制 AV 号";
      el.addEventListener("click", () => {
        const value = el.dataset.avid;
        if (!value || !navigator.clipboard) return;
        navigator.clipboard.writeText(value).then(() => {
          el.textContent = "已复制";
          setTimeout(() => { el.textContent = el.dataset.avid; }, 1200);
        }).catch(() => {});
      });
      anchor.appendChild(el);
    }
    if (el.dataset.avid !== text) {
      el.dataset.avid = text;
      el.textContent = text;
    }
  } catch (e) {}
}

/* ------------------------------------------------------------------ system font */

function decodeHex(hex) {
  try {
    const len = hex.length >> 1;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    return new TextDecoder("utf-8").decode(bytes);
  } catch (e) {
    return "";
  }
}

function applyFontVar() {
  try {
    const df = document.documentElement.getAttribute("data-font") || "";
    const prefix = "sysfont_";
    if (df.indexOf(prefix) === 0) {
      const name = decodeHex(df.slice(prefix.length));
      if (name) {
        document.documentElement.style.setProperty(
          "--bila-sysfont",
          '"' + name.replace(/"/g, "") + '", "Microsoft YaHei", "PingFang SC", sans-serif'
        );
      }
    } else {
      document.documentElement.style.removeProperty("--bila-sysfont");
    }
  } catch (e) {}
}

function applyConfiguredFont(force) {
  try {
    if (state.expectedFontData === null || force) {
      const b = bridge();
      if (!b) return;
      const cur = b.callNativeSync("config/getSystemFont");
      state.expectedFontData = cur && typeof cur.dataFont === "string" ? cur.dataFont : "";
    }
    const current = document.documentElement.getAttribute("data-font") || "";
    if (state.expectedFontData !== null &&
        (state.expectedFontData.indexOf("sysfont_") === 0 || current.indexOf("sysfont_") === 0) &&
        current !== state.expectedFontData) {
      document.documentElement.setAttribute("data-font", state.expectedFontData);
    }
  } catch (e) {}
}


module.exports = { fixSidebar, applyHomeTabs, applyAvId, applyConfiguredFont, applyFontVar };

    },
    // ---- module: settings-panel
    "settings-panel": function (module, exports, require) {
"use strict";
const { SETTINGS, GROUPS } = require("../shared/settings-schema");
const { cfg, state, bridge, readCfg } = require("./config");
const { applyStyles, applyVersion } = require("./styles");
const { applyConfiguredFont, applyFontVar } = require("./page");
const { probeServers, sbServers, sbServerInfo, currentServer } = require("./sponsorblock");


/* ------------------------------------------------------------------ settings panel */

const ARROW = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" class="dropdown_select--button--icon rotate_90 p_absolute"><path fill="none" stroke-linejoin="round" stroke-linecap="round" stroke-width="145.067" stroke="currentColor" d="m341.333 170.667 341.334 341.332-341.334 341.335"></path></svg>`;

// kinds whose values are collected by the group save button
const SAVED_KINDS = ["text", "combo", "textarea", "lines", "intLines", "number"];

function kindOf(entry) {
  return entry.ui === "toggle" ? "toggle" : entry.ui && entry.ui.kind;
}

function status(sec, group, text) {
  try {
    const el = sec.querySelector('[data-bila-status="' + group + '"]');
    if (el) {
      clearTimeout(el.__bilaTimer);
      el.textContent = text || "";
      if (text === "已保存") el.__bilaTimer = setTimeout(() => { el.textContent = ""; }, 1500);
    }
  } catch (e) {}
}

async function persist(sec, group, patch) {
  const submitted = SETTINGS.filter((entry) => Object.hasOwn(patch, entry.key) && SAVED_KINDS.includes(kindOf(entry)))
    .map((entry) => {
      const input = sec.querySelector('[data-bila="' + entry.ui.el + '"]');
      const dirty = sec.__bilaDirty.has(entry.key);
      sec.__bilaDirty.add(entry.key);
      return { entry, input, value: input.value, dirty };
    });
  try {
    const result = await bridge().callNative("store/setData", "bilitweak.settings", patch);
    if (result !== true) throw new Error("settings rejected");
    readCfg();
    for (const item of submitted) {
      if (item.input.value === item.value) sec.__bilaDirty.delete(item.entry.key);
    }
    syncEnhanceSection(sec);
    applyStyles();
    status(sec, group, "已保存");
    return true;
  } catch (e) {
    for (const item of submitted) {
      if (!item.dirty) sec.__bilaDirty.delete(item.entry.key);
    }
    status(sec, group, "保存失败");
    return false;
  }
}

/* ------------------------------------------------------------------ dropdown */

function closeDropdown(pop) {
  pop.classList.remove("open", "bila-up");
}

function install() {
  document.addEventListener("click", (event) => {
    document.querySelectorAll(".bila-enhance .bila-dropdown-pop.open").forEach((pop) => {
      if (!pop.parentElement.contains(event.target)) closeDropdown(pop);
    });
  }, true);
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      document.querySelectorAll(".bila-enhance .bila-dropdown-pop.open").forEach(closeDropdown);
    }
  });
}

function openDropdown(pop, scrollActive) {
  pop.classList.remove("bila-up");
  pop.classList.add("open");
  const scroller = pop.closest(".settings_content");
  const dropRect = pop.parentElement.getBoundingClientRect();
  const scrollerRect = scroller ? scroller.getBoundingClientRect() : { top: 0, bottom: window.innerHeight };
  const bottom = Math.min(window.innerHeight, scrollerRect.bottom);
  const top = Math.max(0, scrollerRect.top);
  const height = Math.min(pop.offsetHeight, 290);
  if (bottom - dropRect.bottom < height && dropRect.top - top > bottom - dropRect.bottom) {
    pop.classList.add("bila-up");
  }
  if (scrollActive) {
    const opt = pop.querySelector(".is-active");
    if (opt) pop.scrollTop = opt.offsetTop - pop.clientHeight / 2 + opt.offsetHeight / 2;
  }
}

// A button trigger toggles the pop and shows label() in its first child; an <input> trigger
// (free text plus presets) opens on focus/click. Returns render(), which refreshes option
// texts, the active option and the label.
function dropdown(trigger, pop, values, { text, current, pick, label }) {
  const isInput = trigger.tagName === "INPUT";
  let rendered = null;
  const render = () => {
    const options = typeof values === "function" ? values() : values;
    if (!rendered || rendered.length !== options.length || options.some((value, index) => value !== rendered[index])) {
      rendered = options.slice();
      pop.innerHTML = "";
      for (const value of options) {
        const opt = document.createElement("div");
        opt.className = "dropdown_select--option cs_pointer";
        opt.__bilaValue = value;
        const title = document.createElement("div");
        title.className = "dropdown_select--option-title";
        opt.appendChild(title);
        opt.addEventListener("click", (event) => {
          event.stopPropagation();
          closeDropdown(pop);
          pick(value);
        });
        pop.appendChild(opt);
      }
    }
    const cur = current();
    for (const opt of pop.children) {
      opt.firstChild.textContent = text(opt.__bilaValue);
      opt.classList.toggle("is-active", opt.__bilaValue === cur);
    }
    if (label) trigger.firstElementChild.textContent = label();
  };
  const open = () => {
    render();
    openDropdown(pop, !isInput);
  };
  if (isInput) {
    trigger.addEventListener("focus", open);
    trigger.addEventListener("click", open);
  } else {
    trigger.addEventListener("click", (event) => {
      event.stopPropagation();
      if (pop.classList.contains("open")) closeDropdown(pop);
      else open();
    });
  }
  render();
  return render;
}

/* ------------------------------------------------------------------ custom controls */

// The font is not part of bilitweak.settings: it lives behind config/getSystemFont, so the
// panel re-reads it on build, on config/systemFontChange and on every settings sync.
const FONT = SETTINGS.find((entry) => kindOf(entry) === "font");

function refreshFont(sec) {
  const render = sec.__bilaRender[FONT.ui.el];
  const b = bridge();
  if (!render || !b) return;
  let current = null;
  try { current = b.callNativeSync("config/getSystemFont") || null; } catch (e) {}
  sec.__bilaFontId = current && current.id;
  sec.__bilaFontName = current && current.name;
  if (current && typeof current.dataFont === "string") state.expectedFontData = current.dataFont;
  render();
}

function populateFonts(sec) {
  if (sec.__bilaFonts) return;
  const b = bridge();
  if (!b) return;
  let fonts = [];
  try { fonts = b.callNativeSync("system/getFontsInfo") || []; } catch (e) { return; }
  if (!Array.isArray(fonts) || fonts.length === 0) return;
  sec.__bilaFonts = fonts.filter((f) => f && f.id);
  const el = FONT.ui.el;
  const byId = new Map(sec.__bilaFonts.map((font) => [font.id, font]));
  sec.__bilaRender[el] = dropdown(sec.querySelector('[data-bila="' + el + '-btn"]'), sec.querySelector('[data-bila="' + el + '-pop"]'),
    [...byId.keys()], {
      text: (id) => byId.get(id).name || id,
      current: () => sec.__bilaFontId,
      label: () => sec.__bilaFontName || "系统默认",
      pick: (id) => selectFont(sec, byId.get(id)),
    });
  refreshFont(sec);
}

async function selectFont(sec, font) {
  const b = bridge();
  if (!b) return;
  status(sec, FONT.group, "正在切换…");
  try {
    const result = await b.callNative("config/setSystemFont", font);
    if (result === false) throw new Error("font rejected");
    sec.__bilaFontId = font.id;
    sec.__bilaFontName = font.name || font.id;
    state.expectedFontData = font.dataFont || "";
    sec.__bilaRender[FONT.ui.el]();
    status(sec, FONT.group, "已切换：" + sec.__bilaFontName);
    applyConfiguredFont(true);
    applyFontVar();
  } catch (e) {
    status(sec, FONT.group, "切换失败");
  }
}

function bindCombo(sec, entry) {
  const input = sec.querySelector('[data-bila="' + entry.ui.el + '"]');
  const values = entry.ui.options.map((option) => option.value);
  const text = (value) => entry.ui.options.find((option) => option.value === value).label;
  dropdown(input, sec.querySelector('[data-bila="' + entry.ui.el + '-pop"]'), values, {
    text,
    current: () => input.value,
    pick: async (value) => {
      input.value = value;
      if (!await persist(sec, entry.group, { [entry.key]: value })) input.value = cfg[entry.key];
    },
  });
  // Size the combo to its longest text (placeholder or option), min 260px; the font dropdown matches it.
  requestAnimationFrame(() => {
    const ctx = document.createElement("canvas").getContext("2d");
    const style = getComputedStyle(input);
    ctx.font = style.fontSize + " " + style.fontFamily;
    const texts = values.map(text).concat(input.placeholder);
    const width = Math.max(260, Math.ceil(Math.max(...texts.map((t) => ctx.measureText(t).width))) + 42) + "px";
    input.closest(".bila-dropdown").style.width = width;
    const font = sec.querySelector('[data-bila="' + FONT.ui.el + '-btn"]');
    if (font) font.closest(".bila-dropdown").style.width = width;
  });
}

function sbServerText(sec, url) {
  const server = sbServers().find((item) => item.url === url);
  if (!server) return url.replace(/^https?:\/\//, "");
  let text = server.label + " - " + server.url.replace(/^https?:\/\//, "");
  const probe = sec.__bilaSbProbe && sec.__bilaSbProbe[server.url];
  if (probe) {
    if (probe.status === "ok" && probe.latency !== null) text += " · " + probe.latency + " ms";
    else text += " · " + ({ timeout: "超时", fail: "失败", format: "格式异常" }[probe.status] || "失败");
    if (sec.__bilaSbBest === server.url) text += " · 推荐";
  }
  return text;
}

function renderSbSource(sec) {
  const el = sec.querySelector('[data-bila="sb-server-source"]');
  if (!el) return;
  const info = sbServerInfo();
  el.textContent = "列表来源：" + info.source + "（" + info.servers.length + " 个节点）";
}

function bindServer(sec, entry) {
  const el = entry.ui.el;
  const render = sec.__bilaRender[el] = dropdown(sec.querySelector('[data-bila="' + el + '-btn"]'),
    sec.querySelector('[data-bila="' + el + '-pop"]'), () => sbServers().map((server) => server.url), {
      text: (url) => sbServerText(sec, url),
      current: () => currentServer().url,
      label: () => sbServerText(sec, currentServer().url),
      pick: async (url) => {
        await persist(sec, entry.group, { [entry.key]: url });
        render();
      },
    });
  sec.__bilaRender[el + "-source"] = () => renderSbSource(sec);
  renderSbSource(sec);
  const speed = sec.querySelector('[data-bila="' + el + '-speedtest"]');
  speed.addEventListener("click", async () => {
    speed.disabled = true;
    speed.textContent = "测速中…";
    status(sec, entry.group, "正在测速…");
    try {
      const results = await probeServers();
      sec.__bilaSbProbe = {};
      for (const result of results) sec.__bilaSbProbe[result.url] = result;
      const usable = results.filter((result) => result.status === "ok" && result.latency !== null)
        .sort((a, b) => a.latency - b.latency);
      sec.__bilaSbBest = usable[0] ? usable[0].url : "";
      render();
      status(sec, entry.group, usable[0] ? "测速完成，最快：" + usable[0].label : "测速完成，无可用节点");
    } catch (e) {
      status(sec, entry.group, "测速失败");
    } finally {
      speed.disabled = false;
      speed.textContent = "测速";
    }
  });
}

/* ------------------------------------------------------------------ markup */

function statusHtml(group) {
  return `<span class="b_text text3" data-bila-status="${group}"></span>`;
}

function saveHtml(group) {
  return `<button type="button" class="vui_button" data-bila-save="${group}">保存</button>`;
}

function checkboxHtml(attrs, label, extraClass) {
  return `<label role="checkbox" class="vui_checkbox vui_checkbox--large vui_checkbox--pink${extraClass || ""}">
  <span class="vui_checkbox--input">
    <input type="checkbox" class="vui_checkbox--input-original" ${attrs}>
    <span class="vui_checkbox--input-box"></span>
  </span>
  <span class="vui_checkbox--label">${label}</span>
</label>`;
}

function controlHtml(entry, prev, inlineSave) {
  const ui = entry.ui;
  const placeholder = ui.placeholder ? ` placeholder="${ui.placeholder}"` : "";
  switch (ui.kind) {
    case "check":
      return checkboxHtml(`data-bila="${ui.el}"`, ui.label, " mt_sm");
    case "textarea":
      return `<textarea class="vui_input text1" data-bila="${ui.el}" rows="${ui.rows || 3}"${placeholder}></textarea>`;
    case "lines":
    case "intLines":
      return `<div><p class="b_text text2">${ui.label}</p><textarea class="vui_input text1 mt_sm" data-bila="${ui.el}" rows="3"${placeholder}></textarea></div>`;
    case "number":
      return `<label class="b_text text2">${ui.label}<input type="text" class="vui_input text1" data-bila="${ui.el}" placeholder="0"></label>`;
    case "text": {
      const input = `<input type="text" class="vui_input text1${inlineSave ? "" : " mt_sm"}" data-bila="${ui.el}"${placeholder} style="width:240px;max-width:100%">`;
      return `<div class="bila-field"><p class="b_text text2">${ui.label}</p>${inlineSave
        ? `<div class="bila-inline mt_sm">${input}${saveHtml(entry.group)}${statusHtml(entry.group)}</div>` : input}</div>`;
    }
    case "combo":
      return `<div class="bila-field"><p class="b_text text2">${ui.label}</p><div class="bila-dropdown mt_sm"><input type="text" class="vui_input" data-bila="${ui.el}"${placeholder}>${ARROW}<div class="bila-dropdown-pop" data-bila="${ui.el}-pop"></div></div></div>`;
    case "font":
      return `<p class="b_text text2">${ui.label}</p><div class="bila-dropdown"><button type="button" class="vui_button dropdown_select--button mt_sm p_relative fs_4 text_ellipsis text_left" data-bila="${ui.el}-btn"><span data-bila="${ui.el}-label">系统默认</span>${ARROW}</button><div class="bila-dropdown-pop" data-bila="${ui.el}-pop"></div></div>`;
    case "server":
      return `<div class="bila-key-row bila-sb-server-row mt_sm"><span class="b_text bila-key-label">${ui.label}</span><div class="bila-dropdown" title="点击选项立即保存"><button type="button" class="vui_button dropdown_select--button p_relative fs_4 text_ellipsis text_left" data-bila="${ui.el}-btn"><span data-bila="${ui.el}-label"></span>${ARROW}</button><div class="bila-dropdown-pop" data-bila="${ui.el}-pop"></div></div><button type="button" class="vui_button" data-bila="${ui.el}-speedtest">测速</button></div><p class="b_text text3 mt_sm" data-bila="sb-server-source"></p>`;
    case "group": {
      // consecutive checkbox rows stack without a gap, like the toggle grid
      const gap = prev && kindOf(prev) === "group" ? "" : " mt_sm";
      const options = entry.options.map((option) => checkboxHtml(`${ui.attr}="${option.value}"`, option.label)).join("");
      return `<div class="bila-key-row${gap}"><span class="b_text bila-key-label">${ui.label}</span><span class="bila-key-options">${options}</span></div>`;
    }
  }
  return "";
}

// consecutive controls of these kinds share one layout container
const RUNS = { lines: "bila-block-grid", intLines: "bila-block-grid", number: "bila-number-row mt_sm", text: "bila-basic-row mt_md", combo: "bila-basic-row mt_md" };

// A group gets a save button as soon as it holds a SAVED_KINDS control: after its last text
// field when GROUPS asks for "inline" and one exists, otherwise in the title.
function savePlacement(group) {
  const controls = SETTINGS.filter((entry) => entry.group === group.id && SAVED_KINDS.indexOf(kindOf(entry)) !== -1);
  if (!controls.length) return null;
  const lastText = group.save === "inline" ? controls.filter((entry) => kindOf(entry) === "text").pop() : null;
  return lastText ? { inline: lastText } : { title: true };
}

function groupHtml(group) {
  const entries = SETTINGS.filter((entry) => entry.group === group.id && entry.ui);
  const toggles = entries.filter((entry) => entry.ui === "toggle");
  const controls = entries.filter((entry) => entry.ui !== "toggle");
  const save = savePlacement(group);
  const lastText = save && save.inline;
  let html = toggles.length ? `<div class="bila-toggle-grid">${toggles.map((entry) =>
    checkboxHtml(`data-bila-toggle="${entry.key}"`, entry.label + (entry.hint ? ` <span class="bila-hint">${entry.hint}</span>` : ""))).join("")}</div>` : "";
  for (let i = 0; i < controls.length;) {
    const run = RUNS[controls[i].ui.kind];
    let j = i + 1;
    while (run && j < controls.length && RUNS[controls[j].ui.kind] === run) j++;
    const items = controls.slice(i, j);
    const body = items.map((entry, k) => controlHtml(entry, k ? items[k - 1] : controls[i - 1], entry === lastText)).join("");
    html += run ? `<div class="${run}">${body}</div>` : body;
    html += items.filter((entry) => entry.ui.note).map((entry) => `<p class="b_text text3 bila-cdn-hint">${entry.ui.note}</p>`).join("");
    i = j;
  }
  const title = group.title + (group.hint ? `<span class="bila-hint">${group.hint}</span>` : "") +
    (save && save.title ? `<span class="bila-group-actions bila-title-actions">${statusHtml(group.id)}${saveHtml(group.id)}</span>`
      : save ? "" : statusHtml(group.id));
  return `<div class="mt_md" data-bila-group="${group.id}"><p class="b_text text1 bila-group-title">${title}</p><div class="bila-group-content mt_sm">${html}</div></div>`;
}

/* ------------------------------------------------------------------ build / sync */

function readControl(entry, input) {
  switch (entry.ui.kind) {
    case "text":
    case "combo":
    case "textarea":
      return entry.trim ? input.value.trim() : input.value;
    case "lines":
      return input.value.split(/\r?\n/).map((s) => s.trim()).filter((s) => s);
    case "intLines":
      return input.value.split(/\r?\n/).map((s) => parseInt(s.trim(), 10)).filter((n) => Number.isInteger(n) && n > 0);
    case "number":
      return Math.max(0, parseInt(input.value, 10) || 0);
  }
}

function buildEnhanceSection() {
  const sec = document.createElement("div");
  sec.className = "settings_content--item bila-enhance";
  sec.__bilaRender = {};
  sec.__bilaDirty = new Set();
  sec.innerHTML = `<h4 class="b_text mt_0 bila-enhance-title">增强设置
<a class="bila-project-link" href="https://github.com/moeskia/BiliTweak" target="_blank" rel="noopener noreferrer"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true"><path d="M12 .297C5.37.297 0 5.67 0 12.297c0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.043-1.61-4.043-1.61-.546-1.387-1.333-1.756-1.333-1.756-1.09-.745.083-.73.083-.73 1.205.085 1.838 1.237 1.838 1.237 1.07 1.835 2.807 1.305 3.492.998.108-.776.418-1.305.762-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.467-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23a11.51 11.51 0 0 1 3-.404c1.02.005 2.045.138 3 .404 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12"/></svg><span>BiliTweak</span></a></h4>${GROUPS.map(groupHtml).join("")}`;
  const resize = () => sec.classList.toggle("bila-narrow", sec.clientWidth < 640);
  if (typeof ResizeObserver === "function") new ResizeObserver(resize).observe(sec);
  resize();

  sec.querySelector(".bila-project-link").addEventListener("click", async (event) => {
    event.preventDefault();
    event.stopPropagation();
    try {
      await bridge().callNative("window/openInBrowser", "https://github.com/moeskia/BiliTweak");
    } catch (e) {
      console.warn("[BiliTweak] open project link failed:", e);
    }
  });

  sec.addEventListener("input", (event) => {
    const entry = SETTINGS.find((item) => item.ui && item.ui.el === event.target.dataset.bila && SAVED_KINDS.includes(kindOf(item)));
    if (entry) sec.__bilaDirty.add(entry.key);
  });

  // Client stylesheet draws checked state via label class, not input:checked
  sec.addEventListener("change", async (event) => {
    const input = event.target;
    if (input.type !== "checkbox") return;
    const label = input.closest("label.vui_checkbox");
    if (label) label.classList.toggle("vui_checkbox--checked", input.checked);
    const entry = SETTINGS.find((item) => item.ui === "toggle" && item.key === input.dataset.bilaToggle
      || item.ui && item.ui.kind === "check" && item.ui.el === input.dataset.bila
      || item.ui && item.ui.kind === "group" && input.hasAttribute(item.ui.attr));
    if (!entry) return;
    const value = entry.ui.kind === "group"
      ? [...sec.querySelectorAll("[" + entry.ui.attr + "]")].filter((el) => el.checked).map((el) => el.getAttribute(entry.ui.attr))
      : input.checked;
    if (!await persist(sec, entry.group, { [entry.key]: value })) {
      if (entry.ui.kind === "group") syncEnhanceSection(sec);
      else input.checked = !!cfg[entry.key];
      if (label) label.classList.toggle("vui_checkbox--checked", input.checked);
    }
  });

  for (const entry of SETTINGS) {
    if (kindOf(entry) === "combo") bindCombo(sec, entry);
    if (kindOf(entry) === "server") bindServer(sec, entry);
  }

  for (const group of GROUPS.filter(savePlacement)) {
    const save = async () => {
      if (!bridge()) return;
      status(sec, group.id, "保存中…");
      const payload = {};
      for (const entry of SETTINGS) {
        if (entry.group !== group.id || SAVED_KINDS.indexOf(kindOf(entry)) === -1) continue;
        payload[entry.key] = readControl(entry, sec.querySelector('[data-bila="' + entry.ui.el + '"]'));
      }
      if (await persist(sec, group.id, payload)) applyVersion();
    };
    sec.querySelector('[data-bila-save="' + group.id + '"]').addEventListener("click", save);
    sec.querySelectorAll('[data-bila-group="' + group.id + '"] input[type="text"]').forEach((input) => {
      input.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          save();
        }
      });
    });
  }

  return sec;
}

function syncEnhanceSection(sec) {
  try {
    for (const entry of SETTINGS) {
      const ui = entry.ui;
      const kind = kindOf(entry);
      if (!kind) continue;
      const value = cfg[entry.key];
      const input = kind === "toggle" ? sec.querySelector('[data-bila-toggle="' + entry.key + '"]')
        : ui.el ? sec.querySelector('[data-bila="' + ui.el + '"]') : null;
      if (SAVED_KINDS.includes(kind) && (sec.__bilaDirty.has(entry.key) || input === document.activeElement)) continue;
      switch (kind) {
        case "toggle":
          if (input) input.checked = value !== false;
          break;
        case "check":
          input.checked = !!value;
          break;
        case "text":
        case "combo":
        case "textarea":
          input.value = value || "";
          break;
        case "lines":
        case "intLines":
          input.value = (value || []).join("\n");
          break;
        case "number":
          input.value = value || 0;
          break;
        case "group":
          sec.querySelectorAll("[" + ui.attr + "]").forEach((el) => {
            el.checked = (value || []).indexOf(el.getAttribute(ui.attr)) !== -1;
          });
          break;
        case "server":
          sec.__bilaRender[ui.el]();
          if (sec.__bilaRender[ui.el + "-source"]) sec.__bilaRender[ui.el + "-source"]();
          break;
        case "font":
          refreshFont(sec);
          break;
      }
    }
    const sponsor = sec.querySelector('[data-bila-group="sponsor"]');
    if (sponsor) sponsor.classList.toggle("bila-sb-off", !cfg.sponsorBlock);
    // Sync checked class to match input state
    sec.querySelectorAll('input[type="checkbox"]').forEach((input) => {
      const label = input.closest("label.vui_checkbox");
      if (label) label.classList.toggle("vui_checkbox--checked", input.checked);
    });
  } catch (e) {}
}

function removeNativeFontBlock() {
  try {
    const theme = document.querySelector(".theme-item");
    if (!theme) return;
    const p = Array.prototype.find.call(theme.querySelectorAll("p"), (el) =>
      (el.textContent || "").trim().indexOf("字体选择") === 0
    );
    if (!p) return;
    const block = p.closest(".mt_md");
    if (block) block.style.display = "none";
  } catch (e) {}
}

function enforceSettingsActive() {
  try {
    const sec = document.querySelector(".bila-enhance");
    const nav = document.querySelector("nav.settings_catalog");
    const btn = nav && nav.querySelector(".bila-enhance-nav");
    const scroller = document.querySelector(".settings_content");
    const theme = document.querySelector(".theme-item");
    if (!sec || !nav || !btn || !scroller || !theme) return;
    const ours = scroller.scrollTop + 80 < theme.offsetTop;
    if (ours) {
      nav.classList.add("bila-ours-active");
      if (!btn.classList.contains("active")) btn.classList.add("active");
    } else {
      nav.classList.remove("bila-ours-active");
      btn.classList.remove("active");
    }
  } catch (e) {}
}
function ensureSettings() {
  if (location.hash.indexOf("/page/settings") === -1) return;
  const padding = document.querySelector(".settings_content--padding");
  if (!padding) return;

  let sec = padding.querySelector(".bila-enhance");
  if (!sec) {
    sec = buildEnhanceSection();
    readCfg();
    syncEnhanceSection(sec);
  }

  const login = padding.querySelector(".settings_content--item.login-item");
  if (login && login.parentElement === padding) {
    const prev = sec.previousElementSibling;
    // compare by class, not identity: Vue may recreate the login node, and moving
    // the section then would cancel an in-flight smooth scroll.
    if (!prev || !prev.classList.contains("login-item")) padding.insertBefore(sec, login.nextSibling);
  } else if (sec.parentElement !== padding || sec !== padding.firstElementChild) {
    padding.insertBefore(sec, padding.firstElementChild);
  }

  populateFonts(sec);

  const nav = document.querySelector("nav.settings_catalog");
  if (nav && !nav.querySelector(".bila-enhance-nav")) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "settings_catalog--item text_ellipsis bila-enhance-nav";
    btn.textContent = "增强设置";
    btn.addEventListener("click", () => {
      try {
        const scroller = document.querySelector(".settings_content");
        if (scroller) scroller.scrollTo({ top: Math.max(sec.offsetTop - 60, 0), behavior: "smooth" });
        setTimeout(enforceSettingsActive, 30);
      } catch (e) {}
    });
    nav.insertBefore(btn, nav.firstElementChild);
    nav.addEventListener("click", () => setTimeout(enforceSettingsActive, 0), true);
    // The native "常规设置" anchor points at .login-item (the personal-info block),
    // which is already at scrollTop 0; with 增强设置 inserted above it the click looks
    // like a no-op. Re-anchor it to the actual 常规设置 heading.
    nav.addEventListener("click", (event) => {
      const item = event.target && event.target.closest && event.target.closest(".settings_catalog--item");
      if (!item || item.classList.contains("bila-enhance-nav")) return;
      if ((item.textContent || "").trim() !== "常规设置") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      const scroller = document.querySelector(".settings_content");
      const theme = document.querySelector(".theme-item");
      if (scroller && theme) {
        scroller.scrollTo({ top: Math.max(theme.offsetTop - 60, 0), behavior: "smooth" });
      }
      setTimeout(enforceSettingsActive, 120);
      setTimeout(enforceSettingsActive, 400);
    }, true);
    const scroller = document.querySelector(".settings_content");
    if (scroller) scroller.addEventListener("scroll", () => { state.scrollQuietUntil = Date.now() + 700; setTimeout(enforceSettingsActive, 0); }, true);
  }
}


module.exports = { install, ensureSettings, enforceSettingsActive, removeNativeFontBlock, syncEnhanceSection };

    },
    // ---- module: share
    "share": function (module, exports, require) {
"use strict";

// ---------------------------------------------------------------- share links

const { cfg } = require("./config");

const SHARE_PARAMS = [
  "share_medium", "share_source", "bbid", "ts", "spm_id_from", "vd_source",
  "from_spmid", "unique_k", "share_plat", "share_session_id", "share_tag",
  "share_from", "buvid", "up_id", "timestamp", "mid", "plat_id", "is_story_h5",
];

function cleanUrl(text) {
  if (typeof text !== "string") return text;
  return text.replace(/https?:\/\/[^\s<>"'\u0080-￿]+/gi, (raw) => {
    let url;
    try {
      url = new URL(raw);
    } catch (e) {
      return raw;
    }
    const host = url.hostname.toLowerCase();
    if (host !== "bilibili.com" && !host.endsWith(".bilibili.com") &&
        host !== "b23.tv" && host !== "bili2233.cn") return raw;
    let changed = false;
    for (const key of SHARE_PARAMS) {
      if (url.searchParams.has(key)) {
        url.searchParams.delete(key);
        changed = true;
      }
    }
    return changed ? url.toString() : raw;
  });
}

function install() {
  document.addEventListener("copy", (e) => {
    if (!cfg.cleanShareLinks || !e.clipboardData) return;
    const active = document.activeElement;
    const input = active && (active.tagName === "INPUT" || active.tagName === "TEXTAREA") &&
      typeof active.selectionStart === "number" && typeof active.selectionEnd === "number";
    const text = input ? active.value.substring(active.selectionStart, active.selectionEnd) : String(getSelection());
    const cleaned = cleanUrl(text);
    if (cleaned !== text) {
      e.clipboardData.setData("text/plain", cleaned);
      e.preventDefault();
    }
  }, true);

  try {
    const origWriteText = navigator.clipboard && navigator.clipboard.writeText;
    if (typeof origWriteText === "function") {
      navigator.clipboard.writeText = function (text) {
        if (!cfg.cleanShareLinks) return origWriteText.apply(this, arguments);
        return origWriteText.call(this, cleanUrl(text));
      };
    }
  } catch (e) {}
}

module.exports = { install };

    },
    // ---- module: sponsorblock
    "sponsorblock": function (module, exports, require) {
"use strict";

// ---------------------------------------------------------------- 空降助手（BilibiliSponsorBlock）

const { cfg, state: cfgState, readCfg } = require("./config");
const { SB_SERVERS, SB_CATEGORIES } = require("../shared/settings-schema");

const REQUEST_TIMEOUT = 8000;
const PROBE_TIMEOUT = 4000;

const state = {
  installed: false,
  active: false,
  server: "",
  bvid: "",
  cid: "",
  key: "",
  raw: null,
  loaded: false,
  segments: [],
  handled: new Set(),
  noticed: new Set(),
  video: null,
  listener: null,
  mute: null,
  mutedUuid: "",
  notice: null,
  noticeTimer: 0,
  skipBtn: null,
  skipBtnUuid: "",
  markerSig: "",
  requestId: 0,
  requesting: false,
  attempts: 0,
  retryAt: 0,
};

const cache = new Map();

let serverInfo = null;

function fallbackInfo() {
  return { servers: SB_SERVERS, source: "内置列表" };
}

// 校验 IPC 返回的 { servers, source }；无效时回退内置列表且不缓存，保留下次重试
function sbServerInfo() {
  if (!serverInfo) {
    try {
      const b = window.biliBridgePc || (window.parent !== window && window.parent.biliBridgePc);
      const v = b && b.callNativeSync("store/getData", "bilitweak.sbServers");
      if (v && Array.isArray(v.servers)) {
        const items = v.servers.filter((s) => s && typeof s.url === "string" && typeof s.label === "string");
        if (items.length) serverInfo = { servers: items, source: typeof v.source === "string" ? v.source : "内置列表" };
      }
    } catch (e) {}
  }
  return serverInfo || fallbackInfo();
}

function sbServers() {
  return sbServerInfo().servers;
}

// 存储值不在当前列表中（节点下线）时按首项处理
function currentServer() {
  const list = sbServers();
  return list.find((s) => s.url === cfg.sbServer) || list[0];
}

function sbServerUrl() {
  return currentServer().url;
}

function categoryName(category) {
  const item = SB_CATEGORIES.find((option) => option.value === category);
  return item ? item.label : category;
}

function formatTime(seconds) {
  const total = Math.max(0, Math.floor(seconds));
  return Math.floor(total / 60) + ":" + String(total % 60).padStart(2, "0");
}

function playerContainer() {
  return document.querySelector(".bpx-player-container") ||
    document.querySelector(".app_video--player") || document.body;
}

function currentIds() {
  const params = new URLSearchParams(location.search);
  let bvid = params.get("bvid") || "";
  let cid = params.get("cid") || "";
  try {
    const manifest = window.biliPlayer && typeof window.biliPlayer.getManifest === "function"
      ? window.biliPlayer.getManifest() : null;
    if (manifest) {
      if (manifest.bvid) bvid = manifest.bvid;
      if (manifest.cid) cid = String(manifest.cid);
    }
  } catch (e) {}
  if (!bvid) {
    const el = document.querySelector(".app_video--detail-bvid .bvid");
    const match = el && (el.textContent || "").match(/BV[0-9A-Za-z]{10}/);
    if (match) bvid = match[0];
  }
  return { bvid, cid };
}

function hashPrefix(text) {
  if (!window.crypto || !crypto.subtle) return Promise.resolve("");
  return crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)).then((buf) => {
    const bytes = new Uint8Array(buf);
    let hex = "";
    for (const b of bytes) hex += (b < 16 ? "0" : "") + b.toString(16);
    return hex.slice(0, 4);
  });
}

// 超时覆盖响应体读取，避免慢速流把调用方一直挂住。
async function fetchWithTimeout(url, ms, handler) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    const res = await fetch(url, { cache: "no-store", mode: "cors", signal: controller.signal });
    return handler ? await handler(res) : res;
  } finally {
    clearTimeout(timer);
  }
}

/* ------------------------------------------------------------------ 片段数据 */

function applyFiltered() {
  const raw = Array.isArray(state.raw) ? state.raw : [];
  state.segments = raw.filter((segment) => {
    if (!segment || !Array.isArray(segment.segment) || segment.segment.length < 2) return false;
    const [start, end] = segment.segment;
    if (typeof start !== "number" || typeof end !== "number") return false;
    // full 片段为 [0,0]，poi 为 [t,t]；其余必须是有效区间
    if (segment.actionType !== "full" && (segment.actionType === "poi" ? end < start : end <= start)) return false;
    return !segment.cid || String(segment.cid) === String(state.cid);
  }).sort((a, b) => a.segment[0] - b.segment[0]);
  state.markerSig = "";
}

function requestSegments() {
  const requestId = ++state.requestId;
  const bvid = state.bvid;
  const server = state.server;
  state.requesting = true;
  state.attempts++;
  return hashPrefix(bvid).then((prefix) => {
    if (!prefix) throw new Error("hash unavailable");
    return fetchWithTimeout(server + "/api/skipSegments/" + prefix, REQUEST_TIMEOUT, (res) => {
      if (!res.ok) throw new Error("http " + res.status);
      return res.json();
    });
  }).then((json) => {
    if (requestId !== state.requestId || bvid !== state.bvid || server !== state.server) return;
    if (!Array.isArray(json)) throw new Error("unexpected payload");
    const item = json.find((entry) => entry && entry.videoID === bvid);
    const segments = item && Array.isArray(item.segments) ? item.segments : [];
    cache.set(server + "|" + bvid, segments);
    state.raw = segments;
    state.loaded = true;
    applyFiltered();
    updateMarkers();
  }).catch(() => {
    if (requestId === state.requestId) state.retryAt = Date.now() + 2000 * 2 ** (state.attempts - 1);
  }).finally(() => {
    if (requestId === state.requestId) state.requesting = false;
  });
}

/* ------------------------------------------------------------------ 静音 */

function muteVideo() {
  if (state.mute || !state.video) return;
  state.mute = { muted: state.video.muted };
  state.video.muted = true;
}

function restoreMute() {
  if (!state.mute) return;
  try {
    if (state.video) state.video.muted = state.mute.muted;
  } catch (e) {}
  state.mute = null;
  state.mutedUuid = "";
}

/* ------------------------------------------------------------------ 提示与按钮 */

function removeNotice() {
  clearTimeout(state.noticeTimer);
  state.noticeTimer = 0;
  if (state.notice) {
    state.notice.remove();
    state.notice = null;
  }
}

function showNotice(text, undoStart) {
  try {
    removeNotice();
    const notice = document.createElement("div");
    notice.className = "bila-sb-notice";
    const label = document.createElement("span");
    label.textContent = text;
    notice.appendChild(label);
    if (typeof undoStart === "number") {
      const undo = document.createElement("button");
      undo.type = "button";
      undo.className = "bila-sb-undo";
      undo.textContent = "撤销";
      undo.addEventListener("click", () => {
        if (state.video) state.video.currentTime = undoStart;
        removeNotice();
      });
      notice.appendChild(undo);
    }
    playerContainer().appendChild(notice);
    state.notice = notice;
    state.noticeTimer = setTimeout(() => {
      notice.style.opacity = "0";
      state.noticeTimer = setTimeout(removeNotice, 300);
    }, 4000);
  } catch (e) {}
}

function showSkipNotice(segment) {
  const [start, end] = segment.segment;
  showNotice("已跳过 " + categoryName(segment.category) + " (" + formatTime(start) + "-" + formatTime(end) + ")", start);
}

function removeSkipButton() {
  if (state.skipBtn) {
    state.skipBtn.remove();
    state.skipBtn = null;
    state.skipBtnUuid = "";
  }
}

function showSkipButton(segment) {
  if (state.skipBtn && state.skipBtnUuid === segment.UUID) return;
  removeSkipButton();
  try {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "bila-sb-skip";
    button.textContent = "跳过当前片段";
    button.addEventListener("click", () => {
      try { if (state.video) state.video.currentTime = segment.segment[1]; } catch (e) {}
      state.handled.add(segment.UUID);
      showSkipNotice(segment);
      removeSkipButton();
    });
    playerContainer().appendChild(button);
    state.skipBtn = button;
    state.skipBtnUuid = segment.UUID;
  } catch (e) {}
}

/* ------------------------------------------------------------------ 进度条标注 */

function markerHosts() {
  return [
    document.querySelector(".bpx-player-progress"),
    document.querySelector(".bpx-player-shadow-progress-area"),
  ].filter(Boolean);
}

function clearMarkers() {
  document.querySelectorAll(".bila-sb-marker-wrap").forEach((el) => el.remove());
  state.markerSig = "";
}

function updateMarkers() {
  if (!cfg.sponsorBlock || !state.segments.length || !state.video) {
    clearMarkers();
    return;
  }
  const duration = state.video.duration;
  if (!duration || !Number.isFinite(duration)) return;
  const hosts = markerHosts();
  if (!hosts.length) return;
  const sig = duration.toFixed(3) + "|" + state.segments.map((segment) =>
    segment.UUID + ":" + segment.category + ":" + segment.segment.join(",")).join(";");
  if (sig === state.markerSig && hosts.every((host) => host.querySelector(".bila-sb-marker-wrap"))) return;
  clearMarkers();
  for (const host of hosts) {
    const wrap = document.createElement("div");
    wrap.className = "bila-sb-marker-wrap";
    for (const segment of state.segments) {
      if (segment.actionType === "full") continue;
      const [start, end] = segment.segment;
      const block = document.createElement("div");
      block.className = "bila-sb-marker";
      block.style.left = (start / duration) * 100 + "%";
      block.style.width = segment.actionType === "poi" ? "4px" : ((end - start) / duration) * 100 + "%";
      block.style.background = "var(--sb-category-" + segment.category + ", #808080)";
      block.title = categoryName(segment.category) + " (" + formatTime(start) + "-" + formatTime(end) + ")";
      wrap.appendChild(block);
    }
    host.appendChild(wrap);
  }
  state.markerSig = sig;
}

/* ------------------------------------------------------------------ 时间轴处理 */

function doSkip(segment) {
  try {
    if (state.video) state.video.currentTime = segment.segment[1];
  } catch (e) {}
  state.handled.add(segment.UUID);
  showSkipNotice(segment);
  removeSkipButton();
}

function onTimeUpdate() {
  try {
    if (!cfg.sponsorBlock || !state.video || !state.segments.length) return;
    const time = state.video.currentTime;
    for (const item of state.segments) {
      if (item.actionType !== "full" || cfg.sbCategories.indexOf(item.category) === -1 || state.noticed.has("full|" + item.UUID)) continue;
      state.noticed.add("full|" + item.UUID);
      showNotice("本视频整体为" + categoryName(item.category) + "内容");
    }
    let segment = null;
    for (const item of state.segments) {
      if (item.actionType === "full" || item.actionType === "poi") continue;
      // 回到片段之前才允许再次自动跳；撤销跳回的是片段起点，不会触发
      if (time < item.segment[0] - 0.3) state.handled.delete(item.UUID);
      if (cfg.sbCategories.indexOf(item.category) === -1) continue;
      if (time >= item.segment[0] && time < item.segment[1]) {
        segment = item;
        break;
      }
    }
    if (state.mute && (!segment || segment.actionType !== "mute" || segment.UUID !== state.mutedUuid)) {
      restoreMute();
    }
    if (!segment) {
      removeSkipButton();
      return;
    }
    const action = segment.actionType || "skip";
    const [start, end] = segment.segment;
    if (action === "skip") {
      if (state.handled.has(segment.UUID)) {
        removeSkipButton();
        return;
      }
      if (time < start + 1) {
        doSkip(segment);
      } else {
        showSkipButton(segment);
      }
    } else if (action === "mute") {
      removeSkipButton();
      if (!state.mute) {
        muteVideo();
        state.mutedUuid = segment.UUID;
        if (!state.noticed.has("mute|" + segment.UUID)) {
          state.noticed.add("mute|" + segment.UUID);
          showNotice("已静音 " + categoryName(segment.category) + " (" + formatTime(start) + "-" + formatTime(end) + ")");
        }
      }
    } else {
      removeSkipButton();
    }
  } catch (e) {}
}

function bindVideo() {
  const video = document.querySelector("video");
  if (!video || video === state.video) return;
  try {
    if (state.video && state.listener) state.video.removeEventListener("timeupdate", state.listener);
    restoreMute();
  } catch (e) {}
  state.video = video;
  state.listener = onTimeUpdate;
  video.addEventListener("timeupdate", state.listener);
}

/* ------------------------------------------------------------------ 生命周期 */

function removePlayerUi() {
  restoreMute();
  removeNotice();
  removeSkipButton();
  clearMarkers();
}

function teardown() {
  state.requestId++;
  state.active = false;
  state.key = "";
  state.bvid = "";
  state.cid = "";
  state.server = "";
  state.raw = null;
  state.loaded = false;
  state.requesting = false;
  state.attempts = 0;
  state.retryAt = 0;
  state.segments = [];
  state.handled.clear();
  state.noticed.clear();
  removePlayerUi();
}

function changeVideo(bvid, cid) {
  state.requestId++;
  state.requesting = false;
  state.attempts = 0;
  state.retryAt = 0;
  state.key = bvid + "|" + cid;
  state.bvid = bvid;
  state.cid = cid;
  state.handled.clear();
  state.noticed.clear();
  removePlayerUi();
  const cached = cache.get(state.server + "|" + bvid);
  state.raw = cached || null;
  state.loaded = !!cached;
  applyFiltered();
  updateMarkers();
  if (!state.loaded) requestSegments();
}

function sync() {
  try {
    if (location.pathname !== "/player.html") return;
    if (!cfgState.cfgLoaded) readCfg();
    if (!cfg.sponsorBlock) {
      if (state.active) teardown();
      return;
    }
    state.active = true;
    const server = sbServerUrl();
    if (state.server && state.server !== server) {
      state.key = "";
      state.raw = null;
      state.loaded = false;
      state.segments = [];
      state.handled.clear();
      state.noticed.clear();
      removePlayerUi();
    }
    state.server = server;
    const ids = currentIds();
    if (!ids.bvid) return;
    const key = ids.bvid + "|" + ids.cid;
    if (key !== state.key) changeVideo(ids.bvid, ids.cid);
    else if (!state.loaded && !state.requesting && state.attempts < 3 && Date.now() >= state.retryAt) requestSegments();
    bindVideo();
    updateMarkers();
  } catch (e) {}
}

function onSettingsChange(channel) {
  if (channel === "bilitweak/sbServersChange") serverInfo = null;
  if (!cfg.sponsorBlock) {
    teardown();
    return;
  }
  sync();
  onTimeUpdate();
}

function install() {
  if (state.installed || location.pathname !== "/player.html") return;
  state.installed = true;
  sync();
  setInterval(sync, 900);
}

/* ------------------------------------------------------------------ 服务器测速 */

async function probeServers() {
  const results = [];
  await Promise.all(sbServers().map(async (server) => {
    const result = { url: server.url, label: server.label, latency: null, status: "ok" };
    try {
      const ready = await fetchWithTimeout(server.url + "/api/ready", PROBE_TIMEOUT, (res) => res.ok);
      if (!ready) {
        result.status = "fail";
        results.push(result);
        return;
      }
      const started = performance.now();
      const probe = await fetchWithTimeout(server.url + "/api/skipSegments/0000", PROBE_TIMEOUT, async (res) => {
        if (!res.ok) return { status: "fail" };
        const latency = Math.round(performance.now() - started);
        let json;
        try {
          json = await res.json();
        } catch (e) {
          return { status: "format" };
        }
        const valid = Array.isArray(json) && json.every((item) =>
          item && typeof item.videoID === "string" && Array.isArray(item.segments));
        return valid ? { status: "ok", latency } : { status: "format" };
      });
      result.status = probe.status;
      result.latency = probe.latency ?? null;
    } catch (e) {
      result.status = e && e.name === "AbortError" ? "timeout" : "fail";
    }
    results.push(result);
  }));
  return results;
}

module.exports = { install, onSettingsChange, probeServers, sbServers, sbServerInfo, currentServer };

    },
    // ---- module: styles
    "styles": function (module, exports, require) {
"use strict";
const { cfg, bridge } = require("./config");


/* ------------------------------------------------------------------ styles */

const CSS_BASE = `
html[data-font^="sysfont_"] body,
html[data-font^="sysfont_"] .font_regular,
html[data-font^="sysfont_"] .font_medium,
html[data-font^="sysfont_"] input,
html[data-font^="sysfont_"] textarea,
html[data-font^="sysfont_"] button,
html[data-font^="sysfont_"] select{font-family:var(--bila-sysfont)!important}
.v_gallery .v_gallery--screen--pic[data-bila-image-tools]{transform:translate3d(-50%,-50%,0) var(--bila-image-transform,translate(0,0) rotate(0) scale(1))!important;transform-origin:center!important;transition:none!important;cursor:grab!important}
.v_gallery .v_gallery--screen--pic[data-bila-dragging]{cursor:grabbing!important}
.v_gallery .bila-comment-image-tools{position:absolute;left:50%;display:flex;align-items:center;gap:8px;max-width:calc(100% - 24px);padding:8px 10px;border:1px solid rgba(255,255,255,.18);border-radius:10px;background:rgba(24,24,28,.82);backdrop-filter:blur(12px);color:#fff;font:inherit;box-shadow:0 2px 12px rgba(0,0,0,.25);z-index:974;user-select:none;transform:translateX(-50%)}
.v_gallery .bila-comment-image-tools[hidden]{display:none!important}
.v_gallery .bila-comment-image-tools button{min-width:34px;height:32px;padding:0 9px;border:0;border-radius:6px;background:rgba(255,255,255,.12);color:inherit;font:inherit;font-weight:600;cursor:pointer}
.v_gallery .bila-comment-image-tools button:disabled{opacity:.5;cursor:default}
.v_gallery .bila-comment-image-tools button:enabled:hover{background:rgba(255,255,255,.22)}
.bila-enhance .bila-dropdown{position:relative;display:block;width:240px;max-width:100%}
.bila-enhance .bila-dropdown:has([data-bila="cdn-host"]){width:260px;max-width:100%}
.bila-enhance .bila-dropdown input[data-bila="cdn-host"]{width:100%;box-sizing:border-box;padding:0 30px 0 10px;color:var(--text2);text-overflow:ellipsis}
.bila-enhance .bila-dropdown>svg.dropdown_select--button--icon{right:11px;top:9px;pointer-events:none;color:var(--text2)}
.bila-enhance .bila-dropdown .dropdown_select--button{width:100%}
.bila-enhance .bila-dropdown:has([data-bila="font-btn"]){width:260px}
.bila-enhance .bila-dropdown:has([data-bila="font-btn"]) .dropdown_select--button{width:100%}
.bila-enhance .bila-dropdown-pop{display:none;position:absolute;left:0;top:calc(100% + 4px);width:100%;box-sizing:border-box;max-height:290px;overflow-y:auto;background:var(--bg2,#fff);border:1px solid var(--line_regular,#e3e5e7);border-radius:8px;box-shadow:0 0 30px rgba(0,0,0,.1);padding:8px 0;z-index:50}
.bila-enhance .bila-dropdown-pop.open{display:block}
.bila-enhance .bila-dropdown-pop.bila-up{top:auto;bottom:calc(100% + 4px)}
.bila-enhance .bila-dropdown-pop .dropdown_select--option{padding:8px 16px;cursor:pointer}
.bila-enhance .bila-dropdown-pop .dropdown_select--option:hover{background:rgba(128,128,128,.08)}
.bila-enhance .bila-dropdown-pop .dropdown_select--option.is-active{background-color:var(--graph_bg_thick)}
nav.settings_catalog.bila-ours-active .settings_catalog--item.active:not(.bila-enhance-nav){color:var(--text2,#61666d)!important;font-weight:400!important}
nav.settings_catalog.bila-ours-active .settings_catalog--item.active:not(.bila-enhance-nav)::before{display:none!important}
.bila-enhance label.vui_checkbox{display:flex;width:fit-content;align-items:flex-start}
.bila-enhance label.vui_checkbox .vui_checkbox--input{margin-top:4px}
.bila-enhance textarea.vui_input{display:block;font-family:inherit;font-size:14px;width:100%;box-sizing:border-box;resize:none;height:auto!important;min-height:72px;padding:8px 12px;line-height:18px}
html[data-font^="sysfont_"] .bila-enhance textarea[data-bila="custom-css"],
.bila-enhance textarea[data-bila="custom-css"]{font-family:Consolas,monospace!important;font-size:12px;min-height:106px}
.bila-enhance .bila-group-title{font-weight:600;color:var(--text1)}
.bila-enhance .bila-group-title .b_text,.bila-enhance .bila-group-title .bila-hint{font-weight:400}
.bila-enhance .bila-group-title .bila-hint{margin-left:8px}
.bila-enhance .bila-sb-off .bila-key-row{opacity:.45}
.bila-enhance .bila-group-title [data-bila-status]:empty{display:none}
.bila-enhance .bila-group-content{font-size:0;display:flow-root}
.bila-enhance [data-bila-group]+[data-bila-group]{border-top:1px solid var(--line_light);padding-top:15px}
.bila-enhance .bila-group-content>.mt_sm{margin-top:5px}
.bila-enhance .bila-toggle-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(320px,1fr));column-gap:24px;row-gap:5px}
.bila-enhance .bila-toggle-grid label.vui_checkbox{width:auto;min-width:0}
.bila-enhance .bila-hint{color:var(--text3);font-size:12px}
.bila-enhance .bila-key-row{margin-top:0;display:flex;align-items:center;gap:12px}
.bila-enhance .bila-key-label{flex:0 0 72px;line-height:24.5px;font-size:14px;margin:0}
.bila-enhance .bila-key-options{display:flex;flex-wrap:wrap;gap:5px 24px;flex:1}
.bila-enhance .bila-basic-row{display:flex;flex-wrap:wrap;gap:24px;font-size:14px}
.bila-enhance .bila-basic-row>.bila-field{flex:0 1 auto;min-width:0}
.bila-enhance .bila-block-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px 24px}
.bila-enhance .bila-block-grid p{margin:0}
.bila-enhance .bila-block-grid textarea{min-height:70px;margin-top:5px}
.bila-enhance .bila-number-row{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px 24px;font-size:14px}
.bila-enhance .bila-number-row label{display:grid;grid-template-columns:7.5em minmax(0,1fr);align-items:center;margin:0;font-size:14px}
.bila-enhance .bila-number-row input{width:100%;min-width:0;box-sizing:border-box;padding:0 6px}
.bila-enhance .bila-group-actions{display:flex;justify-content:flex-end;align-items:center;gap:8px;font-size:14px}
.bila-enhance .bila-group-actions [data-bila-status]:empty{display:none}
.bila-enhance .bila-group-title:has(.bila-title-actions){display:flex;align-items:center}
.bila-enhance .bila-title-actions{margin-left:auto}
.bila-enhance .bila-field>p{margin:0}
.bila-enhance .bila-field .mt_sm{margin-top:5px}
.bila-enhance .bila-cdn-hint{margin:5px 0 0}
.bila-enhance .bila-field>.vui_input{display:block}
.bila-enhance .bila-inline{display:flex;align-items:center;gap:8px}
.bila-enhance .bila-inline [data-bila-status]:empty{display:none}
.bila-enhance [data-bila-status]{font-size:12px}
.bila-enhance .bila-enhance-title{display:flex;align-items:center;gap:12px}
.bila-enhance .bila-project-link{display:inline-flex;align-items:center;gap:6px;color:var(--text2);font-size:14px;font-weight:400;text-decoration:none}
.bila-enhance .bila-project-link:hover{color:var(--brand_pink,#fb7299)}
.bila-enhance.bila-narrow .bila-block-grid,
.bila-enhance.bila-narrow .bila-number-row,
.bila-enhance.bila-narrow .bila-toggle-grid{grid-template-columns:1fr}
.bila-avid{color:inherit;font-size:inherit;cursor:pointer;margin-left:8px}
`;

const CSS_SPONSOR = `
:root{--sb-category-sponsor:#00d400;--sb-category-selfpromo:#ffff00;--sb-category-exclusive_access:#008a5c;--sb-category-interaction:#cc00ff;--sb-category-intro:#00ffff;--sb-category-outro:#0202ed;--sb-category-preview:#008fd6;--sb-category-filler:#7300ff;--sb-category-music_offtopic:#ff9900;--sb-category-poi_highlight:#ff1684}
.bila-sb-marker-wrap{position:absolute;left:0;top:0;width:100%;height:100%;z-index:2;pointer-events:none;overflow:hidden}
.bila-sb-marker{position:absolute;top:0;height:100%;min-width:1px;opacity:.75}
.bila-sb-notice{position:absolute;left:20px;bottom:60px;display:flex;align-items:center;gap:8px;padding:8px 12px;border-radius:4px;background:rgba(0,0,0,.7);color:#fff;font-size:14px;z-index:100;transition:opacity .3s}
.bila-sb-notice .bila-sb-undo{padding:2px 8px;border:1px solid rgba(255,255,255,.6);border-radius:4px;background:transparent;color:#fff;font-size:13px;cursor:pointer}
.bila-sb-notice .bila-sb-undo:hover{border-color:#fff}
.bila-sb-skip{position:absolute;right:20px;bottom:60px;z-index:100;padding:8px 12px;border-radius:4px;border:1px solid #999;background:rgba(0,0,0,.1);color:var(--text1,#18191c);font-size:14px;cursor:pointer}
.bila-sb-skip:hover{background:rgba(99,99,99,.3);border-color:#fff}
.bila-enhance .bila-sb-server-row{flex-wrap:wrap}
.bila-enhance .bila-key-row:has([data-bila-sb-category]){align-items:flex-start}
.bila-enhance .bila-key-row:has([data-bila-sb-category]) .bila-key-options{display:grid;grid-template-columns:repeat(auto-fill,minmax(120px,1fr));gap:5px 16px}
.bila-enhance .bila-sb-server-row .bila-dropdown{width:380px;max-width:100%}
.bila-enhance .bila-sb-server-row .bila-dropdown .dropdown_select--button{width:100%}
.bila-enhance .bila-dropdown-pop .dropdown_select--option-title{font-size:14px;line-height:18px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
`;

const CSS_ADS = `
.ad-area,.picture-ad-card,.ad-floor,.bili-ad,.popup-ad{display:none!important}
.video-list-item:has(> .picture-ad-card){display:none!important}
.bila-ad-hidden{display:none!important}
`;

const CSS_GAME = `
li.sidebar-game,li[data-fold-key="game"]{display:none!important}
`;

// Feature 2: hidePlayerOverlays — end-screen recommendation wall, charge, follow overlays
const CSS_PLAYER = `
.bpx-player-ending-related,.bpx-player-ending-functions-electric,.bpx-player-ending-functions-upinfo{display:none!important}
`;

// empty css removes the <style> element
function syncStyle(id, css) {
  try {
    let el = document.getElementById(id);
    if (!css) {
      if (el) el.remove();
      return;
    }
    if (!el) {
      el = document.createElement("style");
      el.id = id;
      (document.head || document.documentElement).appendChild(el);
    }
    if (el.textContent !== css) el.textContent = css;
  } catch (e) {}
}

function applyStyles() {
  syncStyle("bila-enhance-style", CSS_BASE);
  syncStyle("bila-sb-style", CSS_SPONSOR);
  syncStyle("bila-ad-style", cfg.hidePageAds ? CSS_ADS : "");
  syncStyle("bila-game-style", cfg.hideGameEntry ? CSS_GAME : "");
  syncStyle("bila-sidebar-style", cfg.hideSidebarKeys.map((k) => 'li[data-fold-key="' + k + '"]{display:none!important}').join("\n"));
  syncStyle("bila-player-style", cfg.hidePlayerOverlays ? CSS_PLAYER : "");
  syncStyle("bila-user-css", cfg.customCss);
}


const AD_SELECTOR = [
  ".bili-video-card__info--ad",
  ".bili-video-card__info--ad-img",
  ".bili-video-card__info--creative-img",
  ".bili-ad-card",
  ".bili-banner-ad",
  ".banner-card",
  "[data-report^='business']",
].join(",");

function sweepAds() {
  try {
    const hosts = new Set();
    if (cfg.hidePageAds) {
      document.querySelectorAll(AD_SELECTOR).forEach((n) => {
        const card = n.closest(".bili-video-card");
        let host = n.closest(".app_home--video-item") || n;
        if (card) {
          host = card;
          const parent = card.parentElement;
          if (parent && parent.matches(".video-list-item,.app_home--video-item") &&
              parent.querySelectorAll(".bili-video-card").length === 1) host = parent;
        }
        if (host) hosts.add(host);
      });
    }
    document.querySelectorAll(".bila-ad-hidden").forEach((n) => {
      if (!hosts.has(n)) n.classList.remove("bila-ad-hidden");
    });
    hosts.forEach((n) => n.classList.add("bila-ad-hidden"));
  } catch (e) {}
}

/* ------------------------------------------------------------------ version display */

function applyVersion() {
  try {
    const b = bridge();
    if (!b) return;
    b.callNative("app/version").then((r) => {
      const v = r && r.data;
      const el = document.querySelector(".about-item .text3");
      if (el && v) el.textContent = v;
    }).catch(() => {});
  } catch (e) {}
}


module.exports = { applyStyles, sweepAds, applyVersion };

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
    if (!m) return (function (id) {
    throw new Error("bundle: external module unavailable in page bundle: " + id);
  })(id);
    const name = m[1];
    if (__cache[name]) return __cache[name].exports;
    if (!__defs[name]) throw new Error("bundle: unknown module " + id);
    const module = (__cache[name] = { exports: {} });
    __defs[name].call(module.exports, module, module.exports, __require);
    return module.exports;
  }
  __require("./index");
})();
