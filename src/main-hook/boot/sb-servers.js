"use strict";

// ---------------------------------------------------------------- SponsorBlock server list

const fs = require("fs");
const path = require("path");
const { ROOT, log } = require("./log");
const { cfg, broadcast } = require("./settings");
const { SB_SERVERS, normalizeSbServer } = require("../shared/settings-schema");

// 主源失败时用备源（国内镜像）；name 供设置面板显示
const SOURCES = [
  { name: "GitHub 主源", url: "https://raw.githubusercontent.com/BilibiliSponsorBlock/server_list/main/data/servers.json" },
  { name: "nkbe.top 镜像", url: "https://nkbe.top/bilisponsorblock/servers.v4.json" },
];
const CACHE_FILE = path.join(ROOT, "sb-servers.json");
const REGIONS = { "CN-GZ": "广州", HK: "香港", TW: "台湾" };
const MAX_SERVER_LIST_BYTES = 256 * 1024;

let list = SB_SERVERS;
let source = "内置列表";

// 上游 schema v4 → [{ label, url }]；无可用项返回 null
function parse(text) {
  let json;
  try { json = JSON.parse(text); } catch (e) { return null; }
  if (!json || !Array.isArray(json.servers)) return null;
  const out = [];
  for (const s of json.servers) {
    const url = s && typeof s.url === "string" ? normalizeSbServer(s.url) : "";
    if (!url || out.some((item) => item.url === url)) continue;
    const region = typeof s.region === "string" ? s.region.trim() : "";
    out.push({ label: (s.role === "primary" ? "主站" : "镜像") + (region ? " " + (REGIONS[region] || region) : ""), url });
    if (out.length >= 50) break;
  }
  return out.length ? out : null;
}

function fetchText(net, url) {
  return new Promise((resolve, reject) => {
    const req = net.request(url);
    const timer = setTimeout(() => { req.abort(); reject(new Error("timeout")); }, 10000);
    req.on("response", (res) => {
      if (res.statusCode !== 200) {
        clearTimeout(timer);
        req.abort();
        return reject(new Error("http " + res.statusCode));
      }
      const chunks = [];
      let size = 0;
      res.on("data", (chunk) => {
        size += chunk.length;
        if (size > MAX_SERVER_LIST_BYTES) {
          clearTimeout(timer);
          req.abort();
          reject(new Error("body too large"));
          return;
        }
        chunks.push(chunk);
      });
      res.on("end", () => { clearTimeout(timer); resolve(Buffer.concat(chunks).toString("utf8")); });
      res.on("error", (e) => { clearTimeout(timer); reject(e); });
    });
    req.on("error", (e) => { clearTimeout(timer); reject(e); });
    req.end();
  });
}

async function refresh(net) {
  let error = "";
  for (const item of SOURCES) {
    try {
      const text = await fetchText(net, item.url);
      const parsed = parse(text);
      if (!parsed) throw new Error("bad payload");
      list = parsed;
      source = item.name;
      try {
        fs.mkdirSync(ROOT, { recursive: true });
        fs.writeFileSync(CACHE_FILE, text);
      } catch (e) {}
      broadcast("bilitweak/sbServersChange", info());
      log("sb servers updated:", list.length, "from", item.url);
      return;
    } catch (e) {
      error = (e && e.message) || String(e);
    }
  }
  log("sb servers fetch failed:", error);
}

function install(electron) {
  try {
    const cached = parse(fs.readFileSync(CACHE_FILE, "utf8"));
    if (cached) {
      list = cached;
      source = "本地缓存";
    }
  } catch (e) {}
  electron.app.once("browser-window-created", () => {
    if (cfg.sponsorBlock) refresh(electron.net);
  });
}

function info() {
  return { servers: list, source };
}

module.exports = { install, info, parse };
