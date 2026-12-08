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

function start() {
  readCfg();
  applyStyles();
  tick();
  applyVersion();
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
      readCfg();
      applyStyles();
      tick();
      applyVersion();
      clearInterval(timer);
    } else if (++tries > 100) {
      clearInterval(timer);
    }
  }, 200);
}

module.exports = { onSettingsChange, install };
