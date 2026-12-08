"use strict";

// ---------------------------------------------------------------- updater

const Module = require("module");
const { cfg } = require("./settings");
const { log } = require("./log");
const { updaterInstances, applyUpdaterVersion } = require("./version");

// Keep the original methods but short-circuit them while disableUpdate is on.
function install() {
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
