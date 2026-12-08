  // ---------------------------------------------------------------- settings

  const cfg = {
    disableUpdate: false,
    fakeVersion: "",
    cdnHost: "",
    systemFont: null,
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
  };

  const SIDEBAR_KEYS = new Set(["selected", "dynamic", "mine", "upload", "message", "theme"]);
  const HOME_TAB_KEYS = new Set(["live", "hot", "bangumi", "cinema"]);

  function normalizeKeywords(arr) {
    return arr
      .filter((k) => typeof k === "string")
      .map((k) => k.slice(0, 100))
      .filter((k) => k.length > 0)
      .slice(0, 500);
  }
  function normalizeMids(arr) {
    return arr.filter((m) => Number.isInteger(m) && m > 0).slice(0, 2000);
  }
  function normalizeSidebarKeys(arr) {
    const out = [];
    for (const k of arr) {
      if (typeof k === "string" && SIDEBAR_KEYS.has(k) && out.indexOf(k) === -1) out.push(k);
    }
    return out;
  }
  function normalizeHomeTabs(arr) {
    const out = [];
    for (const k of arr) {
      if (typeof k === "string" && HOME_TAB_KEYS.has(k) && out.indexOf(k) === -1) out.push(k);
    }
    return out;
  }
  function normalizeCdnHost(v) {
    const host = v.trim().toLowerCase();
    return host.length <= 253 && /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host) ? host : "";
  }
  function normalizeCount(v) {
    if (typeof v !== "number" || !Number.isFinite(v)) return 0;
    return Math.max(0, Math.floor(v));
  }

  try {
    const raw = JSON.parse(fs.readFileSync(CFG_FILE, "utf8"));
    if (typeof raw.disableUpdate === "boolean") cfg.disableUpdate = raw.disableUpdate;
    if (typeof raw.fakeVersion === "string") cfg.fakeVersion = raw.fakeVersion;
    if (typeof raw.cdnHost === "string") cfg.cdnHost = normalizeCdnHost(raw.cdnHost);
    if (raw.systemFont && typeof raw.systemFont === "object") cfg.systemFont = raw.systemFont;
    if (typeof raw.filterFeedAds === "boolean") cfg.filterFeedAds = raw.filterFeedAds;
    if (typeof raw.filterPromotedVideos === "boolean") cfg.filterPromotedVideos = raw.filterPromotedVideos;
    if (typeof raw.hidePageAds === "boolean") cfg.hidePageAds = raw.hidePageAds;
    if (typeof raw.hideGameEntry === "boolean") cfg.hideGameEntry = raw.hideGameEntry;
    if (typeof raw.hideLivePgcCards === "boolean") cfg.hideLivePgcCards = raw.hideLivePgcCards;
    if (typeof raw.hidePlayerOverlays === "boolean") cfg.hidePlayerOverlays = raw.hidePlayerOverlays;
    if (typeof raw.hideCommentAds === "boolean") cfg.hideCommentAds = raw.hideCommentAds;
    if (typeof raw.cleanShareLinks === "boolean") cfg.cleanShareLinks = raw.cleanShareLinks;
    if (typeof raw.showAvId === "boolean") cfg.showAvId = raw.showAvId;
    if (typeof raw.blockTelemetry === "boolean") cfg.blockTelemetry = raw.blockTelemetry;
    if (typeof raw.stealthLive === "boolean") cfg.stealthLive = raw.stealthLive;
    if (Array.isArray(raw.blockKeywords)) cfg.blockKeywords = normalizeKeywords(raw.blockKeywords);
    if (Array.isArray(raw.blockUpNames)) cfg.blockUpNames = normalizeKeywords(raw.blockUpNames);
    if (Array.isArray(raw.blockReasons)) cfg.blockReasons = normalizeKeywords(raw.blockReasons);
    if (Array.isArray(raw.blockMids)) cfg.blockMids = normalizeMids(raw.blockMids);
    if (Array.isArray(raw.hideSidebarKeys)) cfg.hideSidebarKeys = normalizeSidebarKeys(raw.hideSidebarKeys);
    if (Array.isArray(raw.hideHomeTabs)) cfg.hideHomeTabs = normalizeHomeTabs(raw.hideHomeTabs);
    if (Number.isInteger(raw.minDuration) && raw.minDuration >= 0) cfg.minDuration = raw.minDuration;
    if (Number.isInteger(raw.minViews) && raw.minViews >= 0) cfg.minViews = raw.minViews;
    if (Number.isInteger(raw.maxAgeDays) && raw.maxAgeDays >= 0) cfg.maxAgeDays = raw.maxAgeDays;
    if (typeof raw.customCss === "string") cfg.customCss = raw.customCss.slice(0, 65536);
    if (typeof raw.safeModeOnce === "boolean") cfg.safeModeOnce = raw.safeModeOnce;
  } catch (e) {}

  // Safe mode: consume the one-shot flag and exit before any patching.
  if (cfg.safeModeOnce) {
    cfg.safeModeOnce = false;
    try { fs.writeFileSync(CFG_FILE, JSON.stringify(cfg, null, 2)); } catch (e) {}
    log("safe mode: skipped all hooks for this launch");
    return;
  }

  function saveCfg() {
    try {
      fs.mkdirSync(ROOT, { recursive: true });
      fs.writeFileSync(CFG_FILE, JSON.stringify(cfg, null, 2));
    } catch (e) {
      log("settings write failed:", e && e.message);
    }
  }

  const realAppVersion = app.getVersion();
  const electronVersion = process.versions.electron || "";
  const compat = {
    app: realAppVersion,
    electron: electronVersion,
    verified: VERIFIED.app.indexOf(realAppVersion) !== -1 && VERIFIED.electron.indexOf(electronVersion) !== -1,
  };
  log("compat: app=" + compat.app + " electron=" + compat.electron + " verified=" + compat.verified);

  function publicCfg() {
    return {
      disableUpdate: !!cfg.disableUpdate,
      fakeVersion: cfg.fakeVersion || "",
      cdnHost: cfg.cdnHost || "",
      filterFeedAds: !!cfg.filterFeedAds,
      filterPromotedVideos: !!cfg.filterPromotedVideos,
      hidePageAds: !!cfg.hidePageAds,
      hideGameEntry: !!cfg.hideGameEntry,
      hideLivePgcCards: !!cfg.hideLivePgcCards,
      hidePlayerOverlays: !!cfg.hidePlayerOverlays,
      hideCommentAds: !!cfg.hideCommentAds,
      cleanShareLinks: !!cfg.cleanShareLinks,
      showAvId: !!cfg.showAvId,
      blockTelemetry: !!cfg.blockTelemetry,
      stealthLive: !!cfg.stealthLive,
      blockKeywords: cfg.blockKeywords.slice(),
      blockUpNames: cfg.blockUpNames.slice(),
      blockReasons: cfg.blockReasons.slice(),
      blockMids: cfg.blockMids.slice(),
      hideSidebarKeys: cfg.hideSidebarKeys.slice(),
      hideHomeTabs: cfg.hideHomeTabs.slice(),
      minDuration: cfg.minDuration,
      minViews: cfg.minViews,
      maxAgeDays: cfg.maxAgeDays,
      customCss: cfg.customCss,
      safeModeOnce: !!cfg.safeModeOnce,
      compat: { app: compat.app, electron: compat.electron, verified: compat.verified },
    };
  }

  function broadcast(channel, payload) {
    try {
      for (const wc of webContents.getAllWebContents()) {
        if (wc && !wc.isDestroyed()) {
          try { wc.send(channel, payload); } catch (e) {}
        }
      }
    } catch (e) {}
  }

