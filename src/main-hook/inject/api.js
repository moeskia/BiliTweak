"use strict";

// ---------------------------------------------------------------- API rewriting

const { cfg, state, readCfg } = require("./config");
const { HIT_HINT, REPLY_HIT, hasBlockRules, scrubFeed } = require("./feed");
const { scrubComments } = require("./comments");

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
  if (!state.cfgLoaded) readCfg();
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

module.exports = { isFeedUrl, isReplyUrl, scrubPlayurl, isPlayurlUrl, isApiUrl, rewrite, isTelemetryUrl };
