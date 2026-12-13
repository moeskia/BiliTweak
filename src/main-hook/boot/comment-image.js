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
