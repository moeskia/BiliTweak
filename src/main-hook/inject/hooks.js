"use strict";

// ---------------------------------------------------------------- request hooks

const { cfg, state, readCfg } = require("./config");
const { hasBlockRules, scrubFeed } = require("./feed");
const { scrubComments } = require("./comments");
const { isFeedUrl, isReplyUrl, scrubPlayurl, isPlayurlUrl, isApiUrl, rewrite, isTelemetryUrl } = require("./api");
const { LIVE_FAKE, isLiveFakeUrl, isDanmuInfoUrl, anonymousDanmu } = require("./live");

function install() {
  const origFetch = window.fetch;
  if (typeof origFetch === "function") {
    window.fetch = function (input, init) {
      const url = typeof input === "string" ? input : (input && input.url) || "";
      if (isLiveFakeUrl(url)) {
        return Promise.resolve(new Response(LIVE_FAKE, { status: 200, headers: { "content-type": "application/json" } }));
      }
      if (cfg.blockTelemetry && isTelemetryUrl(url)) {
        if (url.indexOf("event.cnf") !== -1) {
          return Promise.resolve(new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
        }
        return Promise.resolve(new Response(null, { status: 204 }));
      }
      if (cfg.stealthLive && isDanmuInfoUrl(url)) {
        state.liveAnonymous = false;
        return anonymousDanmu(url).then((res) => res || origFetch.apply(window, arguments));
      }
      const p = origFetch.apply(this, arguments);
      if (!isApiUrl(url)) return p;
      return p.then((res) => {
        try {
          return res.clone().text().then((t) => {
            const nt = rewrite(t, url);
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
      let u = String(url);
      if (isLiveFakeUrl(u)) {
        u = "data:application/json," + LIVE_FAKE;
      } else if (cfg.blockTelemetry && isTelemetryUrl(u)) {
        u = "data:application/json,{}";
      }
      this.__bili_url = u;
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
              const u = self.__bili_url || self.responseURL;
              if (typeof r === "string") return self.__bili_filter(r);
              if (r && typeof r === "object" && isApiUrl(u)) {
                if (!state.cfgLoaded) readCfg();
                if (cfg.filterFeedAds || cfg.filterPromotedVideos || (isFeedUrl(u) && (hasBlockRules() || cfg.hideLivePgcCards))) {
                  scrubFeed(r, isFeedUrl(u));
                }
                if (isReplyUrl(u) && cfg.hideCommentAds) {
                  scrubComments(r);
                }
                if (cfg.cdnHost && isPlayurlUrl(u)) scrubPlayurl(r);
              }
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
            return rewrite(t, u);
          } catch (e) {
            return t;
          }
        },
      });
      arguments[1] = u;
    } catch (e) {}
    return xo.apply(this, arguments);
  };

  // sendBeacon wrapper for telemetry
  try {
    const origBeacon = navigator.sendBeacon;
    if (typeof origBeacon === "function") {
      navigator.sendBeacon = function (url, data) {
        if (cfg.blockTelemetry && isTelemetryUrl(url)) return true;
        return origBeacon.call(navigator, url, data);
      };
    }
  } catch (e) {}
}

module.exports = { install };
