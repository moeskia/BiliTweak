  // ---------------------------------------------------------------- IPC wrappers

  const originalHandle = ipcMain.handle.bind(ipcMain);
  const originalHandleOnce = typeof ipcMain.handleOnce === "function" ? ipcMain.handleOnce.bind(ipcMain) : null;
  const originalOn = ipcMain.on.bind(ipcMain);

  function applySettingsPayload(value) {
    const v = value && typeof value === "object" ? value : {};
    if (typeof v.disableUpdate === "boolean") cfg.disableUpdate = v.disableUpdate;
    if (typeof v.fakeVersion === "string") cfg.fakeVersion = v.fakeVersion.trim();
    if (typeof v.cdnHost === "string") cfg.cdnHost = normalizeCdnHost(v.cdnHost);
    if (typeof v.filterFeedAds === "boolean") cfg.filterFeedAds = v.filterFeedAds;
    if (typeof v.filterPromotedVideos === "boolean") cfg.filterPromotedVideos = v.filterPromotedVideos;
    if (typeof v.hidePageAds === "boolean") cfg.hidePageAds = v.hidePageAds;
    if (typeof v.hideGameEntry === "boolean") cfg.hideGameEntry = v.hideGameEntry;
    if (typeof v.hideLivePgcCards === "boolean") cfg.hideLivePgcCards = v.hideLivePgcCards;
    if (typeof v.hidePlayerOverlays === "boolean") cfg.hidePlayerOverlays = v.hidePlayerOverlays;
    if (typeof v.hideCommentAds === "boolean") cfg.hideCommentAds = v.hideCommentAds;
    if (typeof v.cleanShareLinks === "boolean") cfg.cleanShareLinks = v.cleanShareLinks;
    if (typeof v.showAvId === "boolean") cfg.showAvId = v.showAvId;
    if (typeof v.blockTelemetry === "boolean") cfg.blockTelemetry = v.blockTelemetry;
    if (typeof v.stealthLive === "boolean") cfg.stealthLive = v.stealthLive;
    if (Array.isArray(v.blockKeywords)) cfg.blockKeywords = normalizeKeywords(v.blockKeywords);
    if (Array.isArray(v.blockUpNames)) cfg.blockUpNames = normalizeKeywords(v.blockUpNames);
    if (Array.isArray(v.blockReasons)) cfg.blockReasons = normalizeKeywords(v.blockReasons);
    if (Array.isArray(v.blockMids)) cfg.blockMids = normalizeMids(v.blockMids);
    if (Array.isArray(v.hideSidebarKeys)) cfg.hideSidebarKeys = normalizeSidebarKeys(v.hideSidebarKeys);
    if (Array.isArray(v.hideHomeTabs)) cfg.hideHomeTabs = normalizeHomeTabs(v.hideHomeTabs);
    if (typeof v.minDuration === "number" && Number.isFinite(v.minDuration)) {
      cfg.minDuration = normalizeCount(v.minDuration);
    }
    if (typeof v.minViews === "number" && Number.isFinite(v.minViews)) {
      cfg.minViews = normalizeCount(v.minViews);
    }
    if (typeof v.maxAgeDays === "number" && Number.isFinite(v.maxAgeDays)) {
      cfg.maxAgeDays = normalizeCount(v.maxAgeDays);
    }
    if (typeof v.customCss === "string") cfg.customCss = v.customCss.slice(0, 65536);
    if (typeof v.safeModeOnce === "boolean") cfg.safeModeOnce = v.safeModeOnce;
    saveCfg();
    broadcast("bilienhance/settingsChange", publicCfg());
    log("settings changed:",
      "disableUpdate=" + !!cfg.disableUpdate,
      "fakeVersion=" + (cfg.fakeVersion || ""),
      "cdnHost=" + (cfg.cdnHost || ""),
      "filterFeedAds=" + !!cfg.filterFeedAds,
      "filterPromotedVideos=" + !!cfg.filterPromotedVideos,
      "hidePageAds=" + !!cfg.hidePageAds,
      "hideGameEntry=" + !!cfg.hideGameEntry,
      "livePgc=" + !!cfg.hideLivePgcCards,
      "playerOv=" + !!cfg.hidePlayerOverlays,
      "cmAds=" + !!cfg.hideCommentAds,
      "cleanShareLinks=" + !!cfg.cleanShareLinks,
      "showAvId=" + !!cfg.showAvId,
      "telemetry=" + !!cfg.blockTelemetry,
      "stealthLive=" + !!cfg.stealthLive,
      "keywords=" + cfg.blockKeywords.length,
      "upNames=" + cfg.blockUpNames.length,
      "reasons=" + cfg.blockReasons.length,
      "mids=" + cfg.blockMids.length,
      "sidebar=" + cfg.hideSidebarKeys.join(","),
      "homeTabs=" + cfg.hideHomeTabs.join(","),
      "minDuration=" + cfg.minDuration,
      "minViews=" + cfg.minViews,
      "maxAgeDays=" + cfg.maxAgeDays,
      "css=" + cfg.customCss.length,
      "safeMode=" + !!cfg.safeModeOnce);
    applyUpdaterVersion();
    return true;
  }

  const UPDATE_BLOCK = new Set([
    "update/checkForUpdate",
    "update/updatePatchNow",
    "update/downloadUpdate",
    "update/quitAndInstall",
    "update/updatePatchLater",
  ]);

  // Answers a call without the original listener; returns { value } or null.
  function interceptCall(channel, args) {
    if (channel === "store/getData" && typeof args[0] === "string" && args[0].startsWith("bilienhance.anonDanmu:")) {
      const url = args[0].slice(22);
      const prefix = "https://api.live.bilibili.com/xlive/web-room/v1/index/getDanmuInfo?";
      return { value: !url.startsWith(prefix) ? null : electron.session.defaultSession.cookies.get({ name: "buvid3" }).then((cookies) => new Promise((resolve) => {
        const cookie = cookies.find((c) => /\.bilibili\.com$/.test(c.domain));
        if (!cookie) return resolve(null);
        const req = require("https").get(url, { headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/106.0.0.0 Safari/537.36",
          Referer: "https://live.bilibili.com/",
          Cookie: "buvid3=" + cookie.value,
        } }, (res) => {
          let text = "";
          res.setEncoding("utf8");
          res.on("data", (chunk) => { text += chunk; });
          res.on("end", () => { try { resolve(JSON.parse(text)); } catch (e) { resolve(null); } });
        });
        req.setTimeout(8000, () => { req.destroy(); resolve(null); });
        req.on("error", () => resolve(null));
      })).catch(() => null) };
    }
    if (cfg.disableUpdate && UPDATE_BLOCK.has(channel)) {
      log("update IPC blocked:", channel);
      return { value: true };
    }
    if (cfg.disableUpdate && channel === "config/getIsAutoUpdate") return { value: false };
    if (cfg.disableUpdate && (channel === "config/setIsAutoUpdate" || channel === "config/setIsForceUpdate")) {
      return { value: true };
    }
    if (channel === "store/getData" && args[0] === "bilienhance.settings") return { value: publicCfg() };
    if (channel === "store/setData" && args[0] === "bilienhance.settings") return { value: applySettingsPayload(args[1]) };
    if (channel === "config/getSystemFont" && cfg.systemFont) return { value: cfg.systemFont };
    if (channel === "config/setSystemFont") {
      const font = args[0];
      if (isSysFont(font)) {
        cfg.systemFont = font;
        saveCfg();
        broadcast("config/systemFontChange", {});
        log("virtual font selected:", font.name);
        return { value: true };
      }
      if (cfg.systemFont) {
        cfg.systemFont = null;
        saveCfg();
      }
    }
    return null;
  }

  function resultTransform(channel) {
    if (channel === "system/getFontsInfo") return augmentFonts;
    const v = cfg.fakeVersion;
    if (!v) return null;
    if (channel === "app/version") {
      return (r) => (r && typeof r === "object" ? Object.assign({}, r, { data: v }) : v);
    }
    if (channel === "app/getAppInfo") {
      return (r) => (r && typeof r === "object" ? Object.assign({}, r, { version: v, install_version: v }) : r);
    }
    return null;
  }

  function wrapAsyncHandler(channel, listener) {
    return async function (event, ...args) {
      try {
        const hit = interceptCall(channel, args);
        if (hit) return hit.value;
        const result = await listener.apply(this, [event].concat(args));
        const transform = resultTransform(channel);
        return transform ? transform(result) : result;
      } catch (e) {
        log("ipc handler error:", channel, e && e.message);
        throw e;
      }
    };
  }

  function runCaptured(listener, event, args, transform) {
    const proxied = new Proxy(event, {
      set(target, prop, value) {
        target[prop] = prop === "returnValue" ? transform(value) : value;
        return true;
      },
    });
    listener.apply(this, [proxied].concat(args));
  }

  function wrapSyncHandler(channel, listener) {
    return function (event, ...args) {
      try {
        const hit = interceptCall(channel, args);
        if (hit) {
          if (channel === "store/getData" && typeof args[0] === "string" && args[0].startsWith("bilienhance.anonDanmu:")) {
            event.returnValue = null;
            return;
          }
          event.returnValue = hit.value;
          return;
        }
        const transform = resultTransform(channel);
        if (transform) runCaptured(listener, event, args, transform);
        else listener.apply(this, [event].concat(args));
      } catch (e) {
        log("ipc sync handler error:", channel, e && e.message);
      }
    };
  }

  ipcMain.handle = function (channel, listener) {
    return originalHandle(channel, wrapAsyncHandler(channel, listener));
  };
  if (originalHandleOnce) {
    ipcMain.handleOnce = function (channel, listener) {
      return originalHandleOnce(channel, wrapAsyncHandler(channel, listener));
    };
  }
  ipcMain.on = function (channel, listener) {
    return originalOn(channel, wrapSyncHandler(channel, listener));
  };

