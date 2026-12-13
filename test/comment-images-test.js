"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const crypto = require("node:crypto");

const ROOT = path.resolve(__dirname, "../src/main-hook");
const DOWNLOADS_DIR = "C:/Downloads";
const IMAGE_SRC = fs.readFileSync(path.join(ROOT, "boot/comment-image.js"), "utf8");
const INJECT_SRC = fs.readFileSync(path.join(ROOT, "inject/comment-images.js"), "utf8");

function loadImageModule(options) {
  const files = new Map();
  const writes = [];
  const fsMock = { promises: {
    async writeFile(file, data, config) {
      writes.push({ file, config });
      if (options.maxPathLength && file.length > options.maxPathLength) throw new Error("path too long");
      files.set(file, Buffer.from(data));
      if (options.writeFail) throw new Error("write failed");
    },
    async rename(from, to) {
      if (options.renameFail) throw new Error("rename failed");
      if (!files.has(from)) throw new Error("temporary image missing");
      files.set(to, files.get(from));
      files.delete(from);
    },
    async unlink(file) { files.delete(file); },
  } };
  const requests = [];
  const requestOptions = [];
  const networkRequests = [];
  const actions = options.actions || [];
  const net = { request(requestOptionsForUrl) {
    requests.push(requestOptionsForUrl.url);
    requestOptionsForUrl.headers = {};
    requestOptions.push(requestOptionsForUrl);
    const action = actions.shift() || { statusCode: 200, headers: { "content-type": "image/jpeg" }, body: "image" };
    const requestHandlers = {};
    const request = {
      aborted: false,
      on(name, handler) { requestHandlers[name] = handler; return request; },
      setHeader(name, value) { requestOptionsForUrl.headers[name] = value; },
      abort() {
        request.aborted = true;
        if (requestHandlers.abort) requestHandlers.abort();
        if (requestHandlers.close) requestHandlers.close();
      },
      end() { setImmediate(() => {
        if (request.aborted || action.stall) return;
        if (action.error) return requestHandlers.error(action.error);
        if (action.statusCode >= 300 && action.statusCode < 400) {
          return requestHandlers.redirect(action.statusCode, "GET", action.headers.location);
        }
        const responseHandlers = {};
        const response = {
          statusCode: action.statusCode || 200,
          headers: action.headers || { "content-type": "image/jpeg" },
          on(name, handler) { responseHandlers[name] = handler; return response; },
        };
        requestHandlers.response(response);
        setImmediate(() => {
          if (request.aborted) return;
          if (action.responseError) return responseHandlers.error(action.responseError);
          if (action.responseAborted) return responseHandlers.aborted();
          if (action.responseClosed) return requestHandlers.close();
          for (const chunk of action.chunks || [Buffer.from(action.body ?? "image")]) {
            if (responseHandlers.data) responseHandlers.data(chunk);
          }
          if (responseHandlers.end) responseHandlers.end();
          if (requestHandlers.close) requestHandlers.close();
        });
      });
      },
    };
    networkRequests.push(request);
    return request;
  } };
  const source = IMAGE_SRC.replace(/^"use strict";\s*/, "");
  const module = { exports: {} };
  const menus = [];
  const sandbox = { Buffer, URL, setTimeout: options.timeout ? (callback) => setTimeout(callback, 1) : setTimeout, clearTimeout };
  vm.runInNewContext("(function(module,exports,require){" + source + "})", sandbox)(module, module.exports, (id) => {
    if (id === "fs") return fsMock;
    if (id === "path") return path;
    if (id === "crypto") return crypto;
    if (id === "./log") return { log() {} };
    throw new Error("unexpected require: " + id);
  });
  const dialogCalls = [];
  const dialogOwners = [];
  const errors = [];
  const electron = {
    net,
    app: { getPath() { return DOWNLOADS_DIR; } },
    BrowserWindow: { fromWebContents(sender) { return sender.window || null; } },
    Menu: { buildFromTemplate(template) {
      const menu = { template, popup(options) { menu.options = options; } };
      menus.push(menu);
      return menu;
    } },
    dialog: { async showSaveDialog(ownerOrConfig, parentedConfig) {
      const config = parentedConfig || ownerOrConfig;
      dialogOwners.push(parentedConfig ? ownerOrConfig : null);
      dialogCalls.push(config);
      return options.dialog || { canceled: false, filePath: path.join(DOWNLOADS_DIR, "comment.jpg") };
    }, showErrorBox(...args) { errors.push(args); } },
  };
  return { api: module.exports, files, writes, requests, requestOptions, networkRequests, dialogCalls, dialogOwners, errors, electron, menus };
}

