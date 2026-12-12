"use strict";

// ---------------------------------------------------------------- 空降助手（BilibiliSponsorBlock）

const { cfg, state: cfgState, readCfg } = require("./config");
const { SB_SERVERS, SB_CATEGORIES } = require("../shared/settings-schema");

const REQUEST_TIMEOUT = 8000;
const PROBE_TIMEOUT = 4000;

const state = {
  installed: false,
  active: false,
  server: "",
  bvid: "",
  cid: "",
  key: "",
  raw: null,
  loaded: false,
  segments: [],
  handled: new Set(),
  noticed: new Set(),
  video: null,
  listener: null,
  mute: null,
  mutedUuid: "",
  notice: null,
  noticeTimer: 0,
  skipBtn: null,
  skipBtnUuid: "",
  markerSig: "",
  requestId: 0,
  requesting: false,
  attempts: 0,
  retryAt: 0,
};

const cache = new Map();

let serverInfo = null;

function fallbackInfo() {
  return { servers: SB_SERVERS, source: "内置列表" };
}

// 校验 IPC 返回的 { servers, source }；无效时回退内置列表且不缓存，保留下次重试
function sbServerInfo() {
  if (!serverInfo) {
    try {
      const b = window.biliBridgePc || (window.parent !== window && window.parent.biliBridgePc);
      const v = b && b.callNativeSync("store/getData", "bilitweak.sbServers");
      if (v && Array.isArray(v.servers)) {
        const items = v.servers.filter((s) => s && typeof s.url === "string" && typeof s.label === "string");
        if (items.length) serverInfo = { servers: items, source: typeof v.source === "string" ? v.source : "内置列表" };
      }
    } catch (e) {}
  }
  return serverInfo || fallbackInfo();
}

function sbServers() {
  return sbServerInfo().servers;
}

// 存储值不在当前列表中（节点下线）时按首项处理
function currentServer() {
  const list = sbServers();
  return list.find((s) => s.url === cfg.sbServer) || list[0];
}

function sbServerUrl() {
  return currentServer().url;
}

function categoryName(category) {
  const item = SB_CATEGORIES.find((option) => option.value === category);
  return item ? item.label : category;
}

function formatTime(seconds) {
  const total = Math.max(0, Math.floor(seconds));
  return Math.floor(total / 60) + ":" + String(total % 60).padStart(2, "0");
}

function playerContainer() {
  return document.querySelector(".bpx-player-container") ||
    document.querySelector(".app_video--player") || document.body;
}

function currentIds() {
  const params = new URLSearchParams(location.search);
  let bvid = params.get("bvid") || "";
  let cid = params.get("cid") || "";
  try {
    const manifest = window.biliPlayer && typeof window.biliPlayer.getManifest === "function"
      ? window.biliPlayer.getManifest() : null;
    if (manifest) {
      if (manifest.bvid) bvid = manifest.bvid;
      if (manifest.cid) cid = String(manifest.cid);
    }
  } catch (e) {}
  if (!bvid) {
    const el = document.querySelector(".app_video--detail-bvid .bvid");
    const match = el && (el.textContent || "").match(/BV[0-9A-Za-z]{10}/);
    if (match) bvid = match[0];
  }
  return { bvid, cid };
}

function hashPrefix(text) {
  if (!window.crypto || !crypto.subtle) return Promise.resolve("");
  return crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)).then((buf) => {
    const bytes = new Uint8Array(buf);
    let hex = "";
    for (const b of bytes) hex += (b < 16 ? "0" : "") + b.toString(16);
    return hex.slice(0, 4);
  });
}

// 超时覆盖响应体读取，避免慢速流把调用方一直挂住。
async function fetchWithTimeout(url, ms, handler) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    const res = await fetch(url, { cache: "no-store", mode: "cors", signal: controller.signal });
    return handler ? await handler(res) : res;
  } finally {
    clearTimeout(timer);
  }
}

/* ------------------------------------------------------------------ 片段数据 */

