"use strict";

function normalizeCdnHost(value) {
  const host = value.trim().toLowerCase();
  return host.length <= 253 && /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host) ? host : "";
}

// BilibiliSponsorBlock 公共节点（顺序即面板显示顺序，首项为默认线路）
const SB_SERVERS = [
  { label: "主站 SG", url: "https://bsb.prts.cc" },
  { label: "主站", url: "https://bsb.mugendaimewtype.com" },
  { label: "镜像 广州", url: "https://120-25-171-215.sslip.io" },
  { label: "镜像 Cloudflare", url: "https://bsb.958008.xyz" },
  { label: "镜像 香港", url: "https://bsb.nekoha149.dpdns.org" },
  { label: "镜像 台湾", url: "https://bsb.yqu.moe" },
  { label: "镜像 Cloudflare", url: "https://bsb.9612306.xyz" },
  { label: "镜像 EdgeOne", url: "https://eo.bsb.9612306.xyz" },
  { label: "镜像 EdgeOne", url: "https://bsb.nkbe.top" },
];

function normalizeSbServer(value) {
  const url = value.trim().replace(/\/+$/, "");
  return SB_SERVERS.some((server) => server.url === url) ? url : "";
}

// 类别中文名沿用上游 BilibiliSponsorBlock 配置
const SB_CATEGORIES = [
  { value: "sponsor", label: "广告" },
  { value: "selfpromo", label: "自我推广" },
  { value: "exclusive_access", label: "品牌合作" },
  { value: "interaction", label: "互动提醒" },
  { value: "intro", label: "片头" },
  { value: "outro", label: "片尾" },
  { value: "preview", label: "预览/回顾" },
  { value: "filler", label: "闲聊" },
  { value: "music_offtopic", label: "非音乐部分" },
  { value: "poi_highlight", label: "精彩时刻" },
];

const GROUPS = [
  { id: "basic", title: "基础" },
  { id: "ads", title: "广告过滤" },
  { id: "page", title: "页面精简" },
  { id: "privacy", title: "播放与隐私" },
  { id: "sponsor", title: "空降助手" },
  { id: "block", title: "推荐屏蔽" },
  { id: "advanced", title: "高级" },
];

const SETTINGS = [
  { key: "disableUpdate", type: "bool", def: false, ui: { kind: "check", el: "noupdate" }, group: "basic" },
  { key: "fakeVersion", type: "string", def: "", trim: true, ui: { kind: "text", el: "fakever" }, group: "basic" },
  { key: "cdnHost", type: "string", def: "", trim: true, normalize: normalizeCdnHost, ui: { kind: "text", el: "cdn-host" }, group: "basic" },
  { key: "systemFont", type: "object", def: null, public: false },
  { key: "filterFeedAds", type: "bool", def: true, label: "接口层广告过滤", hint: "推荐流硬广、运营位", ui: "toggle", group: "ads" },
  { key: "filterPromotedVideos", type: "bool", def: true, label: "推荐流隐藏推广视频", hint: "带稿件的商业推广", ui: "toggle", group: "ads" },
  { key: "hidePageAds", type: "bool", def: true, label: "页面广告元素隐藏", hint: "CSS 隐藏与清扫", ui: "toggle", group: "ads" },
  { key: "hideGameEntry", type: "bool", def: true, label: "隐藏侧栏「游戏」入口", ui: "toggle", group: "page" },
  { key: "hideLivePgcCards", type: "bool", def: false, label: "推荐流隐藏直播、番剧、课程卡片", ui: "toggle", group: "ads" },
  { key: "hidePlayerOverlays", type: "bool", def: true, label: "播放器隐藏片尾浮层", hint: "推荐、充电、关注", ui: "toggle", group: "privacy" },
  { key: "hideCommentAds", type: "bool", def: true, label: "评论区去除商品推广", ui: "toggle", group: "ads" },
  { key: "cleanShareLinks", type: "bool", def: true, label: "分享链接去除跟踪参数", ui: "toggle", group: "privacy" },
  { key: "showAvId", type: "bool", def: true, label: "播放页显示 AV 号", ui: "toggle", group: "privacy" },
  { key: "blockTelemetry", type: "bool", def: false, label: "拦截埋点上报", hint: "data.bilibili.com 日志", ui: "toggle", group: "privacy" },
  { key: "stealthLive", type: "bool", def: false, label: "隐身进入直播间", hint: "不发送进房通知，弹幕以游客身份连接", ui: "toggle", group: "privacy" },
  { key: "sponsorBlock", type: "bool", def: true, label: "自动跳过片段", hint: "BilibiliSponsorBlock 数据", ui: "toggle", group: "sponsor" },
  {
    key: "sbCategories", type: "keys",
    def: ["sponsor", "selfpromo", "exclusive_access", "interaction", "intro", "outro", "preview", "filler", "music_offtopic"],
    ui: { kind: "group", attr: "data-bila-sb-category", label: "处理类别" }, group: "sponsor",
    options: SB_CATEGORIES,
  },
  { key: "sbServer", type: "string", def: "", trim: true, normalize: normalizeSbServer, ui: { kind: "dropdown", el: "sb-server" }, group: "sponsor" },
  { key: "blockKeywords", type: "strings", def: [], ui: { kind: "lines", el: "block-keywords" }, group: "block" },
  { key: "blockUpNames", type: "strings", def: [], ui: { kind: "lines", el: "block-upnames" }, group: "block" },
  { key: "blockReasons", type: "strings", def: [], ui: { kind: "lines", el: "block-reasons" }, group: "block" },
  { key: "blockMids", type: "ids", def: [], ui: { kind: "intLines", el: "block-mids" }, group: "block" },
  {
    key: "hideSidebarKeys", type: "keys", def: [], ui: { kind: "group", attr: "data-bila-side", label: "侧栏" }, group: "page",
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
    key: "hideHomeTabs", type: "keys", def: [], ui: { kind: "group", attr: "data-bila-hometab", label: "首页标签" }, group: "page",
    options: [
      { value: "live", label: "直播" },
      { value: "hot", label: "热门" },
      { value: "bangumi", label: "追番" },
      { value: "cinema", label: "影视" },
    ],
  },
  { key: "minDuration", type: "int", def: 0, ui: { kind: "number", el: "min-duration" }, group: "block" },
  { key: "minViews", type: "int", def: 0, ui: { kind: "number", el: "min-views" }, group: "block" },
  { key: "maxAgeDays", type: "int", def: 0, ui: { kind: "number", el: "max-age-days" }, group: "block" },
  // Custom CSS is limited to 64 KB.
  { key: "customCss", type: "string", def: "", max: 65536, ui: { kind: "text", el: "custom-css" }, group: "advanced" },
  { key: "safeModeOnce", type: "bool", def: false, ui: { kind: "check", el: "safe-mode" }, group: "advanced" },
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

module.exports = { SETTINGS, GROUPS, SB_SERVERS, SB_CATEGORIES, defaults, normalize };