function element(tagName) {
  return {
    tagName: tagName.toUpperCase(), className: "", style: {}, children: [], handlers: {}, attributes: {},
    getAttribute(name) { return this.attributes[name] || null; },
    setAttribute(name, value) { this[name] = value; },
    addEventListener(name, handler) { this.handlers[name] = handler; },
    appendChild(child) { this.children.push(child); },
  };
}

function loadInjectModule() {
  const listeners = {};
  const root = element("html");
  const document = {
    baseURI: "https://www.bilibili.com/",
    documentElement: root,
    createElement: (tag) => element(tag),
    addEventListener(name, handler) { listeners[name] = handler; },
  };
  const calls = [];
  const window = { innerWidth: 800, innerHeight: 600, addEventListener() {} };
  const module = { exports: {} };
  const sandbox = { URL, document, window, setTimeout: () => 1, clearTimeout() {} };
  vm.runInNewContext("(function(module,exports,require){" + INJECT_SRC + "})", vm.createContext(sandbox))(
    module, module.exports, (id) => {
      if (id === "./config") return { bridge: () => ({ async callNative(...args) { calls.push(args); return true; } }) };
      throw new Error("unexpected require: " + id);
    }
  );
  return { api: module.exports, listeners, root, calls, window };
}

test("comment image URL validation and filename sanitization", () => {
  const ctx = loadImageModule({});
  assert.equal(ctx.api.filenameFromUrl("https://i0.hdslb.com/bfs/reply/a%3Aname.webp?x=1"), "a_name.webp");
  assert.equal(ctx.api.originalImageUrl("https://i0.hdslb.com/bfs/reply/a.jpg@672w_378h_!web-search-common-cover.avif?x-oss-process=image%2Fformat%2Cavif").toString(), "https://i0.hdslb.com/bfs/reply/a.jpg");
  assert.equal(ctx.api.filenameFromUrl("https://i0.hdslb.com/bfs/reply/a.jpg@672w_378h.avif"), "a.jpg");
  assert.equal(ctx.api.originalImageUrl("https://pre-i0.hdslb.com/bfs/new_dyn/a.png@.webp").toString(), "https://i0.hdslb.com/bfs/new_dyn/a.png");
  assert.equal(ctx.api.filenameFromUrl("https://i0.hdslb.com/bfs/reply/original.avif"), "original.avif");
  assert.throws(() => ctx.api.validatedUrl("http://i0.hdslb.com/image.jpg"), /unsupported/);
  assert.throws(() => ctx.api.validatedUrl("https://example.com/image.jpg"), /unsupported/);
  assert.throws(() => ctx.api.validatedUrl("https://i0.hdslb.com:444/image.jpg"), /unsupported/);
});

test("comment image save follows safe redirects and atomically writes image bytes", async () => {
  const image = Buffer.from([0xff, 0xd8, 0xff, 0x00]);
  const ctx = loadImageModule({ actions: [
    { statusCode: 302, headers: { location: "https://i1.hdslb.com/bfs/reply/original.jpg" } },
    { statusCode: 200, headers: { "content-type": "image/jpeg", "content-length": String(image.length) }, body: image },
  ] });
  assert.equal(await ctx.api.saveCommentImage(ctx.electron, "https://i0.hdslb.com/bfs/reply/a.jpg"), true);
  assert.deepEqual(ctx.requests, [
    "https://i0.hdslb.com/bfs/reply/a.jpg",
    "https://i1.hdslb.com/bfs/reply/original.jpg",
  ]);
  assert.deepEqual(ctx.files.get(path.join(DOWNLOADS_DIR, "comment.jpg")), image);
  assert.equal([...ctx.files.keys()].some((file) => file.endsWith(".tmp")), false);
  assert.equal(ctx.dialogCalls[0].defaultPath, path.join(DOWNLOADS_DIR, "a.jpg"));
});

