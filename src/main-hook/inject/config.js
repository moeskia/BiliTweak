"use strict";

// ---------------------------------------------------------------- config (read at call time)

const { SETTINGS, defaults, normalize } = require("../shared/settings-schema");

const cfg = Object.assign(defaults(), { compat: null });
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
    const v = b.callNativeSync("store/getData", "bilienhance.settings");
    if (v && typeof v === "object") {
      const fallback = defaults();
      for (const entry of SETTINGS) {
        if (entry.public === false) continue;
        cfg[entry.key] = normalize(entry, v[entry.key]) ?? fallback[entry.key];
      }
      cfg.compat = v.compat || null;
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
    b.addListener("bilienhance/settingsChange", () => {
      readCfg();
      for (const fn of changeListeners) fn();
    });
    return true;
  } catch (e) { return false; }
}

module.exports = { cfg, state, bridge, readCfg, onChange, listenCfg };
