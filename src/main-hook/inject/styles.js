"use strict";
const { cfg, bridge } = require("./config");


/* ------------------------------------------------------------------ styles */

const CSS_BASE = `
html[data-font^="sysfont_"] body,
html[data-font^="sysfont_"] .font_regular,
html[data-font^="sysfont_"] .font_medium,
html[data-font^="sysfont_"] input,
html[data-font^="sysfont_"] textarea,
html[data-font^="sysfont_"] button,
html[data-font^="sysfont_"] select{font-family:var(--bila-sysfont)!important}
.v_gallery .v_gallery--screen--pic[data-bila-image-tools]{transform:translate3d(-50%,-50%,0) var(--bila-image-transform,translate(0,0) rotate(0) scale(1))!important;transform-origin:center!important;transition:none!important;cursor:grab!important}
.v_gallery .v_gallery--screen--pic[data-bila-dragging]{cursor:grabbing!important}
.v_gallery .bila-comment-image-tools{position:absolute;left:50%;display:flex;align-items:center;gap:8px;max-width:calc(100% - 24px);padding:8px 10px;border:1px solid rgba(255,255,255,.18);border-radius:10px;background:rgba(24,24,28,.82);backdrop-filter:blur(12px);color:#fff;font:inherit;box-shadow:0 2px 12px rgba(0,0,0,.25);z-index:974;user-select:none;transform:translateX(-50%)}
.v_gallery .bila-comment-image-tools[hidden]{display:none!important}
.v_gallery .bila-comment-image-tools button{min-width:34px;height:32px;padding:0 9px;border:0;border-radius:6px;background:rgba(255,255,255,.12);color:inherit;font:inherit;font-weight:600;cursor:pointer}
.v_gallery .bila-comment-image-tools button:disabled{opacity:.5;cursor:default}
.v_gallery .bila-comment-image-tools button:enabled:hover{background:rgba(255,255,255,.22)}
.bila-enhance .bila-dropdown{position:relative;display:block;width:240px;max-width:100%}
.bila-enhance .bila-dropdown:has([data-bila="cdn-host"]){width:260px;max-width:100%}
.bila-enhance .bila-dropdown input[data-bila="cdn-host"]{width:100%;box-sizing:border-box;padding:0 30px 0 10px;color:var(--text2);text-overflow:ellipsis}
.bila-enhance .bila-dropdown>svg.dropdown_select--button--icon{right:11px;top:9px;pointer-events:none;color:var(--text2)}
.bila-enhance .bila-dropdown .dropdown_select--button{width:100%}
.bila-enhance .bila-dropdown:has([data-bila="font-btn"]){width:260px}
.bila-enhance .bila-dropdown:has([data-bila="font-btn"]) .dropdown_select--button{width:100%}
.bila-enhance .bila-dropdown-pop{display:none;position:absolute;left:0;top:calc(100% + 4px);width:100%;box-sizing:border-box;max-height:290px;overflow-y:auto;background:var(--bg2,#fff);border:1px solid var(--line_regular,#e3e5e7);border-radius:8px;box-shadow:0 0 30px rgba(0,0,0,.1);padding:8px 0;z-index:50}
.bila-enhance .bila-dropdown-pop.open{display:block}
.bila-enhance .bila-dropdown-pop.bila-up{top:auto;bottom:calc(100% + 4px)}
.bila-enhance .bila-dropdown-pop .dropdown_select--option{padding:8px 16px;cursor:pointer}
.bila-enhance .bila-dropdown-pop .dropdown_select--option:hover{background:rgba(128,128,128,.08)}
.bila-enhance .bila-dropdown-pop .dropdown_select--option.is-active{background-color:var(--graph_bg_thick)}
nav.settings_catalog.bila-ours-active .settings_catalog--item.active:not(.bila-enhance-nav){color:var(--text2,#61666d)!important;font-weight:400!important}
nav.settings_catalog.bila-ours-active .settings_catalog--item.active:not(.bila-enhance-nav)::before{display:none!important}
.bila-enhance label.vui_checkbox{display:flex;width:fit-content;align-items:flex-start}
.bila-enhance label.vui_checkbox .vui_checkbox--input{margin-top:4px}
.bila-enhance textarea.vui_input{display:block;font-family:inherit;font-size:14px;width:100%;box-sizing:border-box;resize:none;height:auto!important;min-height:72px;padding:8px 12px;line-height:18px}
html[data-font^="sysfont_"] .bila-enhance textarea[data-bila="custom-css"],
.bila-enhance textarea[data-bila="custom-css"]{font-family:Consolas,monospace!important;font-size:12px;min-height:106px}
.bila-enhance .bila-group-title{font-weight:600;color:var(--text1)}
.bila-enhance .bila-group-title .b_text,.bila-enhance .bila-group-title .bila-hint{font-weight:400}
.bila-enhance .bila-group-title .bila-hint{margin-left:8px}
.bila-enhance .bila-sb-off .bila-key-row{opacity:.45}
.bila-enhance .bila-group-title [data-bila-status]:empty{display:none}
.bila-enhance .bila-group-content{font-size:0;display:flow-root}
.bila-enhance [data-bila-group]+[data-bila-group]{border-top:1px solid var(--line_light);padding-top:15px}
.bila-enhance .bila-group-content>.mt_sm{margin-top:5px}
.bila-enhance .bila-toggle-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(320px,1fr));column-gap:24px;row-gap:5px}
.bila-enhance .bila-toggle-grid label.vui_checkbox{width:auto;min-width:0}
.bila-enhance .bila-hint{color:var(--text3);font-size:12px}
.bila-enhance .bila-key-row{margin-top:0;display:flex;align-items:center;gap:12px}
.bila-enhance .bila-key-label{flex:0 0 72px;line-height:24.5px;font-size:14px;margin:0}
.bila-enhance .bila-key-options{display:flex;flex-wrap:wrap;gap:5px 24px;flex:1}
.bila-enhance .bila-basic-row{display:flex;flex-wrap:wrap;gap:24px;font-size:14px}
.bila-enhance .bila-basic-row>.bila-field{flex:0 1 auto;min-width:0}
.bila-enhance .bila-block-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px 24px}
.bila-enhance .bila-block-grid p{margin:0}
.bila-enhance .bila-block-grid textarea{min-height:70px;margin-top:5px}
.bila-enhance .bila-number-row{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px 24px;font-size:14px}
.bila-enhance .bila-number-row label{display:grid;grid-template-columns:7.5em minmax(0,1fr);align-items:center;margin:0;font-size:14px}
.bila-enhance .bila-number-row input{width:100%;min-width:0;box-sizing:border-box;padding:0 6px}
.bila-enhance .bila-group-actions{display:flex;justify-content:flex-end;align-items:center;gap:8px;font-size:14px}
.bila-enhance .bila-group-actions [data-bila-status]:empty{display:none}
.bila-enhance .bila-group-title:has(.bila-title-actions){display:flex;align-items:center}
.bila-enhance .bila-title-actions{margin-left:auto}
.bila-enhance .bila-field>p{margin:0}
.bila-enhance .bila-field .mt_sm{margin-top:5px}
.bila-enhance .bila-cdn-hint{margin:5px 0 0}
.bila-enhance .bila-field>.vui_input{display:block}
.bila-enhance .bila-inline{display:flex;align-items:center;gap:8px}
.bila-enhance .bila-inline [data-bila-status]:empty{display:none}
.bila-enhance [data-bila-status]{font-size:12px}
.bila-enhance .bila-enhance-title{display:flex;align-items:center;gap:12px}
.bila-enhance .bila-project-link{display:inline-flex;align-items:center;gap:6px;color:var(--text2);font-size:14px;font-weight:400;text-decoration:none}
.bila-enhance .bila-project-link:hover{color:var(--brand_pink,#fb7299)}
.bila-enhance.bila-narrow .bila-block-grid,
.bila-enhance.bila-narrow .bila-number-row,
.bila-enhance.bila-narrow .bila-toggle-grid{grid-template-columns:1fr}
.bila-avid{color:inherit;font-size:inherit;cursor:pointer;margin-left:8px}
`;

