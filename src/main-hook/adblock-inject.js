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
.bila-enhance .bila-dropdown{position:relative;display:inline-block;width:240px;max-width:100%}
.bila-enhance .bila-dropdown .dropdown_select--button{width:100%}
.bila-enhance .bila-dropdown-pop{display:none;position:absolute;left:0;top:calc(100% + 4px);width:100%;min-width:220px;max-height:290px;overflow-y:auto;background:var(--bg2,#fff);border:1px solid var(--line_regular,#e3e5e7);border-radius:8px;box-shadow:0 0 30px rgba(0,0,0,.1);padding:8px 0;z-index:50}
.bila-enhance .bila-dropdown-pop.open{display:block}
.bila-enhance .bila-dropdown-pop .dropdown_select--option{padding:8px 16px;cursor:pointer}
.bila-enhance .bila-dropdown-pop .dropdown_select--option:hover{background:rgba(128,128,128,.08)}
.bila-enhance .bila-dropdown-pop .dropdown_select--option.is-active .dropdown_select--option-title{color:var(--brand_pink,#fb7299)}\nnav.settings_catalog.bila-ours-active .settings_catalog--item.active:not(.bila-enhance-nav){color:var(--text2,#61666d)!important;font-weight:400!important}\nnav.settings_catalog.bila-ours-active .settings_catalog--item.active:not(.bila-enhance-nav)::before{display:none!important}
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

  function status(sec, key, text) {
    try {
      const el = sec.querySelector('[data-bila="' + key + '"]');
      if (el) el.textContent = text || "";
    } catch (e) {}
  }

  function setFontStatus(sec, text) {
    status(sec, "font-status", text || "");
  }

  function populateFonts(sec) {
    const btn = sec.querySelector('[data-bila="font-btn"]');
    const label = sec.querySelector('[data-bila="font-label"]');
    const pop = sec.querySelector('[data-bila="font-pop"]');
    if (!btn || !label || !pop) return;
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
          pop.classList.remove("open");
        });
        pop.appendChild(opt);
      }
      btn.addEventListener("click", (event) => {
        event.stopPropagation();
        pop.classList.toggle("open");
      });
      document.addEventListener("click", (event) => {
        if (!sec.contains(event.target)) pop.classList.remove("open");
      }, true);
    }

    if (sec.__bilaFontId === undefined) {
      let current = null;
      try { current = b.callNativeSync("config/getSystemFont") || null; } catch (e) {}
      sec.__bilaFontId = current && current.id;
      sec.__bilaFontName = current && current.name;
      if (current && typeof current.dataFont === "string") expectedFontData = current.dataFont;
    }
    label.textContent = sec.__bilaFontName || "系统默认";
    pop.querySelectorAll("[data-bila-font-id]").forEach((node) => {
      node.classList.toggle("is-active", node.getAttribute("data-bila-font-id") === sec.__bilaFontId);
    });
  }

  async function selectFont(sec, font) {
    const b = bridge();
    if (!b) return;
    setFontStatus(sec, "正在切换…");
    try {
      await b.callNative("config/setSystemFont", font);
      sec.__bilaFontId = font.id;
      sec.__bilaFontName = font.name || font.id;
      expectedFontData = font.dataFont || "";
      const label = sec.querySelector('[data-bila="font-label"]');
      if (label) label.textContent = font.name || font.id;
      sec.querySelectorAll("[data-bila-font-id]").forEach((node) => {
        node.classList.toggle("is-active", node.getAttribute("data-bila-font-id") === font.id);
      });
      setFontStatus(sec, "已切换：" + (font.name || font.id));
      applyConfiguredFont(true);
      applyFontVar();
    } catch (e) {
      setFontStatus(sec, "切换失败");
    }
  }

  function buildEnhanceSection() {
    const sec = document.createElement("div");
    sec.className = "settings_content--item bila-enhance";
    sec.innerHTML = `
<h4 class="b_text mt_0">增强设置</h4>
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
  <label role="checkbox" class="vui_checkbox vui_checkbox--large vui_checkbox--pink">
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
    <button type="button" class="vui_button" data-bila="save" style="margin-left:8px">保存</button>
    <span class="b_text text3" data-bila="save-status" style="margin-left:8px"></span>
  </div>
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

    return sec;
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
      sec.querySelector('[data-bila="noupdate"]').checked = !!cfg.disableUpdate;
      sec.querySelector('[data-bila="fakever"]').value = cfg.fakeVersion || "";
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
    ensureSettings();
    enforceSettingsActive();
    removeNativeFontBlock();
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
  setInterval(() => { if (Date.now() < scrollQuietUntil) return; try { tick(); } catch (e) {} }, 1500);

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