test("comment image save downloads the untransformed source rather than AVIF thumbnail", async () => {
  const ctx = loadImageModule({});
  const transformed = "https://i0.hdslb.com/bfs/reply/a.jpg@672w_378h_!web-search-common-cover.avif?x-oss-process=image%2Fformat%2Cavif";
  assert.equal(await ctx.api.saveCommentImage(ctx.electron, transformed), true);
  assert.deepEqual(ctx.requests, ["https://i0.hdslb.com/bfs/reply/a.jpg"]);
  assert.equal(ctx.dialogCalls[0].defaultPath, path.join(DOWNLOADS_DIR, "a.jpg"));
  assert.doesNotMatch(ctx.requestOptions[0].headers.Accept, /avif/i);
});

test("comment image download preserves the source format, including original AVIF files", async () => {
  const ctx = loadImageModule({ actions: [{ statusCode: 200, headers: { "content-type": "image/avif" }, body: "avif" }] });
  assert.equal(await ctx.api.saveCommentImage(ctx.electron, "https://i0.hdslb.com/bfs/reply/original.avif"), true);
  assert.equal(ctx.requestOptions[0].headers.Accept, "image/avif, */*;q=0.1");
  assert.equal(ctx.dialogCalls[0].defaultPath, path.join(DOWNLOADS_DIR, "original.avif"));
});

test("comment image download trusts the original response type rather than the URL extension", async () => {
  const ctx = loadImageModule({ actions: [{ statusCode: 200, headers: { "content-type": "image/avif" }, body: "avif" }] });
  assert.equal(await ctx.api.saveCommentImage(ctx.electron, "https://i0.hdslb.com/bfs/reply/original.jpg@640w_thumbnail.avif"), true);
  assert.deepEqual(ctx.requests, ["https://i0.hdslb.com/bfs/reply/original.jpg"]);
  assert.equal(ctx.dialogCalls[0].defaultPath, path.join(DOWNLOADS_DIR, "original.avif"));
  assert.equal(ctx.files.get(path.join(DOWNLOADS_DIR, "comment.jpg")).toString(), "avif");
});

test("comment image save cancellation after format detection writes no files", async () => {
  const ctx = loadImageModule({ dialog: { canceled: true } });
  assert.equal((await ctx.api.saveCommentImage(ctx.electron, "https://i0.hdslb.com/bfs/a.png")).cancelled, true);
  assert.equal(ctx.requests.length, 1);
  assert.equal(ctx.files.size, 0);
  assert.equal(ctx.writes.length, 0);
});

test("comment image redirect cannot leave the allowed Bilibili hosts", async () => {
  const ctx = loadImageModule({ actions: [
    { statusCode: 302, headers: { location: "https://example.com/bfs/steal" } },
  ] });
  await assert.rejects(ctx.api.saveCommentImage(ctx.electron, "https://i0.hdslb.com/bfs/a.jpg"), /unsupported/);
  assert.equal(ctx.files.size, 0);
});

test("comment image save removes temporary files after disk failures", async () => {
  for (const failure of ["writeFail", "renameFail"]) {
    const ctx = loadImageModule({ [failure]: true });
    await assert.rejects(ctx.api.saveCommentImage(ctx.electron, "https://i0.hdslb.com/bfs/a.jpg"), /failed/);
    assert.equal(ctx.files.size, 0);
  }
});

test("comment image native menu opens and saves through the system dialog", async () => {
  const ctx = loadImageModule({});
  const session = {};
  const owner = { webContents: { session } };
  assert.equal(ctx.api.showCommentImageMenu(ctx.electron, { sender: { window: owner } }, "https://i0.hdslb.com/bfs/reply/a.jpg"), true);
  assert.equal(ctx.menus[0].template[0].label, "保存图片");
  assert.equal(ctx.menus[0].options.window, owner);
  await ctx.menus[0].template[0].click();
  assert.equal(ctx.files.get(path.join(DOWNLOADS_DIR, "comment.jpg")).toString(), "image");
  assert.equal(ctx.dialogOwners[0], owner);
  assert.equal(ctx.requestOptions[0].session, session);
  assert.equal(ctx.requestOptions[0].redirect, "manual");
});

