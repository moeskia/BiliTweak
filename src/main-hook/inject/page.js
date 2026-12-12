"use strict";
const { cfg, state, bridge } = require("./config");
const { SETTINGS } = require("../shared/settings-schema");

const HOME_TABS = SETTINGS.find((entry) => entry.key === "hideHomeTabs").options;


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
      const tab = HOME_TABS.find((t) => t.label === text);
      const hidden = tab && cfg.hideHomeTabs.indexOf(tab.value) !== -1;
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

function applyConfiguredFont(force) {
  try {
    if (state.expectedFontData === null || force) {
      const b = bridge();
      if (!b) return;
      const cur = b.callNativeSync("config/getSystemFont");
      state.expectedFontData = cur && typeof cur.dataFont === "string" ? cur.dataFont : "";
    }
    const current = document.documentElement.getAttribute("data-font") || "";
    if (state.expectedFontData !== null &&
        (state.expectedFontData.indexOf("sysfont_") === 0 || current.indexOf("sysfont_") === 0) &&
        current !== state.expectedFontData) {
      document.documentElement.setAttribute("data-font", state.expectedFontData);
    }
  } catch (e) {}
}


module.exports = { fixSidebar, applyHomeTabs, applyAvId, applyConfiguredFont, applyFontVar };