const CSS_SPONSOR = `
:root{--sb-category-sponsor:#00d400;--sb-category-selfpromo:#ffff00;--sb-category-exclusive_access:#008a5c;--sb-category-interaction:#cc00ff;--sb-category-intro:#00ffff;--sb-category-outro:#0202ed;--sb-category-preview:#008fd6;--sb-category-filler:#7300ff;--sb-category-music_offtopic:#ff9900;--sb-category-poi_highlight:#ff1684}
.bila-sb-marker-wrap{position:absolute;left:0;top:0;width:100%;height:100%;z-index:2;pointer-events:none;overflow:hidden}
.bila-sb-marker{position:absolute;top:0;height:100%;min-width:1px;opacity:.75}
.bila-sb-notice{position:absolute;left:20px;bottom:60px;display:flex;align-items:center;gap:8px;padding:8px 12px;border-radius:4px;background:rgba(0,0,0,.7);color:#fff;font-size:14px;z-index:100;transition:opacity .3s}
.bila-sb-notice .bila-sb-undo{padding:2px 8px;border:1px solid rgba(255,255,255,.6);border-radius:4px;background:transparent;color:#fff;font-size:13px;cursor:pointer}
.bila-sb-notice .bila-sb-undo:hover{border-color:#fff}
.bila-sb-skip{position:absolute;right:20px;bottom:60px;z-index:100;padding:8px 12px;border-radius:4px;border:1px solid #999;background:rgba(0,0,0,.1);color:var(--text1,#18191c);font-size:14px;cursor:pointer}
.bila-sb-skip:hover{background:rgba(99,99,99,.3);border-color:#fff}
.bila-enhance .bila-sb-server-row{flex-wrap:wrap}
.bila-enhance .bila-key-row:has([data-bila-sb-category]){align-items:flex-start}
.bila-enhance .bila-key-row:has([data-bila-sb-category]) .bila-key-options{display:grid;grid-template-columns:repeat(auto-fill,minmax(120px,1fr));gap:5px 16px}
.bila-enhance .bila-sb-server-row .bila-dropdown{width:380px;max-width:100%}
.bila-enhance .bila-sb-server-row .bila-dropdown .dropdown_select--button{width:100%}
.bila-enhance .bila-dropdown-pop .dropdown_select--option-title{font-size:14px;line-height:18px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
`;

