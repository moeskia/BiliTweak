(() => {
  "use strict";
  if (window.__BILI_ENHANCE_V2__) return;
  Object.defineProperty(window, "__BILI_ENHANCE_V2__", { value: 1, enumerable: false });

  /* ------------------------------------------------------------------ config (read at call time) */

  let cfg = {
    disableUpdate: false,
    fakeVersion: "",
    cdnHost: "",
    filterFeedAds: true,
    filterPromotedVideos: true,
    hidePageAds: true,
    hideGameEntry: true,
    hideLivePgcCards: false,
    hidePlayerOverlays: true,
    hideCommentAds: true,
    cleanShareLinks: true,
    showAvId: true,
    blockTelemetry: false,
    stealthLive: false,
    blockKeywords: [],
    blockUpNames: [],
    blockReasons: [],
    blockMids: [],
    hideSidebarKeys: [],
    hideHomeTabs: [],
    minDuration: 0,
    minViews: 0,
    maxAgeDays: 0,
    customCss: "",
    safeModeOnce: false,
    compat: null,
  };
  let cfgLoaded = false;
  let compiledMatchers = [];
  let compiledUpNameMatchers = [];
  let compiledReasonMatchers = [];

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
        cfg.disableUpdate = !!v.disableUpdate;
        cfg.fakeVersion = typeof v.fakeVersion === "string" ? v.fakeVersion : "";
        cfg.cdnHost = typeof v.cdnHost === "string" ? v.cdnHost : "";
        cfg.filterFeedAds = typeof v.filterFeedAds === "boolean" ? v.filterFeedAds : true;
        cfg.filterPromotedVideos = typeof v.filterPromotedVideos === "boolean" ? v.filterPromotedVideos : true;
        cfg.hidePageAds = typeof v.hidePageAds === "boolean" ? v.hidePageAds : true;
        cfg.hideGameEntry = typeof v.hideGameEntry === "boolean" ? v.hideGameEntry : true;
        cfg.hideLivePgcCards = typeof v.hideLivePgcCards === "boolean" ? v.hideLivePgcCards : false;
        cfg.hidePlayerOverlays = typeof v.hidePlayerOverlays === "boolean" ? v.hidePlayerOverlays : true;
        cfg.hideCommentAds = typeof v.hideCommentAds === "boolean" ? v.hideCommentAds : true;
        cfg.cleanShareLinks = typeof v.cleanShareLinks === "boolean" ? v.cleanShareLinks : true;
        cfg.showAvId = typeof v.showAvId === "boolean" ? v.showAvId : true;
        cfg.blockTelemetry = typeof v.blockTelemetry === "boolean" ? v.blockTelemetry : false;
        cfg.stealthLive = typeof v.stealthLive === "boolean" ? v.stealthLive : false;
        cfg.blockKeywords = Array.isArray(v.blockKeywords) ? v.blockKeywords : [];
        cfg.blockUpNames = Array.isArray(v.blockUpNames) ? v.blockUpNames : [];
        cfg.blockReasons = Array.isArray(v.blockReasons) ? v.blockReasons : [];
        cfg.blockMids = Array.isArray(v.blockMids) ? v.blockMids : [];
        cfg.hideSidebarKeys = Array.isArray(v.hideSidebarKeys) ? v.hideSidebarKeys : [];
        cfg.hideHomeTabs = Array.isArray(v.hideHomeTabs) ? v.hideHomeTabs : [];
        cfg.minDuration = typeof v.minDuration === "number" ? v.minDuration : 0;
        cfg.minViews = typeof v.minViews === "number" ? v.minViews : 0;
        cfg.maxAgeDays = typeof v.maxAgeDays === "number" ? v.maxAgeDays : 0;
        cfg.customCss = typeof v.customCss === "string" ? v.customCss : "";
        cfg.safeModeOnce = !!v.safeModeOnce;
        cfg.compat = v.compat || null;
        compiledMatchers = compileMatchers(cfg.blockKeywords);
        compiledUpNameMatchers = compileMatchers(cfg.blockUpNames);
        compiledReasonMatchers = compileMatchers(cfg.blockReasons);
        cfgLoaded = true;
      }
    } catch (e) {}
    return cfg;
  }

  function listenCfg() {
    try {
      const b = bridge();
      if (!b || typeof b.addListener !== "function") return false;
      b.addListener("bilienhance/settingsChange", () => {
        readCfg();
        const sec = document.querySelector(".bila-enhance");
        if (sec) syncEnhanceSection(sec);
        applyStyles();
        tick();
      });
      return true;
    } catch (e) { return false; }
  }
  let cfgListening = listenCfg();

