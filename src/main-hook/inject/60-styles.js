  /* ------------------------------------------------------------------ styles */

  const CSS_BASE = `
html[data-font^="sysfont_"] body,
html[data-font^="sysfont_"] .font_regular,
html[data-font^="sysfont_"] .font_medium,
html[data-font^="sysfont_"] input,
html[data-font^="sysfont_"] textarea,
html[data-font^="sysfont_"] button,
html[data-font^="sysfont_"] select{font-family:var(--bila-sysfont)!important}
.bila-enhance .bila-dropdown{position:relative;display:inline-block;width:240px;max-width:100%}
.bila-enhance .bila-dropdown:has([data-bila="cdn-host"]){width:360px}
.bila-enhance .bila-dropdown input[data-bila="cdn-host"]{width:100%;box-sizing:border-box;padding-right:36px}
.bila-enhance .bila-dropdown>svg.dropdown_select--button--icon{right:12px;top:50%;transform:translateY(-50%) rotate(90deg);pointer-events:none}
.bila-enhance .bila-dropdown .dropdown_select--button{width:100%}
.bila-enhance .bila-dropdown:has([data-bila="font-btn"]),
.bila-enhance .bila-dropdown:has([data-bila="font-btn"]) .dropdown_select--button{width:240px}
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
.bila-enhance textarea.vui_input{font-family:inherit;font-size:14px;width:100%;box-sizing:border-box;resize:vertical;height:auto!important;min-height:72px;padding:8px 12px;line-height:18px}
html[data-font^="sysfont_"] .bila-enhance textarea[data-bila="custom-css"],
.bila-enhance textarea[data-bila="custom-css"]{font-family:Consolas,monospace!important;font-size:12px;min-height:160px}
.bila-avid{color:inherit;font-size:inherit;cursor:pointer;margin-left:8px}
`;

  const CSS_ADS = `
.ad-area,.picture-ad-card,.ad-floor,.bili-ad,.popup-ad{display:none!important}
`;

  const CSS_GAME = `
li.sidebar-game,li[data-fold-key="game"]{display:none!important}
`;

  const SIDEBAR_KEYS = [
    { key: "selected", label: "精选" },
    { key: "dynamic", label: "动态" },
    { key: "mine", label: "我的" },
    { key: "upload", label: "投稿" },
    { key: "message", label: "消息" },
    { key: "theme", label: "主题" },
  ];

  const HOME_TAB_KEYS = [
    { key: "live", label: "直播" },
    { key: "hot", label: "热门" },
    { key: "bangumi", label: "追番" },
    { key: "cinema", label: "影视" },
  ];

  // Feature 2: hidePlayerOverlays — end-screen recommendation wall, charge, follow overlays
  const CSS_PLAYER = `
.bpx-player-ending-related,.bpx-player-ending-functions-electric,.bpx-player-ending-functions-upinfo{display:none!important}
`;

  function ensureStyle(id, css) {
    try {
      let el = document.getElementById(id);
      if (!el) {
        el = document.createElement("style");
        el.id = id;
        (document.head || document.documentElement).appendChild(el);
      }
      if (el.textContent !== css) el.textContent = css;
      return el;
    } catch (e) { return null; }
  }

  function removeStyle(id) {
    try {
      const el = document.getElementById(id);
      if (el) el.remove();
    } catch (e) {}
  }

  function applyStyles() {
    ensureStyle("bila-enhance-style", CSS_BASE);
    if (cfg.hidePageAds) ensureStyle("bila-ad-style", CSS_ADS);
    else removeStyle("bila-ad-style");
    if (cfg.hideGameEntry) ensureStyle("bila-game-style", CSS_GAME);
    else removeStyle("bila-game-style");
    if (cfg.hideSidebarKeys.length) {
      const css = cfg.hideSidebarKeys.map((k) => 'li[data-fold-key="' + k + '"]{display:none!important}').join("\n");
      ensureStyle("bila-sidebar-style", css);
    } else {
      removeStyle("bila-sidebar-style");
    }
    if (cfg.hidePlayerOverlays) ensureStyle("bila-player-style", CSS_PLAYER);
    else removeStyle("bila-player-style");
    if (cfg.customCss) ensureStyle("bila-user-css", cfg.customCss);
    else removeStyle("bila-user-css");
  }
  applyStyles();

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
    if (!cfg.hidePageAds) return;
    try {
      document.querySelectorAll(AD_SELECTOR).forEach((n) => {
        const host = n.closest(".bili-video-card") || n.closest(".app_home--video-item") || n;
        if (host) host.style.display = "none";
      });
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

