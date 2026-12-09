"use strict";

// ---------------------------------------------------------------- updater

const Module = require("module");
const { cfg } = require("./settings");
const { log } = require("./log");
const { updaterInstances, applyUpdaterVersion } = require("./version");

// Hot patches are fetched by the client's own UpdateService (not electron-updater) from
// https://dl.hdslb.com/mobile/pack/bili_win/<jobId>/public/... ; the HTTP library is
// unknown (bundle is encrypted), so both Node http(s) and Electron net are covered.
const PATCH_URL = /^https?:\/\/[^/]*hdslb\.com\/mobile\/pack\/bili_win\//i;

function urlOf(input) {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  if (input && typeof input === "object") {
    if (typeof input.url === "string") return input.url;
    const host = input.hostname || input.host || "";
    return (input.protocol || "https:") + "//" + host + (input.path || "/");
  }
  return "";
}

function blockPatchRequests(electron) {
  for (const mod of [require("http"), require("https")]) {
    for (const name of ["request", "get"]) {
      const original = mod[name];
      mod[name] = function (input) {
        const req = original.apply(this, arguments);
        const url = urlOf(input);
        if (cfg.disableUpdate && PATCH_URL.test(url)) {
          log("hot patch request blocked:", url);
          req.destroy(new Error("blocked by BiliTweak"));
        }
        return req;
      };
    }
  }
  const net = electron.net;
  const originalNet = net.request.bind(net);
  net.request = function (input) {
    const url = urlOf(input);
    if (cfg.disableUpdate && PATCH_URL.test(url)) {
      log("hot patch request blocked:", url);
      // An unreachable target makes the request fail with a normal error event.
      return originalNet(typeof input === "string" ? "http://127.0.0.1:9/" : Object.assign({}, input, { url: "http://127.0.0.1:9/" }));
    }
    return originalNet.apply(null, arguments);
  };
}

// Keep the original methods but short-circuit them while disableUpdate is on.
function install(electron) {
  blockPatchRequests(electron);
  const originalLoad = Module._load;
  Module._load = function (request, parent, isMain) {
    const exportsValue = originalLoad.apply(this, arguments);
    try {
      if (typeof request === "string" && request.indexOf("electron-updater") !== -1 &&
          exportsValue && exportsValue.autoUpdater) {
        const au = exportsValue.autoUpdater;
        for (const name of ["checkForUpdates", "checkForUpdatesAndNotify", "downloadUpdate"]) {
          if (typeof au[name] === "function") {
            const original = au[name].bind(au);
            au[name] = function () {
              if (cfg.disableUpdate) {
                log("updater call blocked:", name);
                return Promise.resolve(null);
              }
              return original.apply(null, arguments);
            };
          }
        }
        if (typeof au.quitAndInstall === "function") {
          const originalQuit = au.quitAndInstall.bind(au);
          au.quitAndInstall = function () {
            if (cfg.disableUpdate) {
              log("updater quitAndInstall blocked");
              return;
            }
            return originalQuit.apply(null, arguments);
          };
        }
        log("electron-updater patched");
        updaterInstances.add(au);
        applyUpdaterVersion();
      }
    } catch (e) {
      log("updater patch failed:", e && e.message);
    }
    return exportsValue;
  };
}

module.exports = { install };
