"use strict";

const { bridge } = require("./config");

let installed = false;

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

function install() {
  if (installed) return;
  installed = true;
  document.addEventListener("contextmenu", showNativeMenu, true);
}

module.exports = { install, commentImageFromEvent, imageSources };
