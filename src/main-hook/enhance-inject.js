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
        applyStyles();
        tick();
      });
      return true;
    } catch (e) { return false; }
  }
  let cfgListening = listenCfg();

  /* ------------------------------------------------------------------ feed filtering */

  const AD_GOTO = /^(ad|ad_|ad-|banner|banner_)/i;
  const AD_TYPE = /^(ad|banner)(_|$)|_(ad|banner)(_|$)/i;
  const HIT_HINT = /"business_info"|"business_card"|"is_ad"\s*:\s*true|"goto"\s*:\s*"ad/;
  const REPLY_HIT = /"cm_info"|"cm"\s*:|mall\.bilibili|gaoneng|goods_item_id/;

  function isAdItem(x) {
    if (!x || typeof x !== "object") return false;
    const g = String(x.goto || "");
    const cg = String(x.card_goto || "");
    const ct = String(x.card_type || "");
    if (AD_GOTO.test(g) || AD_GOTO.test(cg) || AD_TYPE.test(ct)) return true;
    if (x.is_ad === 1 || x.is_ad === true) return true;
    const bi = x.business_info;
    if (bi && (bi.is_ad === true || bi.creative_id || bi.ad_cb || bi.cm_mark)) return true;
    const bm = x.business_mark;
    if (bm && (bm.text === "广告" || bm.img_url)) return true;
    return false;
  }

  function isAdDropped(x) {
    if (!isAdItem(x)) return false;
    const promoted = !!(x.business_info && x.business_info.archive && x.business_info.archive.aid);
    return promoted ? cfg.filterPromotedVideos : cfg.filterFeedAds;
  }

  // Second pass: add extra JSON/CSS rule groups keyed by future toggle names.
  const EXTRA_RULES = {};

  function hasBlockRules() {
    return (cfg.blockKeywords.length > 0) || (cfg.blockUpNames.length > 0) || (cfg.blockReasons.length > 0) ||
      (cfg.blockMids.length > 0) || (cfg.minDuration > 0) || (cfg.minViews > 0) || (cfg.maxAgeDays > 0);
  }

  function itemTitle(x) {
    return x && typeof x.title === "string" ? x.title : "";
  }
  function itemMid(x) {
    if (!x) return 0;
    if (x.owner && typeof x.owner.mid === "number") return x.owner.mid;
    if (x.args && typeof x.args.up_id === "number") return x.args.up_id;
    if (typeof x.mid === "number") return x.mid;
    return 0;
  }
  function itemDuration(x) {
    if (!x) return 0;
    if (typeof x.duration === "number") return x.duration;
    if (x.player_args && typeof x.player_args.duration === "number") return x.player_args.duration;
    return 0;
  }
  function itemViews(x) {
    if (!x) return null;
    const v = x.stat ? (x.stat.view ?? x.stat.play) : undefined;
    if (typeof v === "number") return Number.isFinite(v) ? v : null;
    if (typeof v !== "string") return null;
    const m = v.trim().match(/^(\d+(?:\.\d+)?)(万|亿)?$/);
    if (!m) return null;
    return Number(m[1]) * (m[2] === "万" ? 1e4 : m[2] === "亿" ? 1e8 : 1);
  }
  function itemPubdate(x) {
    return x && typeof x.pubdate === "number" && Number.isFinite(x.pubdate) ? x.pubdate : null;
  }

  function matchKeyword(text, matchers) {
    const lower = text.toLowerCase();
    for (const m of matchers) {
      if (typeof m === "string") {
        if (lower.indexOf(m) !== -1) return true;
      } else if (m && typeof m.test === "function") {
        try { if (m.test(text)) return true; } catch (e) {}
      }
    }
    return false;
  }

  function isBlocked(x) {
    if (!hasBlockRules()) return false;
    const title = itemTitle(x);
    if (!title) return false;
    if (cfg.blockMids.length > 0) {
      const mid = itemMid(x);
      if (mid > 0 && cfg.blockMids.indexOf(mid) !== -1) return true;
    }
    if (cfg.minDuration > 0) {
      const dur = itemDuration(x);
      if (dur > 0 && dur < cfg.minDuration) return true;
    }
    if (cfg.minViews > 0) {
      const views = itemViews(x);
      if (views !== null && views < cfg.minViews) return true;
    }
    if (cfg.maxAgeDays > 0) {
      const pubdate = itemPubdate(x);
      if (pubdate !== null && Date.now() / 1000 - pubdate > cfg.maxAgeDays * 86400) return true;
    }
    if (compiledMatchers.length > 0 && matchKeyword(title, compiledMatchers)) return true;
    const upName = x.owner && typeof x.owner.name === "string" ? x.owner.name : "";
    if (upName && compiledUpNameMatchers.length > 0 && matchKeyword(upName, compiledUpNameMatchers)) return true;
    const reason = x.rcmd_reason && typeof x.rcmd_reason.content === "string" ? x.rcmd_reason.content : "";
    if (reason && compiledReasonMatchers.length > 0 && matchKeyword(reason, compiledReasonMatchers)) return true;
    return false;
  }

  // Feature 1: hideLivePgcCards — drop live/pgc/bangumi/cheese/ogv items from feed
  const LIVE_PGC_GOTO = new Set(["live", "pgc", "bangumi", "cheese", "ogv"]);
  function isLivePgcItem(x) {
    if (!x || typeof x !== "object") return false;
    if (LIVE_PGC_GOTO.has(String(x.goto || "")) || LIVE_PGC_GOTO.has(String(x.card_goto || ""))) return true;
    if (x.room_info && typeof x.room_info === "object") return true;
    return false;
  }

  function scrubFeed(j, blockOk) {
    if (!j || typeof j !== "object") return false;
    let changed = false;
    // data may be a direct array (e.g. archive/related) or an object with item/items/list
    if (Array.isArray(j.data)) {
      const before = j.data.length;
      const kept = j.data.filter((x) => {
        if (isAdDropped(x)) return false;
        if (blockOk && cfg.hideLivePgcCards && isLivePgcItem(x)) return false;
        if (blockOk && isBlocked(x)) return false;
        return true;
      });
      if (kept.length !== before) { j.data = kept; changed = true; }
    }
    for (const d of [j.data, j]) {
      if (!d || typeof d !== "object") continue;
      if (cfg.filterFeedAds && d.business_card) { d.business_card = null; changed = true; }
      for (const k of ["item", "items", "list"]) {
        if (Array.isArray(d[k])) {
          const before = d[k].length;
          const kept = d[k].filter((x) => {
            if (isAdDropped(x)) return false;
            if (blockOk && cfg.hideLivePgcCards && isLivePgcItem(x)) return false;
            if (blockOk && isBlocked(x)) return false;
            return true;
          });
          if (kept.length !== before) { d[k] = kept; changed = true; }
        }
      }
    }
    return changed;
  }

  // Feature 3: hideCommentAds — strip goods/commercial jump_url entries from reply JSON
  const GOODS_RE = /mall\.bilibili\.com|gaoneng|cm\.bilibili\.com|taobao\.com|tb\.cn|jd\.com|pinduoduo/i;

  function isGoodsJumpUrl(v) {
    if (!v || typeof v !== "object") return false;
    if (v.extra && typeof v.extra === "object") {
      if (v.extra.goods_item_id || v.extra.goods_show_type) return true;
      // Keep word-search links (blue search-keyword on normal comments)
      if (v.extra.is_word_search) return false;
    }
    if (v.pc_url && GOODS_RE.test(v.pc_url)) return true;
    if (v.app_url_schema && GOODS_RE.test(v.app_url_schema)) return true;
    if (v.click_report && GOODS_RE.test(v.click_report)) return true;
    return false;
  }

  function scrubJumpUrls(reply) {
    if (!reply || typeof reply !== "object") return false;
    const c = reply.content;
    if (!c || typeof c !== "object" || !c.jump_url || typeof c.jump_url !== "object") return false;
    let changed = false;
    for (const key of Object.keys(c.jump_url)) {
      if (isGoodsJumpUrl(c.jump_url[key])) {
        delete c.jump_url[key];
        changed = true;
      }
    }
    return changed;
  }

  function scrubComments(j) {
    if (!j || typeof j !== "object") return false;
    const d = j.data;
    if (!d || typeof d !== "object") return false;
    let changed = false;
    if (d.cm) { d.cm = null; changed = true; }
    if (d.cm_info) { d.cm_info = null; changed = true; }
    // UP主推荐商品 pinned card
    if (d.top && d.top.upper) {
      if (scrubJumpUrls(d.top.upper)) {
        d.top.upper = null;
        changed = true;
      }
    }
    // UP置顶回复
    if (d.upper && d.upper.top) {
      if (scrubJumpUrls(d.upper.top)) changed = true;
    }
    // Regular replies + sub-replies
    if (Array.isArray(d.replies)) {
      for (const r of d.replies) {
        if (scrubJumpUrls(r)) changed = true;
        if (r && Array.isArray(r.replies)) {
          for (const sub of r.replies) {
            if (scrubJumpUrls(sub)) changed = true;
          }
        }
      }
    }
    return changed;
  }

  function isFeedUrl(u) {
    if (typeof u !== "string") return false;
    return (
      u.indexOf("/top/feed") !== -1 ||
      u.indexOf("/x/v2/feed") !== -1 ||
      u.indexOf("/index/top") !== -1 ||
      u.indexOf("/web-interface/popular") !== -1 ||
      u.indexOf("/web-interface/ranking") !== -1
    );
  }

  function isReplyUrl(u) {
    return typeof u === "string" && u.indexOf("/x/v2/reply") !== -1;
  }

  function rewriteHost(u) {
    try {
      const url = new URL(u);
      if (!/(?:\.bilivideo\.com|\.bilivideo\.cn|\.akamaized\.net)$/.test(url.hostname) ||
          /\.mcdn\.bilivideo\.cn$/.test(url.hostname) ||
          !/^\/(?:upgcxcode|ugaxcode)\//.test(url.pathname)) return "";
      url.host = cfg.cdnHost;
      url.port = "";
      return url.toString();
    } catch (e) { return ""; }
  }

  function scrubPlayurl(j) {
    const d = j.data || j.result;
    const data = d && (d.video_info || d.playurl_info && d.playurl_info.playurl) || d;
    if (!data || typeof data !== "object") return false;
    let changed = false;
    const dash = data.dash;
    const streams = dash ? [...(dash.video || []), ...(dash.audio || []),
      ...((dash.dolby && dash.dolby.audio) || []),
      ...((dash.flac && dash.flac.audio) ? [dash.flac.audio] : [])] : [];
    for (const s of streams.concat(data.durl || [])) {
      if (!s || typeof s !== "object") continue;
      const original = [s.baseUrl, s.base_url, s.url].find((u) => typeof u === "string");
      const backups = Array.isArray(s.backupUrl) ? s.backupUrl : s.backup_url;
      const urls = [original, ...(Array.isArray(backups) ? backups : [])].filter((u) => typeof u === "string");
      const primary = urls.find((u) => rewriteHost(u));
      if (!primary) continue;
      const fallback = [...new Set([original, ...urls])].filter(Boolean);
      for (const key of ["baseUrl", "base_url", "url"]) {
        if (typeof s[key] === "string") { s[key] = rewriteHost(primary); changed = true; }
      }
      if ("backupUrl" in s) s.backupUrl = fallback;
      if ("backup_url" in s) s.backup_url = fallback;
    }
    return changed;
  }

  const PLAYURL_PATHS = [
    "/x/player/wbi/playurl?", "/x/player/playurl?",
    "/pgc/player/web/playurl?", "/pgc/player/web/v2/playurl?", "/pgc/player/api/playurl?",
    "/pugv/player/web/playurl?", "/ogv/player/playview?",
  ];

  function isPlayurlUrl(u) {
    return typeof u === "string" && PLAYURL_PATHS.some((p) => u.indexOf(p) !== -1);
  }

  function isApiUrl(u) {
    if (typeof u !== "string") return false;
    return (
      u.indexOf("/top/feed") !== -1 ||
      u.indexOf("/web-interface/") !== -1 ||
      u.indexOf("/index/top") !== -1 ||
      u.indexOf("/x/v2/feed") !== -1 ||
      u.indexOf("/pgc/page/index") !== -1 ||
      u.indexOf("business_card") !== -1 ||
      isReplyUrl(u) || isPlayurlUrl(u)
    );
  }

  function rewrite(text, url) {
    if (typeof text !== "string") return text;
    if (!cfgLoaded) readCfg();
    const feed = isFeedUrl(url), reply = isReplyUrl(url);
    const needAd = (cfg.filterFeedAds || cfg.filterPromotedVideos) && HIT_HINT.test(text);
    const needFeedRules = feed && (hasBlockRules() || cfg.hideLivePgcCards);
    const needReply = reply && cfg.hideCommentAds && REPLY_HIT.test(text);
    const needPlayurl = cfg.cdnHost && isPlayurlUrl(url);
    if (!needAd && !needFeedRules && !needReply && !needPlayurl) return text;
    try {
      const j = JSON.parse(text);
      let changed = false;
      if ((needAd || needFeedRules) && scrubFeed(j, feed)) changed = true;
      if (needReply && scrubComments(j)) changed = true;
      if (needPlayurl && scrubPlayurl(j)) changed = true;
      if (changed) return JSON.stringify(j);
    } catch (e) {}
    return text;
  }

  // Feature 4: blockTelemetry — suppress data.bilibili.com logging endpoints
  function isTelemetryUrl(u) {
    if (typeof u !== "string") return false;
    if (u.indexOf("/x/click-interface/web/heartbeat") !== -1) return false;
    return (
      (u.indexOf("//data.bilibili.com/v2/log/") !== -1) ||
      (u.indexOf("/polaris_web_conf/") !== -1 && u.indexOf("event.cnf") !== -1)
    );
  }

  const STEALTH_LIVE = location.hostname === "live.bilibili.com";
  const LIVE_FAKE = '{"code":0,"message":"0","ttl":1,"data":{}}';
  let liveAnonymous = false;
  function isLiveFakeUrl(u) {
    return STEALTH_LIVE && cfg.stealthLive && (u.indexOf("/xlive/web-room/v1/index/roomEntryAction") !== -1 ||
      (u.indexOf("//live-trace.bilibili.com/xlive/data-interface/v1/x25Kn/X") !== -1));
  }
  function isDanmuInfoUrl(u) {
    return STEALTH_LIVE && u.indexOf("/xlive/web-room/v1/index/getDanmuInfo") !== -1;
  }
  function anonymousDanmu(url) {
    const b = window.biliBridgePc || (window.parent !== window && window.parent.biliBridgePc);
    if (!b) return Promise.resolve(null);
    return b.callNative("store/getData", "bilienhance.anonDanmu:" + url).then((j) => {
      liveAnonymous = !!(j && j.code === 0 && j.data && typeof j.data.token === "string" && j.data.token);
      if (!liveAnonymous) return null;
      return new Response(JSON.stringify(j), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }).catch(() => null);
  }

  function sendLiveAuth(socket, data) {
    try {
      if (!liveAnonymous) return ws.call(socket, data);
      const bytes = new Uint8Array(data.buffer || data, data.byteOffset || 0, data.byteLength);
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const headerLength = view.getUint16(4);
      if (view.getUint32(8) !== 7 || headerLength < 16 || headerLength > bytes.byteLength) return ws.call(socket, data);
      const body = JSON.parse(new TextDecoder().decode(bytes.subarray(headerLength)));
      body.uid = 0;
      const encoded = new TextEncoder().encode(JSON.stringify(body));
      const out = new Uint8Array(headerLength + encoded.byteLength);
      out.set(bytes.subarray(0, headerLength));
      out.set(encoded, headerLength);
      new DataView(out.buffer).setUint32(0, out.byteLength);
      return ws.call(socket, out);
    } catch (e) {}
    return ws.call(socket, data);
  }

  const origFetch = window.fetch;
  if (typeof origFetch === "function") {
    window.fetch = function (input, init) {
      const url = typeof input === "string" ? input : (input && input.url) || "";
      if (isLiveFakeUrl(url)) {
        return Promise.resolve(new Response(LIVE_FAKE, { status: 200, headers: { "content-type": "application/json" } }));
      }
      if (cfg.blockTelemetry && isTelemetryUrl(url)) {
        if (url.indexOf("event.cnf") !== -1) {
          return Promise.resolve(new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
        }
        return Promise.resolve(new Response(null, { status: 204 }));
      }
      if (cfg.stealthLive && isDanmuInfoUrl(url)) {
        liveAnonymous = false;
        return anonymousDanmu(url).then((res) => res || origFetch.apply(window, arguments));
      }
      const p = origFetch.apply(this, arguments);
      if (!isApiUrl(url)) return p;
      return p.then((res) => {
        try {
          return res.clone().text().then((t) => {
            const nt = rewrite(t, url);
            if (nt === t) return res;
            const h = new Headers(res.headers);
            h.delete("content-length");
            h.delete("content-encoding");
            return new Response(nt, { status: res.status, statusText: res.statusText, headers: h });
          }).catch(() => res);
        } catch (e) {
          return res;
        }
      });
    };
  }

  const XP = XMLHttpRequest.prototype;
  const descText = Object.getOwnPropertyDescriptor(XP, "responseText");
  const descResp = Object.getOwnPropertyDescriptor(XP, "response");
  const xo = XP.open;
  XP.open = function (method, url) {
    try {
      let u = String(url);
      if (isLiveFakeUrl(u)) {
        u = "data:application/json," + LIVE_FAKE;
      } else if (cfg.blockTelemetry && isTelemetryUrl(u)) {
        u = "data:application/json,{}";
      }
      this.__bili_url = u;
      const self = this;
      if (descText && typeof descText.get === "function") {
        Object.defineProperty(self, "responseText", {
          configurable: true,
          enumerable: false,
          get() {
            const t = descText.get.call(self);
            try { return self.__bili_filter(t); } catch (e) { return t; }
          },
        });
      }
      if (descResp && typeof descResp.get === "function") {
        Object.defineProperty(self, "response", {
          configurable: true,
          enumerable: false,
          get() {
            const r = descResp.get.call(self);
            try {
              const u = self.__bili_url || self.responseURL;
              if (typeof r === "string") return self.__bili_filter(r);
              if (r && typeof r === "object" && isApiUrl(u)) {
                if (!cfgLoaded) readCfg();
                if (cfg.filterFeedAds || cfg.filterPromotedVideos || (isFeedUrl(u) && (hasBlockRules() || cfg.hideLivePgcCards))) {
                  scrubFeed(r, isFeedUrl(u));
                }
                if (isReplyUrl(u) && cfg.hideCommentAds) {
                  scrubComments(r);
                }
                if (cfg.cdnHost && isPlayurlUrl(u)) scrubPlayurl(r);
              }
            } catch (e) {}
            return r;
          },
        });
      }
      Object.defineProperty(self, "__bili_filter", {
        configurable: true,
        enumerable: false,
        value(t) {
          try {
            const u = self.__bili_url || self.responseURL;
            if (!isApiUrl(u)) return t;
            return rewrite(t, u);
          } catch (e) {
            return t;
          }
        },
      });
      arguments[1] = u;
    } catch (e) {}
    return xo.apply(this, arguments);
  };

  const ws = WebSocket.prototype.send;
  WebSocket.prototype.send = function (data) {
    try {
      if (!STEALTH_LIVE || !cfg.stealthLive || !liveAnonymous || this.url.indexOf(".chat.bilibili.com") === -1 ||
          this.url.indexOf("/sub") === -1 || !(data instanceof ArrayBuffer || ArrayBuffer.isView(data))) {
        return ws.apply(this, arguments);
      }
      return sendLiveAuth(this, data);
    } catch (e) {}
    return ws.apply(this, arguments);
  };

  // sendBeacon wrapper for telemetry
  try {
    const origBeacon = navigator.sendBeacon;
    if (typeof origBeacon === "function") {
      navigator.sendBeacon = function (url, data) {
        if (cfg.blockTelemetry && isTelemetryUrl(url)) return true;
        return origBeacon.call(navigator, url, data);
      };
    }
  } catch (e) {}

  /* ------------------------------------------------------------------ share links */

  const SHARE_PARAMS = [
    "share_medium", "share_source", "bbid", "ts", "spm_id_from", "vd_source",
    "from_spmid", "unique_k", "share_plat", "share_session_id", "share_tag",
    "share_from", "buvid", "up_id", "timestamp", "mid", "plat_id", "is_story_h5",
  ];

  function cleanUrl(text) {
    if (typeof text !== "string") return text;
    return text.replace(/https?:\/\/[^\s<>"'\u0080-￿]+/gi, (raw) => {
      let url;
      try {
        url = new URL(raw);
      } catch (e) {
        return raw;
      }
      const host = url.hostname.toLowerCase();
      if (host !== "bilibili.com" && !host.endsWith(".bilibili.com") &&
          host !== "b23.tv" && host !== "bili2233.cn") return raw;
      let changed = false;
      for (const key of SHARE_PARAMS) {
        if (url.searchParams.has(key)) {
          url.searchParams.delete(key);
          changed = true;
        }
      }
      return changed ? url.toString() : raw;
    });
  }

  document.addEventListener("copy", (e) => {
    if (!cfg.cleanShareLinks || !e.clipboardData) return;
    const active = document.activeElement;
    const input = active && (active.tagName === "INPUT" || active.tagName === "TEXTAREA") &&
      typeof active.selectionStart === "number" && typeof active.selectionEnd === "number";
    const text = input ? active.value.substring(active.selectionStart, active.selectionEnd) : String(getSelection());
    const cleaned = cleanUrl(text);
    if (cleaned !== text) {
      e.clipboardData.setData("text/plain", cleaned);
      e.preventDefault();
    }
  }, true);

  try {
    const origWriteText = navigator.clipboard && navigator.clipboard.writeText;
    if (typeof origWriteText === "function") {
      navigator.clipboard.writeText = function (text) {
        if (!cfg.cleanShareLinks) return origWriteText.apply(this, arguments);
        return origWriteText.call(this, cleanUrl(text));
      };
    }
  } catch (e) {}

  /* ------------------------------------------------------------------ styles */

  const CSS_BASE = `
html[data-font^="sysfont_"] body,
html[data-font^="sysfont_"] .font_regular,
html[data-font^="sysfont_"] .font_medium,
html[data-font^="sysfont_"] input,
html[data-font^="sysfont_"] textarea,
html[data-font^="sysfont_"] button,
html[data-font^="sysfont_"] select{font-family:var(--bila-sysfont)!important}
.bila-enhance .bila-dropdown{position:relative;display:inline-block;width:240px;max-width:100%}
.bila-enhance .bila-dropdown:has([data-bila="cdn-host"]){width:360px}
.bila-enhance .bila-dropdown input[data-bila="cdn-host"]{width:100%;box-sizing:border-box;padding-right:36px}
.bila-enhance .bila-dropdown>svg.dropdown_select--button--icon{right:12px;top:50%;transform:translateY(-50%) rotate(90deg);pointer-events:none}
.bila-enhance .bila-dropdown .dropdown_select--button{width:100%}
.bila-enhance .bila-dropdown:has([data-bila="font-btn"]),
.bila-enhance .bila-dropdown:has([data-bila="font-btn"]) .dropdown_select--button{width:240px}
.bila-enhance .bila-dropdown-pop{display:none;position:absolute;left:0;top:calc(100% + 4px);width:100%;box-sizing:border-box;max-height:290px;overflow-y:auto;background:var(--bg2,#fff);border:1px solid var(--line_regular,#e3e5e7);border-radius:8px;box-shadow:0 0 30px rgba(0,0,0,.1);padding:8px 0;z-index:50}
.bila-enhance .bila-dropdown-pop.open{display:block}
.bila-enhance .bila-dropdown-pop.bila-up{top:auto;bottom:calc(100% + 4px)}
.bila-enhance .bila-dropdown-pop .dropdown_select--option{padding:8px 16px;cursor:pointer}
.bila-enhance .bila-dropdown-pop .dropdown_select--option:hover{background:rgba(128,128,128,.08)}
.bila-enhance .bila-dropdown-pop .dropdown_select--option.is-active{background-color:var(--graph_bg_thick)}
nav.settings_catalog.bila-ours-active .settings_catalog--item.active:not(.bila-enhance-nav){color:var(--text2,#61666d)!important;font-weight:400!important}
nav.settings_catalog.bila-ours-active .settings_catalog--item.active:not(.bila-enhance-nav)::before{display:none!important}
.bila-enhance label.vui_checkbox{display:flex;width:fit-content;align-items:flex-start}
.bila-enhance label.vui_checkbox .vui_checkbox--input{margin-top:4px}
.bila-enhance textarea.vui_input{font-family:inherit;font-size:14px;width:100%;box-sizing:border-box;resize:vertical;height:auto!important;min-height:72px;padding:8px 12px;line-height:18px}
html[data-font^="sysfont_"] .bila-enhance textarea[data-bila="custom-css"],
.bila-enhance textarea[data-bila="custom-css"]{font-family:Consolas,monospace!important;font-size:12px;min-height:160px}
.bila-avid{color:inherit;font-size:inherit;cursor:pointer;margin-left:8px}
`;

  const CSS_ADS = `
.ad-area,.picture-ad-card,.ad-floor,.bili-ad,.popup-ad{display:none!important}
`;

  const CSS_GAME = `
li.sidebar-game,li[data-fold-key="game"]{display:none!important}
`;

  const SIDEBAR_KEYS = [
    { key: "selected", label: "精选" },
    { key: "dynamic", label: "动态" },
    { key: "mine", label: "我的" },
    { key: "upload", label: "投稿" },
    { key: "message", label: "消息" },
    { key: "theme", label: "主题" },
  ];

  const HOME_TAB_KEYS = [
    { key: "live", label: "直播" },
    { key: "hot", label: "热门" },
    { key: "bangumi", label: "追番" },
    { key: "cinema", label: "影视" },
  ];

  // Feature 2: hidePlayerOverlays — end-screen recommendation wall, charge, follow overlays
  const CSS_PLAYER = `
.bpx-player-ending-related,.bpx-player-ending-functions-electric,.bpx-player-ending-functions-upinfo{display:none!important}
`;

  function ensureStyle(id, css) {
    try {
      let el = document.getElementById(id);
      if (!el) {
        el = document.createElement("style");
        el.id = id;
        (document.head || document.documentElement).appendChild(el);
      }
      if (el.textContent !== css) el.textContent = css;
      return el;
    } catch (e) { return null; }
  }

  function removeStyle(id) {
    try {
      const el = document.getElementById(id);
      if (el) el.remove();
    } catch (e) {}
  }

  function applyStyles() {
    ensureStyle("bila-enhance-style", CSS_BASE);
    if (cfg.hidePageAds) ensureStyle("bila-ad-style", CSS_ADS);
    else removeStyle("bila-ad-style");
    if (cfg.hideGameEntry) ensureStyle("bila-game-style", CSS_GAME);
    else removeStyle("bila-game-style");
    if (cfg.hideSidebarKeys.length) {
      const css = cfg.hideSidebarKeys.map((k) => 'li[data-fold-key="' + k + '"]{display:none!important}').join("\n");
      ensureStyle("bila-sidebar-style", css);
    } else {
      removeStyle("bila-sidebar-style");
    }
    if (cfg.hidePlayerOverlays) ensureStyle("bila-player-style", CSS_PLAYER);
    else removeStyle("bila-player-style");
    if (cfg.customCss) ensureStyle("bila-user-css", cfg.customCss);
    else removeStyle("bila-user-css");
  }
  applyStyles();

  const AD_SELECTOR = [
    ".bili-video-card__info--ad",
    ".bili-video-card__info--ad-img",
    ".bili-video-card__info--creative-img",
    ".bili-ad-card",
    ".bili-banner-ad",
    ".banner-card",
    "[data-report^='business']",
  ].join(",");

  function sweepAds() {
    if (!cfg.hidePageAds) return;
    try {
      document.querySelectorAll(AD_SELECTOR).forEach((n) => {
        const host = n.closest(".bili-video-card") || n.closest(".app_home--video-item") || n;
        if (host) host.style.display = "none";
      });
    } catch (e) {}
  }

  /* ------------------------------------------------------------------ version display */

  function applyVersion() {
    try {
      const b = bridge();
      if (!b) return;
      b.callNative("app/version").then((r) => {
        const v = r && r.data;
        const el = document.querySelector(".about-item .text3");
        if (el && v) el.textContent = v;
      }).catch(() => {});
    } catch (e) {}
  }

  /* ------------------------------------------------------------------ sidebar */

  function fixSidebar() {
    if (!cfg.hideGameEntry) return;
    try {
      const game = document.querySelector('li[data-fold-key="game"], li.sidebar-game');
      if (!game) return;
      const avatar = document.querySelector('li[data-fold-key="space"]');
      const parent = game.parentElement;
      const next = game.nextElementSibling;
      if (avatar && parent && avatar.parentElement === parent && next && next.parentElement === parent) {
        parent.insertBefore(avatar, next);
      }
      game.remove();
    } catch (e) {}
  }

  function applyHomeTabs() {
    try {
      let recommend = null;
      let activeHidden = false;
      document.querySelectorAll(".app_home .vui_tabs--nav > .vui_tabs--nav-item").forEach((el) => {
        const text = el.textContent.trim();
        if (text === "推荐") {
          recommend = el;
          return;
        }
        const tab = HOME_TAB_KEYS.find((t) => t.label === text);
        const hidden = tab && cfg.hideHomeTabs.indexOf(tab.key) !== -1;
        if (hidden) {
          if (el.getAttribute("data-bila-hometab-hidden") !== "1") {
            el.setAttribute("data-bila-hometab-hidden", "1");
            el.style.display = "none";
          }
          if (el.classList.contains("vui_tabs--nav-item-active")) activeHidden = true;
        } else if (el.getAttribute("data-bila-hometab-hidden") === "1") {
          el.style.display = "";
          el.removeAttribute("data-bila-hometab-hidden");
        }
      });
      if (activeHidden && recommend) recommend.click();
    } catch (e) {}
  }

  /* ------------------------------------------------------------------ player AV id */

  const BV_ALPHABET = "FcwAPNKTMug3GV5Lj7EJnHpWsx4tb8haYeviqBz6rkCy12mUSDQX9RdoZf";

  function bvToAv(bvid) {
    if (!/^BV[0-9A-Za-z]{10}$/.test(bvid)) return "";
    const chars = bvid.split("");
    [chars[3], chars[9]] = [chars[9], chars[3]];
    [chars[4], chars[7]] = [chars[7], chars[4]];
    let tmp = 0n;
    for (let i = 3; i < chars.length; i++) {
      const index = BV_ALPHABET.indexOf(chars[i]);
      if (index < 0) return "";
      tmp = tmp * 58n + BigInt(index);
    }
    return String((tmp & 2251799813685247n) ^ 23442827791579n);
  }

  function playerAvId() {
    if (location.pathname !== "/player.html") return "";
    const params = new URLSearchParams(location.search);
    const aid = params.get("aid");
    if (aid && /^\d+$/.test(aid)) return "av" + aid;
    const bvid = params.get("bvid") || (document.querySelector(".app_video--detail-bvid .bvid") || {}).textContent || "";
    const decoded = bvToAv(bvid.trim());
    return decoded ? "av" + decoded : "";
  }

  function applyAvId() {
    try {
      const anchor = cfg.showAvId ? document.querySelector(".app_video--detail-bvid") : null;
      const text = anchor ? playerAvId() : "";
      document.querySelectorAll(".bila-avid").forEach((el) => {
        if (!text || el.parentElement !== anchor) el.remove();
      });
      if (!text) return;
      let el = anchor.querySelector(".bila-avid");
      if (!el) {
        el = document.createElement("span");
        el.className = "bila-avid";
        el.title = "点击复制 AV 号";
        el.addEventListener("click", () => {
          const value = el.dataset.avid;
          if (!value || !navigator.clipboard) return;
          navigator.clipboard.writeText(value).then(() => {
            el.textContent = "已复制";
            setTimeout(() => { el.textContent = el.dataset.avid; }, 1200);
          }).catch(() => {});
        });
        anchor.appendChild(el);
      }
      if (el.dataset.avid !== text) {
        el.dataset.avid = text;
        el.textContent = text;
      }
    } catch (e) {}
  }

  /* ------------------------------------------------------------------ system font */

  function decodeHex(hex) {
    try {
      const len = hex.length >> 1;
      const bytes = new Uint8Array(len);
      for (let i = 0; i < len; i++) bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
      return new TextDecoder("utf-8").decode(bytes);
    } catch (e) {
      return "";
    }
  }

  function applyFontVar() {
    try {
      const df = document.documentElement.getAttribute("data-font") || "";
      const prefix = "sysfont_";
      if (df.indexOf(prefix) === 0) {
        const name = decodeHex(df.slice(prefix.length));
        if (name) {
          document.documentElement.style.setProperty(
            "--bila-sysfont",
            '"' + name.replace(/"/g, "") + '", "Microsoft YaHei", "PingFang SC", sans-serif'
          );
        }
      } else {
        document.documentElement.style.removeProperty("--bila-sysfont");
      }
    } catch (e) {}
  }

  let expectedFontData = null;

  function applyConfiguredFont(force) {
    try {
      if (expectedFontData === null || force) {
        const b = bridge();
        if (!b) return;
        const cur = b.callNativeSync("config/getSystemFont");
        expectedFontData = cur && typeof cur.dataFont === "string" ? cur.dataFont : "";
      }
      if (expectedFontData && expectedFontData.indexOf("sysfont_") === 0 &&
          document.documentElement.getAttribute("data-font") !== expectedFontData) {
        document.documentElement.setAttribute("data-font", expectedFontData);
      }
    } catch (e) {}
  }

  /* ------------------------------------------------------------------ settings panel */

  const FEATURE_TOGGLES = [
    { key: "filterFeedAds", label: "接口层广告过滤（推荐流硬广 / 运营位）" },
    { key: "filterPromotedVideos", label: "推荐流隐藏推广视频（带稿件的商业推广）" },
    { key: "hidePageAds", label: "页面广告元素隐藏（CSS + 清扫）" },
    { key: "hideGameEntry", label: "隐藏侧栏「游戏」入口" },
    { key: "hideLivePgcCards", label: "推荐流隐藏直播 / 番剧 / 课程卡片" },
    { key: "hidePlayerOverlays", label: "播放器隐藏片尾推荐 / 充电 / 关注浮层" },
    { key: "hideCommentAds", label: "评论区去除商品推广" },
    { key: "cleanShareLinks", label: "分享链接去除跟踪参数" },
    { key: "showAvId", label: "播放页显示 AV 号" },
    { key: "blockTelemetry", label: "拦截埋点上报（data.bilibili.com 日志）" },
    { key: "stealthLive", label: "隐身进入直播间（不发送进房通知，弹幕以游客身份连接）" },
  ];

  function status(sec, key, text) {
    try {
      const el = sec.querySelector('[data-bila="' + key + '"]');
      if (el) el.textContent = text || "";
    } catch (e) {}
  }

  function renderFontChoice(sec) {
    const label = sec.querySelector('[data-bila="font-label"]');
    if (label) label.textContent = sec.__bilaFontName || "系统默认";
    sec.querySelectorAll("[data-bila-font-id]").forEach((node) => {
      node.classList.toggle("is-active", node.getAttribute("data-bila-font-id") === sec.__bilaFontId);
    });
  }

  function closeDropdown(pop) {
    pop.classList.remove("open", "bila-up");
  }

  function openDropdown(pop, scrollActive) {
    pop.classList.remove("bila-up");
    pop.classList.add("open");
    const scroller = pop.closest(".settings_content");
    const dropRect = pop.parentElement.getBoundingClientRect();
    const scrollerRect = scroller ? scroller.getBoundingClientRect() : { top: 0, bottom: window.innerHeight };
    const bottom = Math.min(window.innerHeight, scrollerRect.bottom);
    const top = Math.max(0, scrollerRect.top);
    const height = Math.min(pop.offsetHeight, 290);
    if (bottom - dropRect.bottom < height && dropRect.top - top > bottom - dropRect.bottom) {
      pop.classList.add("bila-up");
    }
    if (scrollActive) {
      const opt = pop.querySelector(".is-active");
      if (opt) pop.scrollTop = opt.offsetTop - pop.clientHeight / 2 + opt.offsetHeight / 2;
    }
  }

  function populateFonts(sec) {
    const btn = sec.querySelector('[data-bila="font-btn"]');
    const pop = sec.querySelector('[data-bila="font-pop"]');
    if (!btn || !pop) return;
    const b = bridge();
    if (!b) return;

    if (!sec.__bilaFonts) {
      let fonts = [];
      try { fonts = b.callNativeSync("system/getFontsInfo") || []; } catch (e) { return; }
      if (!Array.isArray(fonts) || fonts.length === 0) return;
      sec.__bilaFonts = fonts.filter((f) => f && f.id);
      pop.innerHTML = "";
      for (const font of sec.__bilaFonts) {
        const opt = document.createElement("div");
        opt.className = "dropdown_select--option cs_pointer";
        opt.setAttribute("data-bila-font-id", font.id);
        const title = document.createElement("div");
        title.className = "dropdown_select--option-title";
        title.textContent = font.name || font.id;
        opt.appendChild(title);
        opt.addEventListener("click", async (event) => {
          event.stopPropagation();
          await selectFont(sec, font);
          closeDropdown(pop);
        });
        pop.appendChild(opt);
      }
      btn.addEventListener("click", (event) => {
        event.stopPropagation();
        if (pop.classList.contains("open")) closeDropdown(pop);
        else openDropdown(pop, true);
      });
    }

    if (sec.__bilaFontId === undefined) {
      let current = null;
      try { current = b.callNativeSync("config/getSystemFont") || null; } catch (e) {}
      sec.__bilaFontId = current && current.id;
      sec.__bilaFontName = current && current.name;
      if (current && typeof current.dataFont === "string") expectedFontData = current.dataFont;
      renderFontChoice(sec);
    }
  }

  async function selectFont(sec, font) {
    const b = bridge();
    if (!b) return;
    status(sec, "font-status", "正在切换…");
    try {
      await b.callNative("config/setSystemFont", font);
      sec.__bilaFontId = font.id;
      sec.__bilaFontName = font.name || font.id;
      expectedFontData = font.dataFont || "";
      renderFontChoice(sec);
      status(sec, "font-status", "已切换：" + sec.__bilaFontName);
      applyConfiguredFont(true);
      applyFontVar();
    } catch (e) {
      status(sec, "font-status", "切换失败");
    }
  }

  const CDN_HOSTS = [
    { label: "默认（不替换）", host: "" },
    { label: "upos-sz-mirrorali.bilivideo.com", host: "upos-sz-mirrorali.bilivideo.com" },
    { label: "upos-sz-mirrorcos.bilivideo.com", host: "upos-sz-mirrorcos.bilivideo.com" },
    { label: "upos-sz-mirrorhw.bilivideo.com", host: "upos-sz-mirrorhw.bilivideo.com" },
    { label: "upos-sz-mirror08c.bilivideo.com", host: "upos-sz-mirror08c.bilivideo.com" },
    { label: "upos-sz-mirroraliov.bilivideo.com", host: "upos-sz-mirroraliov.bilivideo.com" },
    { label: "upos-hz-mirrorakam.akamaized.net", host: "upos-hz-mirrorakam.akamaized.net" },
  ];

  function buildEnhanceSection() {
    const sec = document.createElement("div");
    sec.className = "settings_content--item bila-enhance";

    let toggleHtml = "";
    for (const t of FEATURE_TOGGLES) {
      toggleHtml += `
  <label role="checkbox" class="vui_checkbox vui_checkbox--large vui_checkbox--pink mt_sm">
    <span class="vui_checkbox--input">
      <input type="checkbox" class="vui_checkbox--input-original" data-bila-toggle="${t.key}">
      <span class="vui_checkbox--input-box"></span>
    </span>
    <span class="vui_checkbox--label">${t.label}</span>
  </label>`;
    }

    let sidebarHtml = "";
    for (const s of SIDEBAR_KEYS) {
      sidebarHtml += `
  <label role="checkbox" class="vui_checkbox vui_checkbox--large vui_checkbox--pink mt_sm">
    <span class="vui_checkbox--input">
      <input type="checkbox" class="vui_checkbox--input-original" data-bila-side="${s.key}">
      <span class="vui_checkbox--input-box"></span>
    </span>
    <span class="vui_checkbox--label">${s.label}</span>
  </label>`;
    }

    let homeTabHtml = "";
    for (const t of HOME_TAB_KEYS) {
      homeTabHtml += `
  <label role="checkbox" class="vui_checkbox vui_checkbox--large vui_checkbox--pink mt_sm">
    <span class="vui_checkbox--input">
      <input type="checkbox" class="vui_checkbox--input-original" data-bila-hometab="${t.key}">
      <span class="vui_checkbox--input-box"></span>
    </span>
    <span class="vui_checkbox--label">${t.label}</span>
  </label>`;
    }

    sec.innerHTML = `
<h4 class="b_text mt_0">增强设置</h4>
<p class="b_text text3 mt_sm" data-bila="compat-warn" style="display:none;color:var(--brand_pink,#fb7299)"></p>
<div class="mt_md">
  <p class="b_text text2">字体选择：（支持系统任意字体）</p>
  <div class="bila-dropdown">
    <button type="button" class="vui_button dropdown_select--button mt_sm p_relative fs_4 text_ellipsis text_left" data-bila="font-btn">
      <span data-bila="font-label">系统默认</span>
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" class="dropdown_select--button--icon rotate_90 p_absolute"><path fill="none" stroke-linejoin="round" stroke-linecap="round" stroke-width="145.067" stroke="currentColor" d="m341.333 170.667 341.334 341.332-341.334 341.335"></path></svg>
    </button>
    <div class="bila-dropdown-pop" data-bila="font-pop"></div>
  </div>
  <span class="b_text text3" data-bila="font-status"></span>
</div>
<div class="mt_md">
  <p class="b_text text2">自动更新：</p>
  <label role="checkbox" class="vui_checkbox vui_checkbox--large vui_checkbox--pink mt_sm">
    <span class="vui_checkbox--input">
      <input type="checkbox" class="vui_checkbox--input-original" data-bila="noupdate">
      <span class="vui_checkbox--input-box"></span>
    </span>
    <span class="vui_checkbox--label">禁止检查 / 下载更新</span>
  </label>
</div>
<div class="mt_md">
  <p class="b_text text2">伪装版本号（留空使用真实版本）：</p>
  <div class="flex_start mt_sm">
    <input type="text" class="vui_input text1" data-bila="fakever" placeholder="例如 1.21.0" style="width:240px;max-width:100%">
  </div>
</div>
<div class="mt_md">
  <p class="b_text text2">视频 CDN 线路（留空使用默认）：</p>
  <div class="bila-dropdown mt_sm">
    <input type="text" class="vui_input text1" data-bila="cdn-host" placeholder="例如 upos-sz-mirrorcos.bilivideo.com">
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" class="dropdown_select--button--icon rotate_90 p_absolute"><path fill="none" stroke-linejoin="round" stroke-linecap="round" stroke-width="145.067" stroke="currentColor" d="m341.333 170.667 341.334 341.332-341.334 341.335"></path></svg>
    <div class="bila-dropdown-pop" data-bila="cdn-pop"></div>
  </div>
  <p class="b_text text3 mt_sm">保存后对新打开的视频生效</p>
</div>
<div class="mt_md">
  <p class="b_text text2">过滤与界面<span class="b_text text3" style="margin-left:8px">部分选项重启后生效</span></p>
${toggleHtml}
  <p class="b_text text2 mt_md">侧栏精简：</p>
${sidebarHtml}
  <p class="b_text text2 mt_md">首页顶部标签：</p>
${homeTabHtml}
</div>
<div class="mt_md">
  <p class="b_text text2">推荐屏蔽：</p>
  <p class="b_text text3 mt_sm">标题关键字（每行一个；/正则/flags 形式按正则匹配）</p>
  <textarea class="vui_input text1 mt_sm" data-bila="block-keywords" rows="4" placeholder="每行一个关键字或 /pattern/flags"></textarea>
  <p class="b_text text3 mt_sm">UP 主名（每行一个；/正则/flags 形式按正则匹配）</p>
  <textarea class="vui_input text1 mt_sm" data-bila="block-upnames" rows="3" placeholder="每行一个 UP 主名或 /pattern/flags"></textarea>
  <p class="b_text text3 mt_sm">推荐理由（如“已关注”“1万点赞”；同样支持正则）</p>
  <textarea class="vui_input text1 mt_sm" data-bila="block-reasons" rows="3" placeholder="每行一个推荐理由或 /pattern/flags"></textarea>
  <p class="b_text text3 mt_sm">UP 主 mid（每行一个数字）</p>
  <textarea class="vui_input text1 mt_sm" data-bila="block-mids" rows="3" placeholder="每行一个 mid"></textarea>
  <div class="flex_start mt_sm">
    <span class="b_text text3">最短时长（秒，0 关闭）：</span>
    <input type="text" class="vui_input text1" data-bila="min-duration" style="width:100px;margin-left:8px" placeholder="0">
  </div>
  <div class="flex_start mt_sm">
    <span class="b_text text3">最低播放量（0 关闭）：</span>
    <input type="text" class="vui_input text1" data-bila="min-views" style="width:100px;margin-left:8px" placeholder="0">
  </div>
  <div class="flex_start mt_sm">
    <span class="b_text text3">最长发布天数（0 关闭）：</span>
    <input type="text" class="vui_input text1" data-bila="max-age-days" style="width:100px;margin-left:8px" placeholder="0">
  </div>
</div>
<div class="mt_md">
  <p class="b_text text2">自定义 CSS：</p>
  <textarea class="vui_input text1 mt_sm" data-bila="custom-css" rows="8" placeholder="/* 自定义样式，保存后立即生效 */"></textarea>
</div>
<div class="mt_md">
  <label role="checkbox" class="vui_checkbox vui_checkbox--large vui_checkbox--pink">
    <span class="vui_checkbox--input">
      <input type="checkbox" class="vui_checkbox--input-original" data-bila="safe-mode">
      <span class="vui_checkbox--input-box"></span>
    </span>
    <span class="vui_checkbox--label">下次启动临时禁用全部增强（仅一次）</span>
  </label>
</div>
<div class="mt_md flex_start">
  <button type="button" class="vui_button" data-bila="save">保存</button>
  <span class="b_text text3" data-bila="save-status" style="margin-left:8px"></span>
</div>`;

    // Client stylesheet draws checked state via label class, not input:checked
    sec.addEventListener("change", (event) => {
      const input = event.target;
      if (input.type !== "checkbox") return;
      const label = input.closest("label.vui_checkbox");
      if (label) label.classList.toggle("vui_checkbox--checked", input.checked);
    });

    const cdnInput = sec.querySelector('[data-bila="cdn-host"]');
    const cdnPop = sec.querySelector('[data-bila="cdn-pop"]');
    for (const item of CDN_HOSTS) {
      const opt = document.createElement("div");
      opt.className = "dropdown_select--option cs_pointer";
      opt.setAttribute("data-bila-cdn-host", item.host);
      const title = document.createElement("div");
      title.className = "dropdown_select--option-title";
      title.textContent = item.label;
      opt.appendChild(title);
      opt.addEventListener("click", (event) => {
        event.stopPropagation();
        cdnInput.value = item.host;
        opt.classList.add("is-active");
        opt.parentElement.querySelectorAll("[data-bila-cdn-host]").forEach((el) => {
          if (el !== opt) el.classList.remove("is-active");
        });
        closeDropdown(cdnPop);
      });
      cdnPop.appendChild(opt);
    }
    const openCdnPop = () => {
      cdnPop.querySelectorAll("[data-bila-cdn-host]").forEach((el) => {
        el.classList.toggle("is-active", el.getAttribute("data-bila-cdn-host") === cdnInput.value);
      });
      openDropdown(cdnPop);
    };
    cdnInput.addEventListener("focus", openCdnPop);
    cdnInput.addEventListener("click", openCdnPop);
    document.addEventListener("click", (event) => {
      document.querySelectorAll(".bila-enhance .bila-dropdown-pop.open").forEach((pop) => {
        if (!pop.parentElement.contains(event.target)) closeDropdown(pop);
      });
    }, true);
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        document.querySelectorAll(".bila-enhance .bila-dropdown-pop.open").forEach(closeDropdown);
      }
    });

    const btn = sec.querySelector('[data-bila="save"]');
    btn.addEventListener("click", async () => {
      const b = bridge();
      if (!b) return;
      status(sec, "save-status", "保存中…");
      try {
        const payload = {
          disableUpdate: sec.querySelector('[data-bila="noupdate"]').checked,
          fakeVersion: sec.querySelector('[data-bila="fakever"]').value.trim(),
          cdnHost: sec.querySelector('[data-bila="cdn-host"]').value.trim(),
          blockKeywords: sec.querySelector('[data-bila="block-keywords"]').value.split(/\r?\n/).map((s) => s.trim()).filter((s) => s),
          blockUpNames: sec.querySelector('[data-bila="block-upnames"]').value.split(/\r?\n/).map((s) => s.trim()).filter((s) => s),
          blockReasons: sec.querySelector('[data-bila="block-reasons"]').value.split(/\r?\n/).map((s) => s.trim()).filter((s) => s),
          blockMids: sec.querySelector('[data-bila="block-mids"]').value.split(/\r?\n/).map((s) => parseInt(s.trim(), 10)).filter((n) => Number.isInteger(n) && n > 0),
          hideSidebarKeys: [...sec.querySelectorAll("[data-bila-side]")].filter((el) => el.checked).map((el) => el.getAttribute("data-bila-side")),
          hideHomeTabs: [...sec.querySelectorAll("[data-bila-hometab]")].filter((el) => el.checked).map((el) => el.getAttribute("data-bila-hometab")),
          minDuration: Math.max(0, parseInt(sec.querySelector('[data-bila="min-duration"]').value, 10) || 0),
          minViews: Math.max(0, parseInt(sec.querySelector('[data-bila="min-views"]').value, 10) || 0),
          maxAgeDays: Math.max(0, parseInt(sec.querySelector('[data-bila="max-age-days"]').value, 10) || 0),
          customCss: sec.querySelector('[data-bila="custom-css"]').value,
          safeModeOnce: sec.querySelector('[data-bila="safe-mode"]').checked,
        };
        for (const t of FEATURE_TOGGLES) {
          const el = sec.querySelector('[data-bila-toggle="' + t.key + '"]');
          payload[t.key] = el ? el.checked : true;
        }
        await b.callNative("store/setData", "bilienhance.settings", payload);
        readCfg();
        applyStyles();
        status(sec, "save-status", "已保存");
        applyVersion();
      } catch (e) {
        status(sec, "save-status", "保存失败");
      }
    });

    return sec;
  }

  function syncEnhanceSection(sec) {
    try {
      const warn = sec.querySelector('[data-bila="compat-warn"]');
      if (warn) {
        if (cfg.compat && !cfg.compat.verified) {
          warn.style.display = "";
          warn.textContent = "当前客户端版本 " + cfg.compat.app + " 未经验证，部分增强可能失效";
        } else {
          warn.style.display = "none";
        }
      }
      sec.querySelector('[data-bila="noupdate"]').checked = !!cfg.disableUpdate;
      sec.querySelector('[data-bila="fakever"]').value = cfg.fakeVersion || "";
      sec.querySelector('[data-bila="cdn-host"]').value = cfg.cdnHost || "";
      for (const t of FEATURE_TOGGLES) {
        const el = sec.querySelector('[data-bila-toggle="' + t.key + '"]');
        if (el) el.checked = cfg[t.key] !== false;
      }
      sec.querySelector('[data-bila="block-keywords"]').value = (cfg.blockKeywords || []).join("\n");
      sec.querySelector('[data-bila="block-upnames"]').value = (cfg.blockUpNames || []).join("\n");
      sec.querySelector('[data-bila="block-reasons"]').value = (cfg.blockReasons || []).join("\n");
      sec.querySelector('[data-bila="block-mids"]').value = (cfg.blockMids || []).join("\n");
      sec.querySelectorAll("[data-bila-side]").forEach((el) => {
        el.checked = (cfg.hideSidebarKeys || []).indexOf(el.getAttribute("data-bila-side")) !== -1;
      });
      sec.querySelectorAll("[data-bila-hometab]").forEach((el) => {
        el.checked = (cfg.hideHomeTabs || []).indexOf(el.getAttribute("data-bila-hometab")) !== -1;
      });
      sec.querySelector('[data-bila="min-duration"]').value = cfg.minDuration || 0;
      sec.querySelector('[data-bila="min-views"]').value = cfg.minViews || 0;
      sec.querySelector('[data-bila="max-age-days"]').value = cfg.maxAgeDays || 0;
      sec.querySelector('[data-bila="custom-css"]').value = cfg.customCss || "";
      sec.querySelector('[data-bila="safe-mode"]').checked = !!cfg.safeModeOnce;
      // Sync checked class to match input state
      sec.querySelectorAll('input[type="checkbox"]').forEach((input) => {
        const label = input.closest("label.vui_checkbox");
        if (label) label.classList.toggle("vui_checkbox--checked", input.checked);
      });
    } catch (e) {}
  }

  function removeNativeFontBlock() {
    try {
      const theme = document.querySelector(".theme-item");
      if (!theme) return;
      const p = Array.prototype.find.call(theme.querySelectorAll("p"), (el) =>
        (el.textContent || "").trim().indexOf("字体选择") === 0
      );
      if (!p) return;
      const block = p.closest(".mt_md");
      if (block) block.style.display = "none";
    } catch (e) {}
  }

  function enforceSettingsActive() {
    try {
      const sec = document.querySelector(".bila-enhance");
      const nav = document.querySelector("nav.settings_catalog");
      const btn = nav && nav.querySelector(".bila-enhance-nav");
      const scroller = document.querySelector(".settings_content");
      const theme = document.querySelector(".theme-item");
      if (!sec || !nav || !btn || !scroller || !theme) return;
      const ours = scroller.scrollTop + 80 < theme.offsetTop;
      if (ours) {
        nav.classList.add("bila-ours-active");
        if (!btn.classList.contains("active")) btn.classList.add("active");
      } else {
        nav.classList.remove("bila-ours-active");
        btn.classList.remove("active");
      }
    } catch (e) {}
  }
  function ensureSettings() {
    if (location.hash.indexOf("/page/settings") === -1) return;
    const padding = document.querySelector(".settings_content--padding");
    if (!padding) return;

    let sec = padding.querySelector(".bila-enhance");
    if (!sec) {
      sec = buildEnhanceSection();
      readCfg();
      syncEnhanceSection(sec);
    }

    const login = padding.querySelector(".settings_content--item.login-item");
    if (login && login.parentElement === padding) {
      const prev = sec.previousElementSibling;
      // compare by class, not identity: Vue may recreate the login node, and moving
      // the section then would cancel an in-flight smooth scroll.
      if (!prev || !prev.classList.contains("login-item")) padding.insertBefore(sec, login.nextSibling);
    } else if (sec.parentElement !== padding || sec !== padding.firstElementChild) {
      padding.insertBefore(sec, padding.firstElementChild);
    }

    populateFonts(sec);

    const nav = document.querySelector("nav.settings_catalog");
    if (nav && !nav.querySelector(".bila-enhance-nav")) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "settings_catalog--item text_ellipsis bila-enhance-nav";
      btn.textContent = "增强设置";
      btn.addEventListener("click", () => {
        try {
          const scroller = document.querySelector(".settings_content");
          if (scroller) scroller.scrollTo({ top: Math.max(sec.offsetTop - 60, 0), behavior: "smooth" });
          setTimeout(enforceSettingsActive, 30);
        } catch (e) {}
      });
      nav.insertBefore(btn, nav.firstElementChild);
      nav.addEventListener("click", () => setTimeout(enforceSettingsActive, 0), true);
      // The native "常规设置" anchor points at .login-item (the personal-info block),
      // which is already at scrollTop 0; with 增强设置 inserted above it the click looks
      // like a no-op. Re-anchor it to the actual 常规设置 heading.
      nav.addEventListener("click", (event) => {
        const item = event.target && event.target.closest && event.target.closest(".settings_catalog--item");
        if (!item || item.classList.contains("bila-enhance-nav")) return;
        if ((item.textContent || "").trim() !== "常规设置") return;
        event.preventDefault();
        event.stopImmediatePropagation();
        const scroller = document.querySelector(".settings_content");
        const theme = document.querySelector(".theme-item");
        if (scroller && theme) {
          scroller.scrollTo({ top: Math.max(theme.offsetTop - 60, 0), behavior: "smooth" });
        }
        setTimeout(enforceSettingsActive, 120);
        setTimeout(enforceSettingsActive, 400);
      }, true);
      const scroller = document.querySelector(".settings_content");
      if (scroller) scroller.addEventListener("scroll", () => { scrollQuietUntil = Date.now() + 700; setTimeout(enforceSettingsActive, 0); }, true);
    }
  }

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