function applyFiltered() {
  const raw = Array.isArray(state.raw) ? state.raw : [];
  state.segments = raw.filter((segment) => {
    if (!segment || !Array.isArray(segment.segment) || segment.segment.length < 2) return false;
    const [start, end] = segment.segment;
    if (typeof start !== "number" || typeof end !== "number") return false;
    // full 片段为 [0,0]，poi 为 [t,t]；其余必须是有效区间
    if (segment.actionType !== "full" && (segment.actionType === "poi" ? end < start : end <= start)) return false;
    return !segment.cid || String(segment.cid) === String(state.cid);
  }).sort((a, b) => a.segment[0] - b.segment[0]);
  state.markerSig = "";
}

function requestSegments() {
  const requestId = ++state.requestId;
  const bvid = state.bvid;
  const server = state.server;
  state.requesting = true;
  state.attempts++;
  return hashPrefix(bvid).then((prefix) => {
    if (!prefix) throw new Error("hash unavailable");
    return fetchWithTimeout(server + "/api/skipSegments/" + prefix, REQUEST_TIMEOUT, (res) => {
      if (!res.ok) throw new Error("http " + res.status);
      return res.json();
    });
  }).then((json) => {
    if (requestId !== state.requestId || bvid !== state.bvid || server !== state.server) return;
    if (!Array.isArray(json)) throw new Error("unexpected payload");
    const item = json.find((entry) => entry && entry.videoID === bvid);
    const segments = item && Array.isArray(item.segments) ? item.segments : [];
    cache.set(server + "|" + bvid, segments);
    state.raw = segments;
    state.loaded = true;
    applyFiltered();
    updateMarkers();
  }).catch(() => {
    if (requestId === state.requestId) state.retryAt = Date.now() + 2000 * 2 ** (state.attempts - 1);
  }).finally(() => {
    if (requestId === state.requestId) state.requesting = false;
  });
}

/* ------------------------------------------------------------------ 静音 */

function muteVideo() {
  if (state.mute || !state.video) return;
  state.mute = { muted: state.video.muted };
  state.video.muted = true;
}

function restoreMute() {
  if (!state.mute) return;
  try {
    if (state.video) state.video.muted = state.mute.muted;
  } catch (e) {}
  state.mute = null;
  state.mutedUuid = "";
}

/* ------------------------------------------------------------------ 提示与按钮 */

function removeNotice() {
  clearTimeout(state.noticeTimer);
  state.noticeTimer = 0;
  if (state.notice) {
    state.notice.remove();
    state.notice = null;
  }
}

function showNotice(text, undoStart) {
  try {
    removeNotice();
    const notice = document.createElement("div");
    notice.className = "bila-sb-notice";
    const label = document.createElement("span");
    label.textContent = text;
    notice.appendChild(label);
    if (typeof undoStart === "number") {
      const undo = document.createElement("button");
      undo.type = "button";
      undo.className = "bila-sb-undo";
      undo.textContent = "撤销";
      undo.addEventListener("click", () => {
        if (state.video) state.video.currentTime = undoStart;
        removeNotice();
      });
      notice.appendChild(undo);
    }
    playerContainer().appendChild(notice);
    state.notice = notice;
    state.noticeTimer = setTimeout(() => {
      notice.style.opacity = "0";
      state.noticeTimer = setTimeout(removeNotice, 300);
    }, 4000);
  } catch (e) {}
}

function showSkipNotice(segment) {
  const [start, end] = segment.segment;
  showNotice("已跳过 " + categoryName(segment.category) + " (" + formatTime(start) + "-" + formatTime(end) + ")", start);
}

function removeSkipButton() {
  if (state.skipBtn) {
    state.skipBtn.remove();
    state.skipBtn = null;
    state.skipBtnUuid = "";
  }
}

function showSkipButton(segment) {
  if (state.skipBtn && state.skipBtnUuid === segment.UUID) return;
  removeSkipButton();
  try {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "bila-sb-skip";
    button.textContent = "跳过当前片段";
    button.addEventListener("click", () => {
      try { if (state.video) state.video.currentTime = segment.segment[1]; } catch (e) {}
      state.handled.add(segment.UUID);
      showSkipNotice(segment);
      removeSkipButton();
    });
    playerContainer().appendChild(button);
    state.skipBtn = button;
    state.skipBtnUuid = segment.UUID;
  } catch (e) {}
}

