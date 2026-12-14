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
