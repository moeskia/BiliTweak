"use strict";

// Quit diagnostics: an unexpected app exit otherwise leaves no trace, so record the
// last IPC channels and log every path that can end the main process.

const { log } = require("./log");

const ring = [];

function record(channel) {
  ring.push(channel);
  if (ring.length > 32) ring.shift();
}

function install(electron) {
  const { app } = electron;
  const why = () => log("quit: recent IPC:", ring.join(" ;; "));
  for (const name of ["quit", "exit", "relaunch", "relaunchWithSwitch"]) {
    if (typeof app[name] !== "function") continue;
    const orig = app[name].bind(app);
    app[name] = function () {
      why();
      log("quit: app." + name, "pid=" + process.pid, String(new Error().stack).split("\n").slice(1, 4).join(" | "));
      return orig.apply(null, arguments);
    };
  }
  for (const event of ["before-quit", "will-quit", "window-all-closed", "render-process-gone", "child-process-gone"]) {
    app.on(event, function (_event, detail) {
      why();
      log("quit: event", event, "pid=" + process.pid, JSON.stringify(detail || {}).slice(0, 160));
    });
  }
  process.on("exit", function (code) {
    log("quit: process exit pid=" + process.pid, "code=" + code);
  });
}

module.exports = { record, install };