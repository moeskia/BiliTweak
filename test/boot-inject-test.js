"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { EventEmitter } = require("node:events");

function injection(attachFails = false) {
  const app = new EventEmitter();
  app.isReady = () => true;
  const contents = new EventEmitter();
  contents.isDestroyed = () => false;
  contents.getType = () => "window";
  contents.getURL = () => "https://bilipc.bilibili.com/index.html";
  let evaluations = 0;
  contents.executeJavaScript = async () => { evaluations++; };
  contents.debugger = new EventEmitter();
  contents.debugger.attach = () => { if (attachFails) throw new Error("another debugger attached"); };
  contents.debugger.sendCommand = async () => ({});
  let sweep;
  const filename = path.resolve(__dirname, "../src/main-hook/boot/inject.js");
  const context = {
    module: { exports: {} }, __dirname: path.dirname(filename),
    require(id) {
      if (id === "fs") return { readFileSync: () => "payload" };
      if (id === "path") return path;
      if (id === "./log") return { log() {} };
      if (id === "./fonts") return { warmFonts() {} };
      throw new Error(id);
    },
    setInterval(fn) { sweep = fn; },
  };
  vm.runInNewContext(fs.readFileSync(filename, "utf8"), context, { filename });
  context.module.exports.install({ app, webContents: { getAllWebContents: () => [contents] } });
  app.emit("web-contents-created", {}, contents);
  return { contents, sweep: () => sweep(), evaluations: () => evaluations };
}

test("debugger fallback evaluates once per document and retries on new documents", async () => {
  const fixture = injection(true);
  await new Promise(setImmediate);
  for (let round = 0; round < 5; round++) fixture.sweep();
  assert.equal(fixture.evaluations(), 1);
  fixture.contents.emit("did-start-loading");
  fixture.contents.emit("dom-ready");
  assert.equal(fixture.evaluations(), 3);
  for (let round = 0; round < 5; round++) fixture.sweep();
  assert.equal(fixture.evaluations(), 3);
});

test("armed document-start injection does not evaluate again on dom-ready", async () => {
  const fixture = injection();
  await new Promise(setImmediate);
  const before = fixture.evaluations();
  fixture.contents.emit("did-start-loading");
  fixture.contents.emit("dom-ready");
  fixture.sweep();
  assert.equal(fixture.evaluations(), before);
});

test("repeated debugger detach and attach cycles keep one detach listener", async () => {
  const fixture = injection();
  await new Promise(setImmediate);
  for (let round = 0; round < 15; round++) {
    fixture.contents.debugger.emit("detach");
    fixture.sweep();
    await new Promise(setImmediate);
  }
  assert.equal(fixture.contents.debugger.listenerCount("detach"), 1);
  assert.equal(fixture.evaluations(), 1);
});