/* ------------------------------------------------------------------ 进度条标注 */

function markerHosts() {
  return [
    document.querySelector(".bpx-player-progress"),
    document.querySelector(".bpx-player-shadow-progress-area"),
  ].filter(Boolean);
}

function clearMarkers() {
  document.querySelectorAll(".bila-sb-marker-wrap").forEach((el) => el.remove());
  state.markerSig = "";
}

function updateMarkers() {
  if (!cfg.sponsorBlock || !state.segments.length || !state.video) {
    clearMarkers();
    return;
  }
  const duration = state.video.duration;
  if (!duration || !Number.isFinite(duration)) return;
  const hosts = markerHosts();
  if (!hosts.length) return;
  const sig = duration.toFixed(3) + "|" + state.segments.map((segment) =>
    segment.UUID + ":" + segment.category + ":" + segment.segment.join(",")).join(";");
  if (sig === state.markerSig && hosts.every((host) => host.querySelector(".bila-sb-marker-wrap"))) return;
  clearMarkers();
  for (const host of hosts) {
    const wrap = document.createElement("div");
    wrap.className = "bila-sb-marker-wrap";
    for (const segment of state.segments) {
      if (segment.actionType === "full") continue;
      const [start, end] = segment.segment;
      const block = document.createElement("div");
      block.className = "bila-sb-marker";
      block.style.left = (start / duration) * 100 + "%";
      block.style.width = segment.actionType === "poi" ? "4px" : ((end - start) / duration) * 100 + "%";
      block.style.background = "var(--sb-category-" + segment.category + ", #808080)";
      block.title = categoryName(segment.category) + " (" + formatTime(start) + "-" + formatTime(end) + ")";
      wrap.appendChild(block);
    }
    host.appendChild(wrap);
  }
  state.markerSig = sig;
}

/* ------------------------------------------------------------------ 时间轴处理 */

function doSkip(segment) {
  try {
    if (state.video) state.video.currentTime = segment.segment[1];
  } catch (e) {}
  state.handled.add(segment.UUID);
  showSkipNotice(segment);
  removeSkipButton();
}

function onTimeUpdate() {
  try {
    if (!cfg.sponsorBlock || !state.video || !state.segments.length) return;
    const time = state.video.currentTime;
    for (const item of state.segments) {
      if (item.actionType !== "full" || cfg.sbCategories.indexOf(item.category) === -1 || state.noticed.has("full|" + item.UUID)) continue;
      state.noticed.add("full|" + item.UUID);
      showNotice("本视频整体为" + categoryName(item.category) + "内容");
    }
    let segment = null;
    for (const item of state.segments) {
      if (item.actionType === "full" || item.actionType === "poi") continue;
      // 回到片段之前才允许再次自动跳；撤销跳回的是片段起点，不会触发
      if (time < item.segment[0] - 0.3) state.handled.delete(item.UUID);
      if (cfg.sbCategories.indexOf(item.category) === -1) continue;
      if (time >= item.segment[0] && time < item.segment[1]) {
        segment = item;
        break;
      }
    }
    if (state.mute && (!segment || segment.actionType !== "mute" || segment.UUID !== state.mutedUuid)) {
      restoreMute();
    }
    if (!segment) {
      removeSkipButton();
      return;
    }
    const action = segment.actionType || "skip";
    const [start, end] = segment.segment;
    if (action === "skip") {
      if (state.handled.has(segment.UUID)) {
        removeSkipButton();
        return;
      }
      if (time < start + 1) {
        doSkip(segment);
      } else {
        showSkipButton(segment);
      }
    } else if (action === "mute") {
      removeSkipButton();
      if (!state.mute) {
        muteVideo();
        state.mutedUuid = segment.UUID;
        if (!state.noticed.has("mute|" + segment.UUID)) {
          state.noticed.add("mute|" + segment.UUID);
          showNotice("已静音 " + categoryName(segment.category) + " (" + formatTime(start) + "-" + formatTime(end) + ")");
        }
      }
    } else {
      removeSkipButton();
    }
  } catch (e) {}
}

