(() => {
  "use strict";
  if (window.__BILI_ADBLOCK_V1__) return;
  Object.defineProperty(window, "__BILI_ADBLOCK_V1__", { value: 1, enumerable: false });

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

  // XHR: shadow responseText/response on the instance so the payload is filtered
  // before the framework's own handlers read it (no listener-order race).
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

  const AD_SELECTOR = [
    ".bili-video-card__info--ad",
    ".bili-video-card__info--ad-img",
    ".bili-video-card__info--creative-img",
    ".bili-ad-card",
    ".bili-banner-ad",
    ".banner-card",
    "[data-report^='business']"
  ].join(",");

  function sweep() {
    try {
      document.querySelectorAll(AD_SELECTOR).forEach((n) => {
        const host = n.closest(".bili-video-card") || n.closest(".app_home--video-item") || n;
        if (host) host.style.display = "none";
      });
    } catch (e) {}
  }

  try {
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", sweep, { once: true });
    else sweep();
    new MutationObserver(sweep).observe(document.documentElement || document, { childList: true, subtree: true });
  } catch (e) {}
})();