const CSS_ADS = `
.ad-area,.picture-ad-card,.ad-floor,.bili-ad,.popup-ad{display:none!important}
.video-list-item:has(> .picture-ad-card){display:none!important}
.bila-ad-hidden{display:none!important}
`;

const CSS_GAME = `
li.sidebar-game,li[data-fold-key="game"]{display:none!important}
`;

// Feature 2: hidePlayerOverlays — end-screen recommendation wall, charge, follow overlays
const CSS_PLAYER = `
.bpx-player-ending-related,.bpx-player-ending-functions-electric,.bpx-player-ending-functions-upinfo{display:none!important}
`;

// empty css removes the <style> element
function syncStyle(id, css) {
  try {
    let el = document.getElementById(id);
    if (!css) {
      if (el) el.remove();
      return;
    }
    if (!el) {
      el = document.createElement("style");
      el.id = id;
      (document.head || document.documentElement).appendChild(el);
    }
    if (el.textContent !== css) el.textContent = css;
  } catch (e) {}
}

function applyStyles() {
  syncStyle("bila-enhance-style", CSS_BASE);
  syncStyle("bila-sb-style", CSS_SPONSOR);
  syncStyle("bila-ad-style", cfg.hidePageAds ? CSS_ADS : "");
  syncStyle("bila-game-style", cfg.hideGameEntry ? CSS_GAME : "");
  syncStyle("bila-sidebar-style", cfg.hideSidebarKeys.map((k) => 'li[data-fold-key="' + k + '"]{display:none!important}').join("\n"));
  syncStyle("bila-player-style", cfg.hidePlayerOverlays ? CSS_PLAYER : "");
  syncStyle("bila-user-css", cfg.customCss);
}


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
    const hosts = new Set();
    if (cfg.hidePageAds) {
      document.querySelectorAll(AD_SELECTOR).forEach((n) => {
        const card = n.closest(".bili-video-card");
        let host = n.closest(".app_home--video-item") || n;
        if (card) {
          host = card;
          const parent = card.parentElement;
          if (parent && parent.matches(".video-list-item,.app_home--video-item") &&
              parent.querySelectorAll(".bili-video-card").length === 1) host = parent;
        }
        if (host) hosts.add(host);
      });
    }
    document.querySelectorAll(".bila-ad-hidden").forEach((n) => {
      if (!hosts.has(n)) n.classList.remove("bila-ad-hidden");
    });
    hosts.forEach((n) => n.classList.add("bila-ad-hidden"));
  } catch (e) {}
}

/* ------------------------------------------------------------------ version display */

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


module.exports = { applyStyles, sweepAds, applyVersion };