function bindVideo() {
  const video = document.querySelector("video");
  if (!video || video === state.video) return;
  try {
    if (state.video && state.listener) state.video.removeEventListener("timeupdate", state.listener);
    restoreMute();
  } catch (e) {}
  state.video = video;
  state.listener = onTimeUpdate;
  video.addEventListener("timeupdate", state.listener);
}

/* ------------------------------------------------------------------ 生命周期 */

function removePlayerUi() {
  restoreMute();
  removeNotice();
  removeSkipButton();
  clearMarkers();
}

function teardown() {
  state.requestId++;
  state.active = false;
  state.key = "";
  state.bvid = "";
  state.cid = "";
  state.server = "";
  state.raw = null;
  state.loaded = false;
  state.requesting = false;
  state.attempts = 0;
  state.retryAt = 0;
  state.segments = [];
  state.handled.clear();
  state.noticed.clear();
  removePlayerUi();
}

function changeVideo(bvid, cid) {
  state.requestId++;
  state.requesting = false;
  state.attempts = 0;
  state.retryAt = 0;
  state.key = bvid + "|" + cid;
  state.bvid = bvid;
  state.cid = cid;
  state.handled.clear();
  state.noticed.clear();
  removePlayerUi();
  const cached = cache.get(state.server + "|" + bvid);
  state.raw = cached || null;
  state.loaded = !!cached;
  applyFiltered();
  updateMarkers();
  if (!state.loaded) requestSegments();
}

function sync() {
  try {
    if (location.pathname !== "/player.html") return;
    if (!cfgState.cfgLoaded) readCfg();
    if (!cfg.sponsorBlock) {
      if (state.active) teardown();
      return;
    }
    state.active = true;
    const server = sbServerUrl();
    if (state.server && state.server !== server) {
      state.key = "";
      state.raw = null;
      state.loaded = false;
      state.segments = [];
      state.handled.clear();
      state.noticed.clear();
      removePlayerUi();
    }
    state.server = server;
    const ids = currentIds();
    if (!ids.bvid) return;
    const key = ids.bvid + "|" + ids.cid;
    if (key !== state.key) changeVideo(ids.bvid, ids.cid);
    else if (!state.loaded && !state.requesting && state.attempts < 3 && Date.now() >= state.retryAt) requestSegments();
    bindVideo();
    updateMarkers();
  } catch (e) {}
}

function onSettingsChange(channel) {
  if (channel === "bilitweak/sbServersChange") serverInfo = null;
  if (!cfg.sponsorBlock) {
    teardown();
    return;
  }
  sync();
  onTimeUpdate();
}

function install() {
  if (state.installed || location.pathname !== "/player.html") return;
  state.installed = true;
  sync();
  setInterval(sync, 900);
}

/* ------------------------------------------------------------------ 服务器测速 */

async function probeServers() {
  const results = [];
  await Promise.all(sbServers().map(async (server) => {
    const result = { url: server.url, label: server.label, latency: null, status: "ok" };
    try {
      const ready = await fetchWithTimeout(server.url + "/api/ready", PROBE_TIMEOUT, (res) => res.ok);
      if (!ready) {
        result.status = "fail";
        results.push(result);
        return;
      }
      const started = performance.now();
      const probe = await fetchWithTimeout(server.url + "/api/skipSegments/0000", PROBE_TIMEOUT, async (res) => {
        if (!res.ok) return { status: "fail" };
        const latency = Math.round(performance.now() - started);
        let json;
        try {
          json = await res.json();
        } catch (e) {
          return { status: "format" };
        }
        const valid = Array.isArray(json) && json.every((item) =>
          item && typeof item.videoID === "string" && Array.isArray(item.segments));
        return valid ? { status: "ok", latency } : { status: "format" };
      });
      result.status = probe.status;
      result.latency = probe.latency ?? null;
    } catch (e) {
      result.status = e && e.name === "AbortError" ? "timeout" : "fail";
    }
    results.push(result);
  }));
  return results;
}

module.exports = { install, onSettingsChange, probeServers, sbServers, sbServerInfo, currentServer };