for (const [source, contentType, filename] of [
  ["photo.jpg", "image/png", "photo.png"],
  ["photo.jpg", "image/webp", "photo.webp"],
  ["photo.bmp", "image/x-ms-bmp", "photo.bmp"],
  ["photo.bmp", "image/x-bmp", "photo.bmp"],
  ["photo.jpeg", "image/pjpeg", "photo.jpeg"],
  ["photo.jpg", "image/jpg", "photo.jpg"],
  ["abcdef", "image/png", "abcdef.png"],
  ["abcdef", "image/heic", "abcdef.heic"],
  ["abcdef", "image/svg+xml", "abcdef.svg"],
]) {
  test("comment image names " + source + " by response type " + contentType, async () => {
    const bytes = Buffer.from("original bytes");
    const ctx = loadImageModule({ actions: [{ headers: { "content-type": contentType }, body: bytes }] });
    assert.equal(await ctx.api.saveCommentImage(ctx.electron, "https://i0.hdslb.com/bfs/reply/" + source), true);
    assert.equal(ctx.dialogCalls[0].defaultPath, path.join(DOWNLOADS_DIR, filename));
    assert.equal(ctx.dialogCalls[0].filters[0].extensions[0], path.extname(filename).slice(1));
    assert.deepEqual(ctx.files.get(path.join(DOWNLOADS_DIR, "comment.jpg")), bytes);
  });
}

test("comment image normalizes Electron array MIME headers and falls back when absent", async () => {
  for (const [headers, filename] of [
    [{ "content-type": ["IMAGE/PNG; charset=binary"] }, "photo.png"],
    [{}, "photo.jpg"],
  ]) {
    const ctx = loadImageModule({ actions: [{ headers }] });
    await ctx.api.saveCommentImage(ctx.electron, "https://i0.hdslb.com/bfs/reply/photo.jpg");
    assert.equal(ctx.dialogCalls[0].defaultPath, path.join(DOWNLOADS_DIR, filename));
  }
  const ctx = loadImageModule({ actions: [{ headers: {} }] });
  await ctx.api.saveCommentImage(ctx.electron, "https://i0.hdslb.com/bfs/reply/photo");
  assert.equal(ctx.dialogCalls[0].defaultPath, path.join(DOWNLOADS_DIR, "photo.img"));
});

test("comment image temp file has a short independent basename in the target directory", async () => {
  const directory = path.join(DOWNLOADS_DIR, "deep-".repeat(30));
  const savedPath = path.join(directory, "photo-".repeat(12) + ".png");
  const ctx = loadImageModule({ maxPathLength: savedPath.length, dialog: { canceled: false, filePath: savedPath } });
  await ctx.api.saveCommentImage(ctx.electron, "https://i0.hdslb.com/bfs/reply/photo.jpg");
  assert.equal(ctx.files.size, 1);
  assert.equal(ctx.files.get(savedPath).toString(), "image");
  assert.equal(path.dirname(ctx.writes[0].file), directory);
  assert.match(path.basename(ctx.writes[0].file), /^\.t[a-f0-9]{8}$/);
  assert.equal(ctx.writes[0].config.flag, "wx");
});

test("comment image redirects use the owning Electron session and strip new transformations", async () => {
  const session = {};
  const owner = { webContents: { session } };
  const ctx = loadImageModule({ actions: [
    { statusCode: 302, headers: { location: "https://pre-i1.hdslb.com/bfs/reply/next.png@.webp?format=avif" } },
    { headers: { "content-type": "image/png" } },
  ] });
  await ctx.api.saveCommentImage(ctx.electron, "https://i0.hdslb.com/bfs/reply/photo.jpg", owner);
  assert.deepEqual(ctx.requests, ["https://i0.hdslb.com/bfs/reply/photo.jpg", "https://i1.hdslb.com/bfs/reply/next.png"]);
  for (const config of ctx.requestOptions) {
    assert.equal(config.session, session);
    assert.equal(config.redirect, "manual");
    assert.equal(config.headers.Referer, "https://www.bilibili.com/");
  }
  assert.equal(ctx.networkRequests[0].aborted, true);
  assert.equal(ctx.dialogOwners[0], owner);
});

