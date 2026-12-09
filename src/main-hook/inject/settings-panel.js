"use strict";
const { SETTINGS, GROUPS, SB_SERVERS } = require("../shared/settings-schema");
const { cfg, state, bridge, readCfg } = require("./config");
const { SIDEBAR_KEYS, HOME_TAB_KEYS, applyStyles, applyVersion } = require("./styles");
const { applyConfiguredFont, applyFontVar } = require("./page");
const { probeServers } = require("./sponsorblock");


/* ------------------------------------------------------------------ settings panel */

const SAVE_GROUPS = ["basic", "block", "advanced"];

function status(sec, group, text) {
  try {
    const el = sec.querySelector('[data-bila-status="' + group + '"]');
    if (el) {
      clearTimeout(el.__bilaTimer);
      el.textContent = text || "";
      if (text === "已保存") el.__bilaTimer = setTimeout(() => { el.textContent = ""; }, 1500);
    }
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

function install() {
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
}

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
    if (current && typeof current.dataFont === "string") state.expectedFontData = current.dataFont;
    renderFontChoice(sec);
  }
}

async function selectFont(sec, font) {
  const b = bridge();
  if (!b) return;
  status(sec, "basic", "正在切换…");
  try {
    await b.callNative("config/setSystemFont", font);
    sec.__bilaFontId = font.id;
    sec.__bilaFontName = font.name || font.id;
    state.expectedFontData = font.dataFont || "";
    renderFontChoice(sec);
    status(sec, "basic", "已切换：" + sec.__bilaFontName);
    applyConfiguredFont(true);
    applyFontVar();
  } catch (e) {
    status(sec, "basic", "切换失败");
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

function sbCurrentServer() {
  return SB_SERVERS.find((server) => server.url === cfg.sbServer) || SB_SERVERS[0];
}

function sbServerText(sec, server) {
  let text = server.label + " - " + server.url.replace(/^https?:\/\//, "");
  const probe = sec.__bilaSbProbe && sec.__bilaSbProbe[server.url];
  if (probe) {
    if (probe.status === "ok" && probe.latency !== null) text += " · " + probe.latency + " ms";
    else text += " · " + ({ timeout: "超时", fail: "失败", format: "格式异常" }[probe.status] || "失败");
    if (sec.__bilaSbBest === server.url) text += " · 推荐";
  }
  return text;
}

function renderSbServers(sec) {
  const pop = sec.querySelector('[data-bila="sb-server-pop"]');
  if (!pop) return;
  const current = sbCurrentServer().url;
  pop.querySelectorAll("[data-bila-sb-server]").forEach((option) => {
    const server = SB_SERVERS.find((item) => item.url === option.getAttribute("data-bila-sb-server"));
    if (!server) return;
    option.querySelector(".dropdown_select--option-title").textContent = sbServerText(sec, server);
    option.classList.toggle("is-active", server.url === current);
  });
  const label = sec.querySelector('[data-bila="sb-server-label"]');
  if (label) label.textContent = sbServerText(sec, sbCurrentServer());
}

function populateSbServers(sec) {
  const btn = sec.querySelector('[data-bila="sb-server-btn"]');
  const pop = sec.querySelector('[data-bila="sb-server-pop"]');
  if (!btn || !pop) return;
  if (!pop.children.length) {
    for (const server of SB_SERVERS) {
      const option = document.createElement("div");
      option.className = "dropdown_select--option cs_pointer";
      option.setAttribute("data-bila-sb-server", server.url);
      const title = document.createElement("div");
      title.className = "dropdown_select--option-title";
      option.appendChild(title);
      option.addEventListener("click", async (event) => {
        event.stopPropagation();
        closeDropdown(pop);
        try {
          await bridge().callNative("store/setData", "bilienhance.settings", { sbServer: server.url });
          readCfg();
          renderSbServers(sec);
          status(sec, "sponsor", "已保存");
        } catch (e) {
          renderSbServers(sec);
          status(sec, "sponsor", "保存失败");
        }
      });
      pop.appendChild(option);
    }
  }
  if (!sec.__bilaSbBound) {
    sec.__bilaSbBound = true;
    btn.addEventListener("click", (event) => {
      event.stopPropagation();
      if (pop.classList.contains("open")) closeDropdown(pop);
      else {
        renderSbServers(sec);
        openDropdown(pop, true);
      }
    });
    const speed = sec.querySelector('[data-bila="sb-speedtest"]');
    if (speed) {
      speed.addEventListener("click", async () => {
        speed.disabled = true;
        speed.textContent = "测速中…";
        status(sec, "sponsor", "正在测速…");
        try {
          const results = await probeServers();
          sec.__bilaSbProbe = {};
          for (const result of results) sec.__bilaSbProbe[result.url] = result;
          const usable = results.filter((result) => result.status === "ok" && result.latency !== null)
            .sort((a, b) => a.latency - b.latency);
          sec.__bilaSbBest = usable[0] ? usable[0].url : "";
          renderSbServers(sec);
          status(sec, "sponsor", usable[0] ? "测速完成，最快：" + usable[0].label : "测速完成，无可用节点");
        } catch (e) {
          status(sec, "sponsor", "测速失败");
        } finally {
          speed.disabled = false;
          speed.textContent = "测速";
        }
      });
    }
  }
  renderSbServers(sec);
}

function syncSbServer(sec) {
  renderSbServers(sec);
}

function statusHtml(group) {
  return `<span class="b_text text3" data-bila-status="${group}"></span>`;
}

function saveButton(group) {
  return `<div class="bila-group-actions mt_sm">
  ${statusHtml(group)}
  <button type="button" class="vui_button" data-bila-save="${group}">保存</button>
</div>`;
}

function buildEnhanceSection() {
  const sec = document.createElement("div");
  sec.className = "settings_content--item bila-enhance";

  let groupHtml = "";
  for (const group of GROUPS) {
    groupHtml += `<div class="mt_md" data-bila-group="${group.id}">
<p class="b_text text1 bila-group-title">${group.title}${group.id === "block" ? `<span class="bila-hint">每行一条，/正则/flags 形式按正则匹配；数值填 0 不限制</span>` : ""}${group.id === "block" || group.id === "advanced" ? `<span class="bila-group-actions bila-title-actions">${statusHtml(group.id)}<button type="button" class="vui_button" data-bila-save="${group.id}">保存</button></span>` : SAVE_GROUPS.includes(group.id) ? "" : statusHtml(group.id)}</p>
<div class="bila-group-content mt_sm">${group.id === "basic" ? `<p class="b_text text2">字体选择（支持系统任意字体）：</p>
<div class="bila-dropdown">
  <button type="button" class="vui_button dropdown_select--button mt_sm p_relative fs_4 text_ellipsis text_left" data-bila="font-btn">
    <span data-bila="font-label">系统默认</span>
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" class="dropdown_select--button--icon rotate_90 p_absolute"><path fill="none" stroke-linejoin="round" stroke-linecap="round" stroke-width="145.067" stroke="currentColor" d="m341.333 170.667 341.334 341.332-341.334 341.335"></path></svg>
  </button>
  <div class="bila-dropdown-pop" data-bila="font-pop"></div>
</div>
<div class="bila-basic-row mt_md">
  <div class="bila-field">
    <p class="b_text text2">视频 CDN 线路（留空使用默认）：</p>
    <div class="bila-dropdown mt_sm">
      <input type="text" class="vui_input" data-bila="cdn-host" placeholder="例如 upos-sz-mirrorcos.bilivideo.com">
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" class="dropdown_select--button--icon rotate_90 p_absolute"><path fill="none" stroke-linejoin="round" stroke-linecap="round" stroke-width="145.067" stroke="currentColor" d="m341.333 170.667 341.334 341.332-341.334 341.335"></path></svg>
      <div class="bila-dropdown-pop" data-bila="cdn-pop"></div>
    </div>
  </div>
  <div class="bila-field">
    <p class="b_text text2">伪装版本号（留空使用真实版本）：</p>
    <div class="bila-inline mt_sm">
      <input type="text" class="vui_input text1" data-bila="fakever" placeholder="例如 1.21.0" style="width:240px;max-width:100%">
      <button type="button" class="vui_button" data-bila-save="basic">保存</button>
      ${statusHtml("basic")}
    </div>
  </div>
</div>
<p class="b_text text3 bila-cdn-hint">保存后对新打开的视频生效</p>
<label role="checkbox" class="vui_checkbox vui_checkbox--large vui_checkbox--pink mt_sm">
  <span class="vui_checkbox--input">
    <input type="checkbox" class="vui_checkbox--input-original" data-bila="noupdate">
    <span class="vui_checkbox--input-box"></span>
  </span>
  <span class="vui_checkbox--label">禁止检查 / 下载更新</span>
</label>` : group.id === "page" ? "" : group.id === "sponsor" ? `
<div class="bila-key-row bila-sb-server-row mt_sm">
  <span class="b_text bila-key-label">数据服务器</span>
  <div class="bila-dropdown" title="点击选项立即保存">
    <button type="button" class="vui_button dropdown_select--button p_relative fs_4 text_ellipsis text_left" data-bila="sb-server-btn">
      <span data-bila="sb-server-label">主站 SG</span>
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" class="dropdown_select--button--icon rotate_90 p_absolute"><path fill="none" stroke-linejoin="round" stroke-linecap="round" stroke-width="145.067" stroke="currentColor" d="m341.333 170.667 341.334 341.332-341.334 341.335"></path></svg>
    </button>
    <div class="bila-dropdown-pop" data-bila="sb-server-pop"></div>
  </div>
  <button type="button" class="vui_button" data-bila="sb-speedtest">测速</button>
</div>` : group.id === "block" ? `
<div class="bila-block-grid">
  <div><p class="b_text text2">标题关键字</p><textarea class="vui_input text1 mt_sm" data-bila="block-keywords" rows="3" placeholder="关键字或 /pattern/flags"></textarea></div>
  <div><p class="b_text text2">UP 主名</p><textarea class="vui_input text1 mt_sm" data-bila="block-upnames" rows="3" placeholder="UP 主名或 /pattern/flags"></textarea></div>
  <div><p class="b_text text2">推荐理由</p><textarea class="vui_input text1 mt_sm" data-bila="block-reasons" rows="3" placeholder="如 已关注、1万点赞，或 /pattern/flags"></textarea></div>
  <div><p class="b_text text2">UP 主 mid</p><textarea class="vui_input text1 mt_sm" data-bila="block-mids" rows="3" placeholder="数字 mid"></textarea></div>
</div>
<div class="bila-number-row mt_sm">
  <label class="b_text text2">最短时长（秒）<input type="text" class="vui_input text1" data-bila="min-duration" placeholder="0"></label>
  <label class="b_text text2">最低播放量<input type="text" class="vui_input text1" data-bila="min-views" placeholder="0"></label>
  <label class="b_text text2">最长发布天数<input type="text" class="vui_input text1" data-bila="max-age-days" placeholder="0"></label>
</div>` : group.id === "advanced" ? `
<textarea class="vui_input text1" data-bila="custom-css" rows="5" placeholder="/* 自定义样式，保存后立即生效 */"></textarea>
<label role="checkbox" class="vui_checkbox vui_checkbox--large vui_checkbox--pink mt_sm">
  <span class="vui_checkbox--input">
    <input type="checkbox" class="vui_checkbox--input-original" data-bila="safe-mode">
    <span class="vui_checkbox--input-box"></span>
  </span>
  <span class="vui_checkbox--label">下次启动临时禁用全部增强（仅一次）</span>
</label>` : ""}</div></div>`;
  }

  sec.innerHTML = `
<h4 class="b_text mt_0">增强设置</h4>
<p class="b_text text3 mt_sm" data-bila="compat-warn" style="display:none;color:var(--brand_pink,#fb7299)"></p>
${groupHtml}`;
  const resize = () => sec.classList.toggle("bila-narrow", sec.clientWidth < 640);
  if (typeof ResizeObserver === "function") new ResizeObserver(resize).observe(sec);
  resize();

  for (const entry of SETTINGS.filter((t) => t.ui === "toggle")) {
    const label = document.createElement("label");
    label.setAttribute("role", "checkbox");
    label.className = "vui_checkbox vui_checkbox--large vui_checkbox--pink";
    label.innerHTML = `
  <span class="vui_checkbox--input">
    <input type="checkbox" class="vui_checkbox--input-original" data-bila-toggle="${entry.key}">
    <span class="vui_checkbox--input-box"></span>
  </span>
  <span class="vui_checkbox--label">${entry.label}${entry.hint ? ` <span class="bila-hint">${entry.hint}</span>` : ""}</span>`;
    let grid = sec.querySelector('[data-bila-group="' + entry.group + '"] .bila-toggle-grid');
    if (!grid) {
      grid = document.createElement("div");
      grid.className = "bila-toggle-grid";
      sec.querySelector('[data-bila-group="' + entry.group + '"] .bila-group-content').prepend(grid);
    }
    grid.appendChild(label);
  }

  for (const entry of SETTINGS.filter((t) => t.ui && t.ui.kind === "group")) {
    const row = document.createElement("div");
    row.className = "bila-key-row" + (entry.key === "hideHomeTabs" ? "" : " mt_sm");
    let options = "";
    for (const option of entry.options) {
      options += `
<label role="checkbox" class="vui_checkbox vui_checkbox--large vui_checkbox--pink">
  <span class="vui_checkbox--input">
    <input type="checkbox" class="vui_checkbox--input-original" ${entry.ui.attr}="${option.value}">
    <span class="vui_checkbox--input-box"></span>
  </span>
  <span class="vui_checkbox--label">${option.label}</span>
</label>`;
    }
    row.innerHTML = `<span class="b_text bila-key-label">${entry.ui.label || entry.key}</span><span class="bila-key-options">${options}</span>`;
    sec.querySelector('[data-bila-group="' + entry.group + '"] .bila-group-content').appendChild(row);
  }
  // Client stylesheet draws checked state via label class, not input:checked
  sec.addEventListener("change", async (event) => {
    const input = event.target;
    if (input.type !== "checkbox") return;
    const label = input.closest("label.vui_checkbox");
    if (label) label.classList.toggle("vui_checkbox--checked", input.checked);
    const entry = SETTINGS.find((item) => item.ui === "toggle" && item.key === input.dataset.bilaToggle
      || item.ui && item.ui.kind === "check" && item.ui.el === input.dataset.bila
      || item.ui && item.ui.kind === "group" && input.hasAttribute(item.ui.attr));
    if (!entry) return;
    const value = entry.ui.kind === "group"
      ? [...sec.querySelectorAll("[" + entry.ui.attr + "]")].filter((el) => el.checked).map((el) => el.getAttribute(entry.ui.attr))
      : input.checked;
    try {
      await bridge().callNative("store/setData", "bilienhance.settings", { [entry.key]: value });
      readCfg();
      applyStyles();
      status(sec, entry.group, "已保存");
    } catch (e) {
      if (entry.ui.kind === "group") syncEnhanceSection(sec);
      else input.checked = !!cfg[entry.key];
      if (label) label.classList.toggle("vui_checkbox--checked", input.checked);
      status(sec, entry.group, "保存失败");
    }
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
    opt.addEventListener("click", async (event) => {
      event.stopPropagation();
      cdnInput.value = item.host;
      opt.classList.add("is-active");
      opt.parentElement.querySelectorAll("[data-bila-cdn-host]").forEach((el) => {
        if (el !== opt) el.classList.remove("is-active");
      });
      closeDropdown(cdnPop);
      try {
        await bridge().callNative("store/setData", "bilienhance.settings", { cdnHost: item.host });
        readCfg();
        applyStyles();
        status(sec, "basic", "已保存");
      } catch (e) {
        cdnInput.value = cfg.cdnHost;
        status(sec, "basic", "保存失败");
      }
    });
    cdnPop.appendChild(opt);
  }
    // Size the CDN dropdown to its longest text (placeholder or option), min 260px; the font dropdown above matches it.
    requestAnimationFrame(() => {
      const ctx = document.createElement("canvas").getContext("2d");
      const style = getComputedStyle(cdnInput);
      ctx.font = style.fontSize + " " + style.fontFamily;
      const texts = CDN_HOSTS.map((item) => item.label).concat(cdnInput.placeholder);
      const width = Math.max(260, Math.ceil(Math.max(...texts.map((text) => ctx.measureText(text).width))) + 42) + "px";
      cdnInput.closest(".bila-dropdown").style.width = width;
      const fontDropdown = sec.querySelector('[data-bila="font-btn"]').closest(".bila-dropdown");
      fontDropdown.style.width = width;
    });
  const openCdnPop = () => {
    cdnPop.querySelectorAll("[data-bila-cdn-host]").forEach((el) => {
      el.classList.toggle("is-active", el.getAttribute("data-bila-cdn-host") === cdnInput.value);
    });
    openDropdown(cdnPop);
  };
  cdnInput.addEventListener("focus", openCdnPop);
  cdnInput.addEventListener("click", openCdnPop);

  for (const group of SAVE_GROUPS) {
    const save = async () => {
      const b = bridge();
      if (!b) return;
      status(sec, group, "保存中…");
      try {
        const payload = {};
        for (const entry of SETTINGS) {
          const ui = entry.ui;
          if (!ui || entry.group !== group) continue;
          const input = sec.querySelector('[data-bila="' + ui.el + '"]');
          switch (ui.kind) {
            case "text":
              payload[entry.key] = entry.trim ? input.value.trim() : input.value;
              break;
            case "lines":
              payload[entry.key] = input.value.split(/\r?\n/).map((s) => s.trim()).filter((s) => s);
              break;
            case "intLines":
              payload[entry.key] = input.value.split(/\r?\n/).map((s) => parseInt(s.trim(), 10)).filter((n) => Number.isInteger(n) && n > 0);
              break;
            case "number":
              payload[entry.key] = Math.max(0, parseInt(input.value, 10) || 0);
              break;
          }
        }
        await b.callNative("store/setData", "bilienhance.settings", payload);
        readCfg();
        applyStyles();
        status(sec, group, "已保存");
        applyVersion();
      } catch (e) {
        status(sec, group, "保存失败");
      }
    };
    sec.querySelector('[data-bila-save="' + group + '"]').addEventListener("click", save);
    sec.querySelectorAll('[data-bila-group="' + group + '"] input[type="text"]').forEach((input) => {
      input.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          save();
        }
      });
    });
  }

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
    for (const entry of SETTINGS) {
      const ui = entry.ui;
      if (!ui) continue;
      const value = cfg[entry.key];
      const input = ui === "toggle" ? sec.querySelector('[data-bila-toggle="' + entry.key + '"]')
        : ui.el ? sec.querySelector('[data-bila="' + ui.el + '"]') : null;
      if (input && input === document.activeElement && ui !== "toggle" && ui.kind !== "check") continue;
      if (ui === "toggle") {
        if (input) input.checked = value !== false;
        continue;
      }
      switch (ui.kind) {
        case "check":
          input.checked = !!value;
          break;
        case "text":
          input.value = value || "";
          break;
        case "lines":
        case "intLines":
          input.value = (value || []).join("\n");
          break;
        case "number":
          input.value = value || 0;
          break;
        case "group":
          sec.querySelectorAll("[" + ui.attr + "]").forEach((input) => {
            input.checked = (value || []).indexOf(input.getAttribute(ui.attr)) !== -1;
          });
          break;
        case "dropdown":
          syncSbServer(sec);
          break;
      }
    }
    const sponsor = sec.querySelector('[data-bila-group="sponsor"]');
    if (sponsor) sponsor.classList.toggle("bila-sb-off", !cfg.sponsorBlock);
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
  populateSbServers(sec);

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
    if (scroller) scroller.addEventListener("scroll", () => { state.scrollQuietUntil = Date.now() + 700; setTimeout(enforceSettingsActive, 0); }, true);
  }
}


module.exports = { install, ensureSettings, enforceSettingsActive, removeNativeFontBlock, syncEnhanceSection };
