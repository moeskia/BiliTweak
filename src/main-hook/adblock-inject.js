(() => {
  "use strict";
  if (window.__BILI_ADBLOCK_V2__) return;
  Object.defineProperty(window, "__BILI_ADBLOCK_V2__", { value: 1, enumerable: false });

  /* ------------------------------------------------------------------ feed filtering */

  const AD_GOTO = /^(ad|ad_|ad-|banner|banner_)/i;
  const AD_TYPE = /^(ad|banner)(_|$)|_(ad|banner)(_|$)/i;
  const HIT_HINT = /"business_info"|"business_card"|"is_ad"\s*:\s*true|"goto"\s*:\s*"ad/;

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

  function scrub(j) {
    if (!j || typeof j !== "object") return false;
    let changed = false;
    const containers = [];
    if (j.data && typeof j.data === "object") containers.push(j.data);
    containers.push(j);
    for (const d of containers) {
      if (!d || typeof d !== "object") continue;
      if (d.business_card) { d.business_card = null; changed = true; }
      for (const k of ["item", "items", "list"]) {
        if (Array.isArray(d[k])) {
          const before = d[k].length;
          const kept = d[k].filter((x) => !isAdItem(x));
          if (kept.length !== before) { d[k] = kept; changed = true; }
        }
      }
    }
    return changed;
  }

  function rewrite(text) {
    if (typeof text !== "string" || !HIT_HINT.test(text)) return text;
    try {
      const j = JSON.parse(text);
      if (scrub(j)) return JSON.stringify(j);
    } catch (e) {}
    return text;
  }

  function isApiUrl(u) {
    if (typeof u !== "string") return false;
    return (
      u.indexOf("/top/feed") !== -1 ||
      u.indexOf("/web-interface/") !== -1 ||
      u.indexOf("/index/top") !== -1 ||
      u.indexOf("/x/v2/feed") !== -1 ||
      u.indexOf("/pgc/page/index") !== -1 ||
      u.indexOf("business_card") !== -1
    );
  }

  const origFetch = window.fetch;
  if (typeof origFetch === "function") {
    window.fetch = function (input, init) {
      const url = typeof input === "string" ? input : (input && input.url) || "";
      const p = origFetch.apply(this, arguments);
      if (!isApiUrl(url)) return p;
      return p.then((res) => {
        try {
          return res.clone().text().then((t) => {
            const nt = rewrite(t);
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
      this.__bili_url = String(url);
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
              if (typeof r === "string") return self.__bili_filter(r);
              if (r && typeof r === "object") scrub(r);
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
            return rewrite(t);
          } catch (e) {
            return t;
          }
        },
      });
    } catch (e) {}
    return xo.apply(this, arguments);
  };

  /* ------------------------------------------------------------------ styles */

  const CSS = `
.ad-area,.picture-ad-card,.ad-floor,.bili-ad,.popup-ad{display:none!important}
li.sidebar-game,li[data-fold-key="game"]{display:none!important}
html[data-font^="sysfont_"] body,
html[data-font^="sysfont_"] .font_regular,
html[data-font^="sysfont_"] .font_medium,
html[data-font^="sysfont_"] input,
html[data-font^="sysfont_"] textarea,
html[data-font^="sysfont_"] button,
html[data-font^="sysfont_"] select{font-family:var(--bila-sysfont)!important}
.bila-enhance .bila-row{margin-top:14px}
.bila-enhance .bila-select,.bila-enhance .bila-input{background:rgba(128,128,128,.12);border:1px solid rgba(128,128,128,.35);border-radius:4px;padding:4px 8px;color:inherit;font:inherit;max-width:100%;min-width:240px}
.bila-enhance .bila-btn{background:rgba(128,128,128,.15);border:1px solid rgba(128,128,128,.4);border-radius:4px;padding:4px 12px;color:inherit;font:inherit;cursor:pointer;margin-left:8px}
.bila-enhance .bila-check{display:inline-flex;align-items:center;gap:6px}
`;

  function injectStyle() {
    try {
      if (document.getElementById("bila-adblock-style")) return;
      const style = document.createElement("style");
      style.id = "bila-adblock-style";
      style.textContent = CSS;
      (document.head || document.documentElement).appendChild(style);
    } catch (e) {}
  }
  injectStyle();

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
    try {
      document.querySelectorAll(AD_SELECTOR).forEach((n) => {
        const host = n.closest(".bili-video-card") || n.closest(".app_home--video-item") || n;
        if (host) host.style.display = "none";
      });
    } catch (e) {}
  }

  /* ------------------------------------------------------------------ bridge + config */

  let cfg = { disableUpdate: false, fakeVersion: "" };

  function bridge() {
    return window.biliBridgePc || null;
  }

  function readCfg() {
    try {
      const b = bridge();
      if (!b) return cfg;
      const v = b.callNativeSync("store/getData", "biliadblock.settings");
      if (v && typeof v === "object") {
        cfg.disableUpdate = !!v.disableUpdate;
        cfg.fakeVersion = typeof v.fakeVersion === "string" ? v.fakeVersion : "";
      }
    } catch (e) {}
    return cfg;
  }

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

  function applyConfiguredFont() {
    try {
      const b = bridge();
      if (!b) return;
      const cur = b.callNativeSync("config/getSystemFont");
      const df = cur && cur.dataFont;
      if (typeof df === "string" && df.indexOf("sysfont_") === 0 &&
          document.documentElement.getAttribute("data-font") !== df) {
        document.documentElement.setAttribute("data-font", df);
      }
    } catch (e) {}
  }

  /* ------------------------------------------------------------------ settings panel */

  function status(sec, key, text) {
    try {
      const el = sec.querySelector('[data-bila="' + key + '"]');
      if (el) el.textContent = text || "";
    } catch (e) {}
  }

  function populateFonts(sec) {
    const sel = sec.querySelector('[data-bila="font"]');
    if (!sel || sel.options.length > 0) return;
    const b = bridge();
    if (!b) return;
    let fonts = [];
    try { fonts = b.callNativeSync("system/getFontsInfo") || []; } catch (e) { return; }
    if (!Array.isArray(fonts) || fonts.length === 0) return;
    let current = null;
    try { current = b.callNativeSync("config/getSystemFont") || null; } catch (e) {}
    const frag = document.createDocumentFragment();
    for (const f of fonts) {
      if (!f || !f.id) continue;
      const opt = document.createElement("option");
      opt.value = f.id;
      opt.textContent = f.name || f.id;
      frag.appendChild(opt);
    }
    sel.appendChild(frag);
    if (current && current.id) sel.value = current.id;
    sel.addEventListener("change", async () => {
      const font = fonts.find((x) => x.id === sel.value);
      if (!font) return;
      status(sec, "font-status", "正在切换…");
      try {
        await b.callNative("config/setSystemFont", font);
        status(sec, "font-status", "已切换：" + (font.name || font.id));
        applyFontVar();
      } catch (e) {
        status(sec, "font-status", "切换失败");
      }
    });
  }

  function buildEnhanceSection() {
    const sec = document.createElement("div");
    sec.className = "settings_content--item bila-enhance";
    sec.innerHTML = `
<h4 class="b_text mt_0">增强设置</h4>
<div class="bila-row">
  <p class="b_text text2">字体选择（支持系统任意字体）</p>
  <select class="bila-select" data-bila="font"></select>
  <span class="b_text text3" data-bila="font-status"></span>
</div>
<div class="bila-row">
  <p class="b_text text2">自动更新</p>
  <label class="bila-check"><input type="checkbox" data-bila="noupdate"> 禁止检查 / 下载更新</label>
</div>
<div class="bila-row">
  <p class="b_text text2">伪装版本号（留空使用真实版本）</p>
  <input class="bila-input" type="text" data-bila="fakever" placeholder="例如 1.21.0">
  <button class="bila-btn" data-bila="save">保存</button>
  <span class="b_text text3" data-bila="save-status"></span>
</div>`;

    const cb = sec.querySelector('[data-bila="noupdate"]');
    const input = sec.querySelector('[data-bila="fakever"]');
    const btn = sec.querySelector('[data-bila="save"]');

    cb.addEventListener("change", () => {
      cfg.disableUpdate = cb.checked;
    });
    input.addEventListener("input", () => {
      cfg.fakeVersion = input.value.trim();
    });
    btn.addEventListener("click", async () => {
      cfg.disableUpdate = cb.checked;
      cfg.fakeVersion = input.value.trim();
      const b = bridge();
      if (!b) return;
      status(sec, "save-status", "保存中…");
      try {
        await b.callNative("store/setData", "biliadblock.settings", {
          disableUpdate: cfg.disableUpdate,
          fakeVersion: cfg.fakeVersion,
        });
        status(sec, "save-status", "已保存");
        applyVersion();
      } catch (e) {
        status(sec, "save-status", "保存失败");
      }
    });

    populateFonts(sec);
    return sec;
  }

  function ensureSettings() {
    if (location.hash.indexOf("/page/settings") === -1) return;
    const padding = document.querySelector(".settings_content--padding");
    if (!padding) return;

    let sec = padding.querySelector(".bila-enhance");
    if (!sec) {
      sec = buildEnhanceSection();
      padding.insertBefore(sec, padding.firstElementChild);
      readCfg();
      sec.querySelector('[data-bila="noupdate"]').checked = !!cfg.disableUpdate;
      sec.querySelector('[data-bila="fakever"]').value = cfg.fakeVersion || "";
    } else {
      populateFonts(sec);
    }

    const nav = document.querySelector("nav.settings_catalog");
    if (nav && !nav.querySelector(".bila-enhance-nav")) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "settings_catalog--item text_ellipsis bila-enhance-nav";
      btn.textContent = "增强设置";
      btn.addEventListener("click", () => {
        try {
          nav.querySelectorAll(".settings_catalog--item").forEach((b) => b.classList.remove("active"));
          btn.classList.add("active");
          sec.scrollIntoView({ behavior: "smooth", block: "start" });
        } catch (e) {}
      });
      nav.insertBefore(btn, nav.firstElementChild);
      nav.addEventListener("click", (event) => {
        if (!btn.contains(event.target)) btn.classList.remove("active");
      }, true);
    }
  }

  /* ------------------------------------------------------------------ driver */

  let scheduled = false;
  function tick() {
    fixSidebar();
    ensureSettings();
    applyConfiguredFont();
    applyFontVar();
    sweepAds();
  }
  function schedule() {
    if (scheduled) return;
    scheduled = true;
    setTimeout(() => { scheduled = false; tick(); }, 60);
  }

  // coarse fallback: rAF/mutations can be throttled while the window is hidden
  setInterval(() => { try { tick(); } catch (e) {} }, 1500);

  function start() {
    readCfg();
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
      readCfg();
      tick();
      applyVersion();
      clearInterval(timer);
    } else if (++tries > 100) {
      clearInterval(timer);
    }
  }, 200);
})();

