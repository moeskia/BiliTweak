"use strict";

function normalizeCdnHost(value) {
  const host = value.trim().toLowerCase();
  return host.length <= 253 && /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host) ? host : "";
}

const SETTINGS = [
  { key: "disableUpdate", type: "bool", def: false, ui: { kind: "check", el: "noupdate" } },
  { key: "fakeVersion", type: "string", def: "", trim: true, ui: { kind: "text", el: "fakever" } },
  { key: "cdnHost", type: "string", def: "", trim: true, normalize: normalizeCdnHost, ui: { kind: "text", el: "cdn-host" } },
  { key: "systemFont", type: "object", def: null, public: false },
  { key: "filterFeedAds", type: "bool", def: true, label: "接口层广告过滤（推荐流硬广 / 运营位）", ui: "toggle" },
  { key: "filterPromotedVideos", type: "bool", def: true, label: "推荐流隐藏推广视频（带稿件的商业推广）", ui: "toggle" },
  { key: "hidePageAds", type: "bool", def: true, label: "页面广告元素隐藏（CSS + 清扫）", ui: "toggle" },
  { key: "hideGameEntry", type: "bool", def: true, label: "隐藏侧栏「游戏」入口", ui: "toggle" },
  { key: "hideLivePgcCards", type: "bool", def: false, label: "推荐流隐藏直播 / 番剧 / 课程卡片", ui: "toggle" },
  { key: "hidePlayerOverlays", type: "bool", def: true, label: "播放器隐藏片尾推荐 / 充电 / 关注浮层", ui: "toggle" },
  { key: "hideCommentAds", type: "bool", def: true, label: "评论区去除商品推广", ui: "toggle" },
  { key: "cleanShareLinks", type: "bool", def: true, label: "分享链接去除跟踪参数", ui: "toggle" },
  { key: "showAvId", type: "bool", def: true, label: "播放页显示 AV 号", ui: "toggle" },
  { key: "blockTelemetry", type: "bool", def: false, label: "拦截埋点上报（data.bilibili.com 日志）", ui: "toggle" },
  { key: "stealthLive", type: "bool", def: false, label: "隐身进入直播间（不发送进房通知，弹幕以游客身份连接）", ui: "toggle" },
  { key: "blockKeywords", type: "strings", def: [], ui: { kind: "lines", el: "block-keywords" } },
  { key: "blockUpNames", type: "strings", def: [], ui: { kind: "lines", el: "block-upnames" } },
  { key: "blockReasons", type: "strings", def: [], ui: { kind: "lines", el: "block-reasons" } },
  { key: "blockMids", type: "ids", def: [], ui: { kind: "intLines", el: "block-mids" } },
  {
    key: "hideSidebarKeys", type: "keys", def: [], ui: { kind: "group", attr: "data-bila-side" },
    options: [
      { value: "selected", label: "精选" },
      { value: "dynamic", label: "动态" },
      { value: "mine", label: "我的" },
      { value: "upload", label: "投稿" },
      { value: "message", label: "消息" },
      { value: "theme", label: "主题" },
    ],
  },
  {
    key: "hideHomeTabs", type: "keys", def: [], ui: { kind: "group", attr: "data-bila-hometab" },
    options: [
      { value: "live", label: "直播" },
      { value: "hot", label: "热门" },
      { value: "bangumi", label: "追番" },
      { value: "cinema", label: "影视" },
    ],
  },
  { key: "minDuration", type: "int", def: 0, ui: { kind: "number", el: "min-duration" } },
  { key: "minViews", type: "int", def: 0, ui: { kind: "number", el: "min-views" } },
  { key: "maxAgeDays", type: "int", def: 0, ui: { kind: "number", el: "max-age-days" } },
  // Custom CSS is limited to 64 KB.
  { key: "customCss", type: "string", def: "", max: 65536, ui: { kind: "text", el: "custom-css" } },
  { key: "safeModeOnce", type: "bool", def: false, ui: { kind: "check", el: "safe-mode" } },
];

function defaults() {
  const out = {};
  for (const entry of SETTINGS) out[entry.key] = Array.isArray(entry.def) ? entry.def.slice() : entry.def;
  return out;
}

function normalize(entry, value) {
  switch (entry.type) {
    case "bool":
      return typeof value === "boolean" ? value : undefined;
    case "string": {
      if (typeof value !== "string") return undefined;
      let out = entry.trim ? value.trim() : value;
      if (entry.max) out = out.slice(0, entry.max);
      return entry.normalize ? entry.normalize(out) : out;
    }
    case "int":
      return typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.floor(value)) : undefined;
    case "strings":
      // At most 500 rules, each truncated to 100 characters.
      return Array.isArray(value) ? value
        .filter((item) => typeof item === "string")
        .map((item) => item.slice(0, 100))
        .filter((item) => item.length > 0)
        .slice(0, 500) : undefined;
    case "ids":
      // At most 2000 positive integer UP主 IDs.
      return Array.isArray(value) ? value.filter((item) => Number.isInteger(item) && item > 0).slice(0, 2000) : undefined;
    case "keys": {
      if (!Array.isArray(value)) return undefined;
      const out = [];
      for (const item of value) {
        if (typeof item === "string" && entry.options.some((option) => option.value === item) && out.indexOf(item) === -1) out.push(item);
      }
      return out;
    }
    case "object":
      return value !== null && typeof value === "object" ? value : undefined;
    default:
      return undefined;
  }
}

module.exports = { SETTINGS, defaults, normalize };