test("comment image redirects are bounded and validate every destination before requesting", async () => {
  for (const location of ["http://i1.hdslb.com/bfs/a.jpg", "https://i1.hdslb.com:444/bfs/a.jpg", "https://user:pass@i1.hdslb.com/bfs/a.jpg", "https://i1.hdslb.com/not-bfs/a.jpg"]) {
    const ctx = loadImageModule({ actions: [{ statusCode: 302, headers: { location } }] });
    await assert.rejects(ctx.api.saveCommentImage(ctx.electron, "https://i0.hdslb.com/bfs/a.jpg"), /unsupported/);
    assert.equal(ctx.requests.length, 1);
    assert.equal(ctx.networkRequests[0].aborted, true);
    assert.equal(ctx.dialogCalls.length, 0);
  }
  const ctx = loadImageModule({ actions: Array.from({ length: 5 }, () => ({ statusCode: 302, headers: { location: "/bfs/reply/loop.jpg" } })) });
  await assert.rejects(ctx.api.saveCommentImage(ctx.electron, "https://i0.hdslb.com/bfs/a.jpg"), /too many image redirects/);
  assert.equal(ctx.requests.length, 5);
  assert.equal(ctx.dialogCalls.length, 0);
});

test("comment image rejects HTTP failures, non-images, empty images and oversized bodies", async () => {
  const maxBytes = 20 * 1024 * 1024;
  for (const [action, message] of [
    [{ statusCode: 403 }, /HTTP 403/],
    [{ headers: { "content-type": "text/html" } }, /not an image/],
    [{ body: "" }, /empty image/],
    [{ headers: { "content-length": String(maxBytes + 1) } }, /too large/],
    [{ chunks: [Buffer.alloc(maxBytes), Buffer.from("excess")] }, /too large/],
  ]) {
    const ctx = loadImageModule({ actions: [action] });
    await assert.rejects(ctx.api.saveCommentImage(ctx.electron, "https://i0.hdslb.com/bfs/a.jpg"), message);
    assert.equal(ctx.networkRequests[0].aborted, true);
    assert.equal(ctx.dialogCalls.length, 0);
    assert.equal(ctx.files.size, 0);
  }
});

test("comment image request and response failures abort without opening a save dialog", async () => {
  for (const [action, message] of [
    [{ error: new Error("connection failed") }, /connection failed/],
    [{ responseError: new Error("stream failed") }, /stream failed/],
    [{ responseAborted: true }, /response aborted/],
    [{ responseClosed: true }, /request closed/],
    [{ stall: true }, /timed out/],
  ]) {
    const ctx = loadImageModule({ actions: [action], timeout: !!action.stall });
    await assert.rejects(ctx.api.saveCommentImage(ctx.electron, "https://i0.hdslb.com/bfs/a.jpg"), message);
    assert.equal(ctx.networkRequests[0].aborted, true);
    assert.equal(ctx.dialogCalls.length, 0);
    assert.equal(ctx.files.size, 0);
  }
});

test("comment image native menu reports failed downloads and permits unparented dialogs", async () => {
  const failure = loadImageModule({ actions: [{ error: new Error("offline") }] });
  failure.api.showCommentImageMenu(failure.electron, { sender: {} }, "https://i0.hdslb.com/bfs/a.jpg");
  await failure.menus[0].template[0].click();
  assert.equal(failure.errors[0][0], "保存图片失败");
  assert.equal(failure.files.size, 0);

  const success = loadImageModule({});
  success.api.showCommentImageMenu(success.electron, { sender: {} }, "https://i0.hdslb.com/bfs/a.jpg");
  await success.menus[0].template[0].click();
  assert.equal(success.dialogOwners[0], null);
  assert.equal(success.files.size, 1);
});

