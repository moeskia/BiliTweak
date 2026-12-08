  /* ------------------------------------------------------------------ driver */

  let scheduled = false;
  let scrollQuietUntil = 0;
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

  // coarse fallback: rAF/mutations can be throttled while the window is hidden
  setInterval(() => { if (Date.now() < scrollQuietUntil) return; try { tick(); } catch (e) {} }, 1500);

  function start() {
    readCfg();
    applyStyles();
    tick();
    applyVersion();
    schedule();
  }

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
      if (!cfgListening) cfgListening = listenCfg();
      readCfg();
      applyStyles();
      tick();
      applyVersion();
      clearInterval(timer);
    } else if (++tries > 100) {
      clearInterval(timer);
    }
  }, 200);
})();
