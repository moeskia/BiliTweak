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