test("comment image menu keeps original extension and unrelated query parameters", async () => {
  const savedPath = path.join(DOWNLOADS_DIR, "photo.gif");
  const ctx = loadImageModule({
    dialog: { canceled: false, filePath: savedPath },
    actions: [{ statusCode: 200, headers: { "content-type": "image/gif" }, body: "image" }],
  });
  const transformed = "https://i0.hdslb.com/bfs/reply/photo.gif@640w_360h_!web-search-common-cover.avif?foo=bar&x-oss-process=image%2Fformat%2Cavif";
  assert.equal(ctx.api.showCommentImageMenu(ctx.electron, { sender: { window: {} } }, transformed), true);
  await ctx.menus[0].template[0].click();
  assert.deepEqual(ctx.requests, ["https://i0.hdslb.com/bfs/reply/photo.gif?foo=bar"]);
  assert.equal(ctx.dialogCalls[0].defaultPath, savedPath);
  assert.equal(ctx.files.get(savedPath).toString(), "image");
});

test("comment image context menu uses original sources and excludes unrelated images", () => {
  const ctx = loadInjectModule();
  ctx.api.install();
  const image = element("img");
  image.attributes["data-original"] = "https://i0.hdslb.com/bfs/reply/picture.png";
  image.attributes.src = "https://i0.hdslb.com/bfs/reply/picture.png@640w_360h_!web-search-common-cover.avif";
  image.src = image.attributes.src;
  image.currentSrc = image.src;
  const host = element("bili-comments");
  let prevented = false;
  ctx.listeners.contextmenu({
    composedPath: () => [image, host],
    preventDefault() { prevented = true; },
    stopPropagation() {},
    clientX: 80,
    clientY: 120,
  });
  assert.equal(prevented, true);
  assert.deepEqual(ctx.calls[0], ["bilitweak/showCommentImageMenu", image.attributes["data-original"]]);

  const otherImage = element("img");
  otherImage.src = "https://i0.hdslb.com/bfs/reply/other.png";
  prevented = false;
  ctx.listeners.contextmenu({
    composedPath: () => [otherImage, element("div")],
    preventDefault() { prevented = true; },
    stopPropagation() {},
  });
  assert.equal(prevented, false);
  const avatar = element("img");
  avatar.className = "user-avatar";
  assert.equal(ctx.api.commentImageFromEvent({ composedPath: () => [avatar, host] }), null);
});

test("gallery background image saves without a previous thumbnail click, including after switching slides", () => {
  const ctx = loadInjectModule();
  ctx.api.install();
  const gallery = element("div");
  gallery.className = "v_gallery";
  const picture = element("div");
  picture.className = "v_gallery--screen--pic";
  picture.matches = (selector) => selector === ".v_gallery .v_gallery--screen--pic";
  const sources = ["https://i1.hdslb.com/bfs/new_dyn/first.png@.webp", "https://i2.hdslb.com/bfs/new_dyn/second.gif@.webp", "http://i0.hdslb.com/bfs/new_dyn/third.jpg@.webp"];
  for (const source of sources) {
    picture.style.backgroundImage = 'url("' + source + '")';
    let prevented = false;
    ctx.listeners.contextmenu({
      composedPath: () => [picture, gallery],
      preventDefault() { prevented = true; },
      stopPropagation() {},
    });
    assert.equal(prevented, true);
    assert.equal(ctx.calls.at(-1)[1], source.replace(/^http:/, "https:"));
  }
  assert.equal(ctx.calls.length, sources.length);
  assert.equal(ctx.api.commentImageFromEvent({ composedPath: () => [gallery] }), null);
  picture.style.backgroundImage = "none";
  assert.equal(ctx.api.commentImageFromEvent({ composedPath: () => [picture, gallery] }), null);
  picture.style.backgroundImage = 'url("https://unrelated.example/bfs/image.png")';
  assert.equal(ctx.api.commentImageFromEvent({ composedPath: () => [picture, gallery] }), null);
});

test("standalone comment reply panels allow saving their images", () => {
  const { api } = loadInjectModule();
  const image = element("img");
  image.src = "https://i0.hdslb.com/bfs/new_dyn/reply.png";
  for (const tag of ["bili-comments-reply-detail", "bili-comments-reply-dialog"]) {
    assert.equal(api.commentImageFromEvent({ composedPath: () => [image, element(tag)] }), image);
  }
});
