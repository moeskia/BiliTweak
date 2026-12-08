  /* ------------------------------------------------------------------ settings panel */

  const FEATURE_TOGGLES = [
    { key: "filterFeedAds", label: "接口层广告过滤（推荐流硬广 / 运营位）" },
    { key: "filterPromotedVideos", label: "推荐流隐藏推广视频（带稿件的商业推广）" },
    { key: "hidePageAds", label: "页面广告元素隐藏（CSS + 清扫）" },
    { key: "hideGameEntry", label: "隐藏侧栏「游戏」入口" },
    { key: "hideLivePgcCards", label: "推荐流隐藏直播 / 番剧 / 课程卡片" },
    { key: "hidePlayerOverlays", label: "播放器隐藏片尾推荐 / 充电 / 关注浮层" },
    { key: "hideCommentAds", label: "评论区去除商品推广" },
    { key: "cleanShareLinks", label: "分享链接去除跟踪参数" },
    { key: "showAvId", label: "播放页显示 AV 号" },
    { key: "blockTelemetry", label: "拦截埋点上报（data.bilibili.com 日志）" },
    { key: "stealthLive", label: "隐身进入直播间（不发送进房通知，弹幕以游客身份连接）" },
  ];

  function status(sec, key, text) {
    try {
      const el = sec.querySelector('[data-bila="' + key + '"]');
      if (el) el.textContent = text || "";
    } catch (e) {}
  }

  function renderFontChoice(sec) {
    const label = sec.querySelector('[data-bila="font-label"]');
    if (label) label.textContent = sec.__bilaFontName || "系统默认";
    sec.querySelectorAll("[data-bila-font-id]").forEach((node) => {
      node.classList.toggle("is-active", node.getAttribute("data-bila-font-id") === sec.__bilaFontId);
    });
  }

  function closeDropdown(pop) {
    pop.classList.remove("open", "bila-up");
  }

  document.addEventListener("click", (event) => {
    document.querySelectorAll(".bila-enhance .bila-dropdown-pop.open").forEach((pop) => {
      if (!pop.parentElement.contains(event.target)) closeDropdown(pop);
    });
  }, true);
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      document.querySelectorAll(".bila-enhance .bila-dropdown-pop.open").forEach(closeDropdown);
    }
  });

  function openDropdown(pop, scrollActive) {
    pop.classList.remove("bila-up");
    pop.classList.add("open");
    const scroller = pop.closest(".settings_content");
    const dropRect = pop.parentElement.getBoundingClientRect();
    const scrollerRect = scroller ? scroller.getBoundingClientRect() : { top: 0, bottom: window.innerHeight };
    const bottom = Math.min(window.innerHeight, scrollerRect.bottom);
    const top = Math.max(0, scrollerRect.top);
    const height = Math.min(pop.offsetHeight, 290);
    if (bottom - dropRect.bottom < height && dropRect.top - top > bottom - dropRect.bottom) {
      pop.classList.add("bila-up");
    }
    if (scrollActive) {
      const opt = pop.querySelector(".is-active");
      if (opt) pop.scrollTop = opt.offsetTop - pop.clientHeight / 2 + opt.offsetHeight / 2;
    }
  }

  function populateFonts(sec) {
    const btn = sec.querySelector('[data-bila="font-btn"]');
    const pop = sec.querySelector('[data-bila="font-pop"]');
    if (!btn || !pop) return;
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
          closeDropdown(pop);
        });
        pop.appendChild(opt);
      }
      btn.addEventListener("click", (event) => {
        event.stopPropagation();
        if (pop.classList.contains("open")) closeDropdown(pop);
        else openDropdown(pop, true);
      });
    }

    if (sec.__bilaFontId === undefined) {
      let current = null;
      try { current = b.callNativeSync("config/getSystemFont") || null; } catch (e) {}
      sec.__bilaFontId = current && current.id;
      sec.__bilaFontName = current && current.name;
      if (current && typeof current.dataFont === "string") expectedFontData = current.dataFont;
      renderFontChoice(sec);
    }
  }

  async function selectFont(sec, font) {
    const b = bridge();
    if (!b) return;
    status(sec, "font-status", "正在切换…");
    try {
      await b.callNative("config/setSystemFont", font);
      sec.__bilaFontId = font.id;
      sec.__bilaFontName = font.name || font.id;
      expectedFontData = font.dataFont || "";
      renderFontChoice(sec);
      status(sec, "font-status", "已切换：" + sec.__bilaFontName);
      applyConfiguredFont(true);
      applyFontVar();
    } catch (e) {
      status(sec, "font-status", "切换失败");
    }
  }

  const CDN_HOSTS = [
    { label: "默认（不替换）", host: "" },
    { label: "upos-sz-mirrorali.bilivideo.com", host: "upos-sz-mirrorali.bilivideo.com" },
    { label: "upos-sz-mirrorcos.bilivideo.com", host: "upos-sz-mirrorcos.bilivideo.com" },
    { label: "upos-sz-mirrorhw.bilivideo.com", host: "upos-sz-mirrorhw.bilivideo.com" },
    { label: "upos-sz-mirror08c.bilivideo.com", host: "upos-sz-mirror08c.bilivideo.com" },
    { label: "upos-sz-mirroraliov.bilivideo.com", host: "upos-sz-mirroraliov.bilivideo.com" },
    { label: "upos-hz-mirrorakam.akamaized.net", host: "upos-hz-mirrorakam.akamaized.net" },
  ];

  function buildEnhanceSection() {
    const sec = document.createElement("div");
    sec.className = "settings_content--item bila-enhance";

    let toggleHtml = "";
    for (const t of FEATURE_TOGGLES) {
      toggleHtml += `
  <label role="checkbox" class="vui_checkbox vui_checkbox--large vui_checkbox--pink mt_sm">
    <span class="vui_checkbox--input">
      <input type="checkbox" class="vui_checkbox--input-original" data-bila-toggle="${t.key}">
      <span class="vui_checkbox--input-box"></span>
    </span>
    <span class="vui_checkbox--label">${t.label}</span>
  </label>`;
    }

    let sidebarHtml = "";
    for (const s of SIDEBAR_KEYS) {
      sidebarHtml += `
  <label role="checkbox" class="vui_checkbox vui_checkbox--large vui_checkbox--pink mt_sm">
    <span class="vui_checkbox--input">
      <input type="checkbox" class="vui_checkbox--input-original" data-bila-side="${s.key}">
      <span class="vui_checkbox--input-box"></span>
    </span>
    <span class="vui_checkbox--label">${s.label}</span>
  </label>`;
    }

    let homeTabHtml = "";
    for (const t of HOME_TAB_KEYS) {
      homeTabHtml += `
  <label role="checkbox" class="vui_checkbox vui_checkbox--large vui_checkbox--pink mt_sm">
    <span class="vui_checkbox--input">
      <input type="checkbox" class="vui_checkbox--input-original" data-bila-hometab="${t.key}">
      <span class="vui_checkbox--input-box"></span>
    </span>
    <span class="vui_checkbox--label">${t.label}</span>
  </label>`;
    }

    sec.innerHTML = `
<h4 class="b_text mt_0">增强设置</h4>
<p class="b_text text3 mt_sm" data-bila="compat-warn" style="display:none;color:var(--brand_pink,#fb7299)"></p>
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
  <label role="checkbox" class="vui_checkbox vui_checkbox--large vui_checkbox--pink mt_sm">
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
  </div>
</div>
<div class="mt_md">
  <p class="b_text text2">视频 CDN 线路（留空使用默认）：</p>
  <div class="bila-dropdown mt_sm">
    <input type="text" class="vui_input text1" data-bila="cdn-host" placeholder="例如 upos-sz-mirrorcos.bilivideo.com">
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" class="dropdown_select--button--icon rotate_90 p_absolute"><path fill="none" stroke-linejoin="round" stroke-linecap="round" stroke-width="145.067" stroke="currentColor" d="m341.333 170.667 341.334 341.332-341.334 341.335"></path></svg>
    <div class="bila-dropdown-pop" data-bila="cdn-pop"></div>
  </div>
  <p class="b_text text3 mt_sm">保存后对新打开的视频生效</p>
</div>
<div class="mt_md">
  <p class="b_text text2">过滤与界面<span class="b_text text3" style="margin-left:8px">部分选项重启后生效</span></p>
${toggleHtml}
  <p class="b_text text2 mt_md">侧栏精简：</p>
${sidebarHtml}
  <p class="b_text text2 mt_md">首页顶部标签：</p>
${homeTabHtml}
</div>
<div class="mt_md">
  <p class="b_text text2">推荐屏蔽：</p>
  <p class="b_text text3 mt_sm">标题关键字（每行一个；/正则/flags 形式按正则匹配）</p>
  <textarea class="vui_input text1 mt_sm" data-bila="block-keywords" rows="4" placeholder="每行一个关键字或 /pattern/flags"></textarea>
  <p class="b_text text3 mt_sm">UP 主名（每行一个；/正则/flags 形式按正则匹配）</p>
  <textarea class="vui_input text1 mt_sm" data-bila="block-upnames" rows="3" placeholder="每行一个 UP 主名或 /pattern/flags"></textarea>
  <p class="b_text text3 mt_sm">推荐理由（如“已关注”“1万点赞”；同样支持正则）</p>
  <textarea class="vui_input text1 mt_sm" data-bila="block-reasons" rows="3" placeholder="每行一个推荐理由或 /pattern/flags"></textarea>
  <p class="b_text text3 mt_sm">UP 主 mid（每行一个数字）</p>
  <textarea class="vui_input text1 mt_sm" data-bila="block-mids" rows="3" placeholder="每行一个 mid"></textarea>
  <div class="flex_start mt_sm">
    <span class="b_text text3">最短时长（秒，0 关闭）：</span>
    <input type="text" class="vui_input text1" data-bila="min-duration" style="width:100px;margin-left:8px" placeholder="0">
  </div>
  <div class="flex_start mt_sm">
    <span class="b_text text3">最低播放量（0 关闭）：</span>
    <input type="text" class="vui_input text1" data-bila="min-views" style="width:100px;margin-left:8px" placeholder="0">
  </div>
  <div class="flex_start mt_sm">
    <span class="b_text text3">最长发布天数（0 关闭）：</span>
    <input type="text" class="vui_input text1" data-bila="max-age-days" style="width:100px;margin-left:8px" placeholder="0">
  </div>
</div>
<div class="mt_md">
  <p class="b_text text2">自定义 CSS：</p>
  <textarea class="vui_input text1 mt_sm" data-bila="custom-css" rows="8" placeholder="/* 自定义样式，保存后立即生效 */"></textarea>
</div>
<div class="mt_md">
  <label role="checkbox" class="vui_checkbox vui_checkbox--large vui_checkbox--pink">
    <span class="vui_checkbox--input">
      <input type="checkbox" class="vui_checkbox--input-original" data-bila="safe-mode">
      <span class="vui_checkbox--input-box"></span>
    </span>
    <span class="vui_checkbox--label">下次启动临时禁用全部增强（仅一次）</span>
  </label>
</div>
<div class="mt_md flex_start">
  <button type="button" class="vui_button" data-bila="save">保存</button>
  <span class="b_text text3" data-bila="save-status" style="margin-left:8px"></span>
</div>`;

    // Client stylesheet draws checked state via label class, not input:checked
    sec.addEventListener("change", (event) => {
      const input = event.target;
      if (input.type !== "checkbox") return;
      const label = input.closest("label.vui_checkbox");
      if (label) label.classList.toggle("vui_checkbox--checked", input.checked);
    });

    const cdnInput = sec.querySelector('[data-bila="cdn-host"]');
    const cdnPop = sec.querySelector('[data-bila="cdn-pop"]');
    for (const item of CDN_HOSTS) {
      const opt = document.createElement("div");
      opt.className = "dropdown_select--option cs_pointer";
      opt.setAttribute("data-bila-cdn-host", item.host);
      const title = document.createElement("div");
      title.className = "dropdown_select--option-title";
      title.textContent = item.label;
      opt.appendChild(title);
      opt.addEventListener("click", (event) => {
        event.stopPropagation();
        cdnInput.value = item.host;
        opt.classList.add("is-active");
        opt.parentElement.querySelectorAll("[data-bila-cdn-host]").forEach((el) => {
          if (el !== opt) el.classList.remove("is-active");
        });
        closeDropdown(cdnPop);
      });
      cdnPop.appendChild(opt);
    }
    const openCdnPop = () => {
      cdnPop.querySelectorAll("[data-bila-cdn-host]").forEach((el) => {
        el.classList.toggle("is-active", el.getAttribute("data-bila-cdn-host") === cdnInput.value);
      });
      openDropdown(cdnPop);
    };
    cdnInput.addEventListener("focus", openCdnPop);
    cdnInput.addEventListener("click", openCdnPop);

    const btn = sec.querySelector('[data-bila="save"]');
    btn.addEventListener("click", async () => {
      const b = bridge();
      if (!b) return;
      status(sec, "save-status", "保存中…");
      try {
        const payload = {
          disableUpdate: sec.querySelector('[data-bila="noupdate"]').checked,
          fakeVersion: sec.querySelector('[data-bila="fakever"]').value.trim(),
          cdnHost: sec.querySelector('[data-bila="cdn-host"]').value.trim(),
          blockKeywords: sec.querySelector('[data-bila="block-keywords"]').value.split(/\r?\n/).map((s) => s.trim()).filter((s) => s),
          blockUpNames: sec.querySelector('[data-bila="block-upnames"]').value.split(/\r?\n/).map((s) => s.trim()).filter((s) => s),
          blockReasons: sec.querySelector('[data-bila="block-reasons"]').value.split(/\r?\n/).map((s) => s.trim()).filter((s) => s),
          blockMids: sec.querySelector('[data-bila="block-mids"]').value.split(/\r?\n/).map((s) => parseInt(s.trim(), 10)).filter((n) => Number.isInteger(n) && n > 0),
          hideSidebarKeys: [...sec.querySelectorAll("[data-bila-side]")].filter((el) => el.checked).map((el) => el.getAttribute("data-bila-side")),
          hideHomeTabs: [...sec.querySelectorAll("[data-bila-hometab]")].filter((el) => el.checked).map((el) => el.getAttribute("data-bila-hometab")),
          minDuration: Math.max(0, parseInt(sec.querySelector('[data-bila="min-duration"]').value, 10) || 0),
          minViews: Math.max(0, parseInt(sec.querySelector('[data-bila="min-views"]').value, 10) || 0),
          maxAgeDays: Math.max(0, parseInt(sec.querySelector('[data-bila="max-age-days"]').value, 10) || 0),
          customCss: sec.querySelector('[data-bila="custom-css"]').value,
          safeModeOnce: sec.querySelector('[data-bila="safe-mode"]').checked,
        };
        for (const t of FEATURE_TOGGLES) {
          const el = sec.querySelector('[data-bila-toggle="' + t.key + '"]');
          payload[t.key] = el ? el.checked : true;
        }
        await b.callNative("store/setData", "bilienhance.settings", payload);
        readCfg();
        applyStyles();
        status(sec, "save-status", "已保存");
        applyVersion();
      } catch (e) {
        status(sec, "save-status", "保存失败");
      }
    });

    return sec;
  }

  function syncEnhanceSection(sec) {
    try {
      const warn = sec.querySelector('[data-bila="compat-warn"]');
      if (warn) {
        if (cfg.compat && !cfg.compat.verified) {
          warn.style.display = "";
          warn.textContent = "当前客户端版本 " + cfg.compat.app + " 未经验证，部分增强可能失效";
        } else {
          warn.style.display = "none";
        }
      }
      sec.querySelector('[data-bila="noupdate"]').checked = !!cfg.disableUpdate;
      sec.querySelector('[data-bila="fakever"]').value = cfg.fakeVersion || "";
      sec.querySelector('[data-bila="cdn-host"]').value = cfg.cdnHost || "";
      for (const t of FEATURE_TOGGLES) {
        const el = sec.querySelector('[data-bila-toggle="' + t.key + '"]');
        if (el) el.checked = cfg[t.key] !== false;
      }
      sec.querySelector('[data-bila="block-keywords"]').value = (cfg.blockKeywords || []).join("\n");
      sec.querySelector('[data-bila="block-upnames"]').value = (cfg.blockUpNames || []).join("\n");
      sec.querySelector('[data-bila="block-reasons"]').value = (cfg.blockReasons || []).join("\n");
      sec.querySelector('[data-bila="block-mids"]').value = (cfg.blockMids || []).join("\n");
      sec.querySelectorAll("[data-bila-side]").forEach((el) => {
        el.checked = (cfg.hideSidebarKeys || []).indexOf(el.getAttribute("data-bila-side")) !== -1;
      });
      sec.querySelectorAll("[data-bila-hometab]").forEach((el) => {
        el.checked = (cfg.hideHomeTabs || []).indexOf(el.getAttribute("data-bila-hometab")) !== -1;
      });
      sec.querySelector('[data-bila="min-duration"]').value = cfg.minDuration || 0;
      sec.querySelector('[data-bila="min-views"]').value = cfg.minViews || 0;
      sec.querySelector('[data-bila="max-age-days"]').value = cfg.maxAgeDays || 0;
      sec.querySelector('[data-bila="custom-css"]').value = cfg.customCss || "";
      sec.querySelector('[data-bila="safe-mode"]').checked = !!cfg.safeModeOnce;
      // Sync checked class to match input state
      sec.querySelectorAll('input[type="checkbox"]').forEach((input) => {
        const label = input.closest("label.vui_checkbox");
        if (label) label.classList.toggle("vui_checkbox--checked", input.checked);
      });
    } catch (e) {}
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
      syncEnhanceSection(sec);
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

