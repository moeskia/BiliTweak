"use strict";
const { SETTINGS, GROUPS } = require("../shared/settings-schema");
const { cfg, state, bridge, readCfg } = require("./config");
const { applyStyles, applyVersion } = require("./styles");
const { applyConfiguredFont, applyFontVar } = require("./page");
const { probeServers, sbServers, sbServerInfo, currentServer } = require("./sponsorblock");


/* ------------------------------------------------------------------ settings panel */

const ARROW = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" class="dropdown_select--button--icon rotate_90 p_absolute"><path fill="none" stroke-linejoin="round" stroke-linecap="round" stroke-width="145.067" stroke="currentColor" d="m341.333 170.667 341.334 341.332-341.334 341.335"></path></svg>`;

// kinds whose values are collected by the group save button
const SAVED_KINDS = ["text", "combo", "textarea", "lines", "intLines", "number"];

function kindOf(entry) {
  return entry.ui === "toggle" ? "toggle" : entry.ui && entry.ui.kind;
}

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

async function persist(sec, group, patch) {
  const submitted = SETTINGS.filter((entry) => Object.hasOwn(patch, entry.key) && SAVED_KINDS.includes(kindOf(entry)))
    .map((entry) => {
      const input = sec.querySelector('[data-bila="' + entry.ui.el + '"]');
      const dirty = sec.__bilaDirty.has(entry.key);
      sec.__bilaDirty.add(entry.key);
      return { entry, input, value: input.value, dirty };
    });
  try {
    const result = await bridge().callNative("store/setData", "bilitweak.settings", patch);
    if (result !== true) throw new Error("settings rejected");
    readCfg();
    for (const item of submitted) {
      if (item.input.value === item.value) sec.__bilaDirty.delete(item.entry.key);
    }
    syncEnhanceSection(sec);
    applyStyles();
    status(sec, group, "已保存");
    return true;
  } catch (e) {
    for (const item of submitted) {
      if (!item.dirty) sec.__bilaDirty.delete(item.entry.key);
    }
    status(sec, group, "保存失败");
    return false;
  }
}

/* ------------------------------------------------------------------ dropdown */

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

// A button trigger toggles the pop and shows label() in its first child; an <input> trigger
// (free text plus presets) opens on focus/click. Returns render(), which refreshes option
// texts, the active option and the label.
function dropdown(trigger, pop, values, { text, current, pick, label }) {
  const isInput = trigger.tagName === "INPUT";
  let rendered = null;
  const render = () => {
    const options = typeof values === "function" ? values() : values;
    if (!rendered || rendered.length !== options.length || options.some((value, index) => value !== rendered[index])) {
      rendered = options.slice();
      pop.innerHTML = "";
      for (const value of options) {
        const opt = document.createElement("div");
        opt.className = "dropdown_select--option cs_pointer";
        opt.__bilaValue = value;
        const title = document.createElement("div");
        title.className = "dropdown_select--option-title";
        opt.appendChild(title);
        opt.addEventListener("click", (event) => {
          event.stopPropagation();
          closeDropdown(pop);
          pick(value);
        });
        pop.appendChild(opt);
      }
    }
    const cur = current();
    for (const opt of pop.children) {
      opt.firstChild.textContent = text(opt.__bilaValue);
      opt.classList.toggle("is-active", opt.__bilaValue === cur);
    }
    if (label) trigger.firstElementChild.textContent = label();
  };
  const open = () => {
    render();
    openDropdown(pop, !isInput);
  };
  if (isInput) {
    trigger.addEventListener("focus", open);
    trigger.addEventListener("click", open);
  } else {
    trigger.addEventListener("click", (event) => {
      event.stopPropagation();
      if (pop.classList.contains("open")) closeDropdown(pop);
      else open();
    });
  }
  render();
  return render;
}

/* ------------------------------------------------------------------ custom controls */

// The font is not part of bilitweak.settings: it lives behind config/getSystemFont, so the
// panel re-reads it on build, on config/systemFontChange and on every settings sync.
const FONT = SETTINGS.find((entry) => kindOf(entry) === "font");

function refreshFont(sec) {
  const render = sec.__bilaRender[FONT.ui.el];
  const b = bridge();
  if (!render || !b) return;
  let current = null;
  try { current = b.callNativeSync("config/getSystemFont") || null; } catch (e) {}
  sec.__bilaFontId = current && current.id;
  sec.__bilaFontName = current && current.name;
  if (current && typeof current.dataFont === "string") state.expectedFontData = current.dataFont;
  render();
}

function populateFonts(sec) {
  if (sec.__bilaFonts) return;
  const b = bridge();
  if (!b) return;
  let fonts = [];
  try { fonts = b.callNativeSync("system/getFontsInfo") || []; } catch (e) { return; }
  if (!Array.isArray(fonts) || fonts.length === 0) return;
  sec.__bilaFonts = fonts.filter((f) => f && f.id);
  const el = FONT.ui.el;
  const byId = new Map(sec.__bilaFonts.map((font) => [font.id, font]));
  sec.__bilaRender[el] = dropdown(sec.querySelector('[data-bila="' + el + '-btn"]'), sec.querySelector('[data-bila="' + el + '-pop"]'),
    [...byId.keys()], {
      text: (id) => byId.get(id).name || id,
      current: () => sec.__bilaFontId,
      label: () => sec.__bilaFontName || "系统默认",
      pick: (id) => selectFont(sec, byId.get(id)),
    });
  refreshFont(sec);
}

async function selectFont(sec, font) {
  const b = bridge();
  if (!b) return;
  status(sec, FONT.group, "正在切换…");
  try {
    const result = await b.callNative("config/setSystemFont", font);
    if (result === false) throw new Error("font rejected");
    sec.__bilaFontId = font.id;
    sec.__bilaFontName = font.name || font.id;
    state.expectedFontData = font.dataFont || "";
    sec.__bilaRender[FONT.ui.el]();
    status(sec, FONT.group, "已切换：" + sec.__bilaFontName);
    applyConfiguredFont(true);
    applyFontVar();
  } catch (e) {
    status(sec, FONT.group, "切换失败");
  }
}

function bindCombo(sec, entry) {
  const input = sec.querySelector('[data-bila="' + entry.ui.el + '"]');
  const values = entry.ui.options.map((option) => option.value);
  const text = (value) => entry.ui.options.find((option) => option.value === value).label;
  dropdown(input, sec.querySelector('[data-bila="' + entry.ui.el + '-pop"]'), values, {
    text,
    current: () => input.value,
    pick: async (value) => {
      input.value = value;
      if (!await persist(sec, entry.group, { [entry.key]: value })) input.value = cfg[entry.key];
    },
  });
  // Size the combo to its longest text (placeholder or option), min 260px; the font dropdown matches it.
  requestAnimationFrame(() => {
    const ctx = document.createElement("canvas").getContext("2d");
    const style = getComputedStyle(input);
    ctx.font = style.fontSize + " " + style.fontFamily;
    const texts = values.map(text).concat(input.placeholder);
    const width = Math.max(260, Math.ceil(Math.max(...texts.map((t) => ctx.measureText(t).width))) + 42) + "px";
    input.closest(".bila-dropdown").style.width = width;
    const font = sec.querySelector('[data-bila="' + FONT.ui.el + '-btn"]');
    if (font) font.closest(".bila-dropdown").style.width = width;
  });
}

function sbServerText(sec, url) {
  const server = sbServers().find((item) => item.url === url);
  if (!server) return url.replace(/^https?:\/\//, "");
  let text = server.label + " - " + server.url.replace(/^https?:\/\//, "");
  const probe = sec.__bilaSbProbe && sec.__bilaSbProbe[server.url];
  if (probe) {
    if (probe.status === "ok" && probe.latency !== null) text += " · " + probe.latency + " ms";
    else text += " · " + ({ timeout: "超时", fail: "失败", format: "格式异常" }[probe.status] || "失败");
    if (sec.__bilaSbBest === server.url) text += " · 推荐";
  }
  return text;
}

function renderSbSource(sec) {
  const el = sec.querySelector('[data-bila="sb-server-source"]');
  if (!el) return;
  const info = sbServerInfo();
  el.textContent = "列表来源：" + info.source + "（" + info.servers.length + " 个节点）";
}

function bindServer(sec, entry) {
  const el = entry.ui.el;
  const render = sec.__bilaRender[el] = dropdown(sec.querySelector('[data-bila="' + el + '-btn"]'),
    sec.querySelector('[data-bila="' + el + '-pop"]'), () => sbServers().map((server) => server.url), {
      text: (url) => sbServerText(sec, url),
      current: () => currentServer().url,
      label: () => sbServerText(sec, currentServer().url),
      pick: async (url) => {
        await persist(sec, entry.group, { [entry.key]: url });
        render();
      },
    });
  sec.__bilaRender[el + "-source"] = () => renderSbSource(sec);
  renderSbSource(sec);
  const speed = sec.querySelector('[data-bila="' + el + '-speedtest"]');
  speed.addEventListener("click", async () => {
    speed.disabled = true;
    speed.textContent = "测速中…";
    status(sec, entry.group, "正在测速…");
    try {
      const results = await probeServers();
      sec.__bilaSbProbe = {};
      for (const result of results) sec.__bilaSbProbe[result.url] = result;
      const usable = results.filter((result) => result.status === "ok" && result.latency !== null)
        .sort((a, b) => a.latency - b.latency);
      sec.__bilaSbBest = usable[0] ? usable[0].url : "";
      render();
      status(sec, entry.group, usable[0] ? "测速完成，最快：" + usable[0].label : "测速完成，无可用节点");
    } catch (e) {
      status(sec, entry.group, "测速失败");
    } finally {
      speed.disabled = false;
      speed.textContent = "测速";
    }
  });
}

/* ------------------------------------------------------------------ markup */

function statusHtml(group) {
  return `<span class="b_text text3" data-bila-status="${group}"></span>`;
}

function saveHtml(group) {
  return `<button type="button" class="vui_button" data-bila-save="${group}">保存</button>`;
}

function checkboxHtml(attrs, label, extraClass) {
  return `<label role="checkbox" class="vui_checkbox vui_checkbox--large vui_checkbox--pink${extraClass || ""}">
  <span class="vui_checkbox--input">
    <input type="checkbox" class="vui_checkbox--input-original" ${attrs}>
    <span class="vui_checkbox--input-box"></span>
  </span>
  <span class="vui_checkbox--label">${label}</span>
</label>`;
}

function controlHtml(entry, prev, inlineSave) {
  const ui = entry.ui;
  const placeholder = ui.placeholder ? ` placeholder="${ui.placeholder}"` : "";
  switch (ui.kind) {
    case "check":
      return checkboxHtml(`data-bila="${ui.el}"`, ui.label, " mt_sm");
    case "textarea":
      return `<textarea class="vui_input text1" data-bila="${ui.el}" rows="${ui.rows || 3}"${placeholder}></textarea>`;
    case "lines":
    case "intLines":
      return `<div><p class="b_text text2">${ui.label}</p><textarea class="vui_input text1 mt_sm" data-bila="${ui.el}" rows="3"${placeholder}></textarea></div>`;
    case "number":
      return `<label class="b_text text2">${ui.label}<input type="text" class="vui_input text1" data-bila="${ui.el}" placeholder="0"></label>`;
    case "text": {
      const input = `<input type="text" class="vui_input text1${inlineSave ? "" : " mt_sm"}" data-bila="${ui.el}"${placeholder} style="width:240px;max-width:100%">`;
      return `<div class="bila-field"><p class="b_text text2">${ui.label}</p>${inlineSave
        ? `<div class="bila-inline mt_sm">${input}${saveHtml(entry.group)}${statusHtml(entry.group)}</div>` : input}</div>`;
    }
    case "combo":
      return `<div class="bila-field"><p class="b_text text2">${ui.label}</p><div class="bila-dropdown mt_sm"><input type="text" class="vui_input" data-bila="${ui.el}"${placeholder}>${ARROW}<div class="bila-dropdown-pop" data-bila="${ui.el}-pop"></div></div></div>`;
    case "font":
      return `<p class="b_text text2">${ui.label}</p><div class="bila-dropdown"><button type="button" class="vui_button dropdown_select--button mt_sm p_relative fs_4 text_ellipsis text_left" data-bila="${ui.el}-btn"><span data-bila="${ui.el}-label">系统默认</span>${ARROW}</button><div class="bila-dropdown-pop" data-bila="${ui.el}-pop"></div></div>`;
    case "server":
      return `<div class="bila-key-row bila-sb-server-row mt_sm"><span class="b_text bila-key-label">${ui.label}</span><div class="bila-dropdown" title="点击选项立即保存"><button type="button" class="vui_button dropdown_select--button p_relative fs_4 text_ellipsis text_left" data-bila="${ui.el}-btn"><span data-bila="${ui.el}-label"></span>${ARROW}</button><div class="bila-dropdown-pop" data-bila="${ui.el}-pop"></div></div><button type="button" class="vui_button" data-bila="${ui.el}-speedtest">测速</button></div><p class="b_text text3 mt_sm" data-bila="sb-server-source"></p>`;
    case "group": {
      // consecutive checkbox rows stack without a gap, like the toggle grid
      const gap = prev && kindOf(prev) === "group" ? "" : " mt_sm";
      const options = entry.options.map((option) => checkboxHtml(`${ui.attr}="${option.value}"`, option.label)).join("");
      return `<div class="bila-key-row${gap}"><span class="b_text bila-key-label">${ui.label}</span><span class="bila-key-options">${options}</span></div>`;
    }
  }
  return "";
}

// consecutive controls of these kinds share one layout container
const RUNS = { lines: "bila-block-grid", intLines: "bila-block-grid", number: "bila-number-row mt_sm", text: "bila-basic-row mt_md", combo: "bila-basic-row mt_md" };

// A group gets a save button as soon as it holds a SAVED_KINDS control: after its last text
// field when GROUPS asks for "inline" and one exists, otherwise in the title.
function savePlacement(group) {
  const controls = SETTINGS.filter((entry) => entry.group === group.id && SAVED_KINDS.indexOf(kindOf(entry)) !== -1);
  if (!controls.length) return null;
  const lastText = group.save === "inline" ? controls.filter((entry) => kindOf(entry) === "text").pop() : null;
  return lastText ? { inline: lastText } : { title: true };
}

function groupHtml(group) {
  const entries = SETTINGS.filter((entry) => entry.group === group.id && entry.ui);
  const toggles = entries.filter((entry) => entry.ui === "toggle");
  const controls = entries.filter((entry) => entry.ui !== "toggle");
  const save = savePlacement(group);
  const lastText = save && save.inline;
  let html = toggles.length ? `<div class="bila-toggle-grid">${toggles.map((entry) =>
    checkboxHtml(`data-bila-toggle="${entry.key}"`, entry.label + (entry.hint ? ` <span class="bila-hint">${entry.hint}</span>` : ""))).join("")}</div>` : "";
  for (let i = 0; i < controls.length;) {
    const run = RUNS[controls[i].ui.kind];
    let j = i + 1;
    while (run && j < controls.length && RUNS[controls[j].ui.kind] === run) j++;
    const items = controls.slice(i, j);
    const body = items.map((entry, k) => controlHtml(entry, k ? items[k - 1] : controls[i - 1], entry === lastText)).join("");
    html += run ? `<div class="${run}">${body}</div>` : body;
    html += items.filter((entry) => entry.ui.note).map((entry) => `<p class="b_text text3 bila-cdn-hint">${entry.ui.note}</p>`).join("");
    i = j;
  }
  const title = group.title + (group.hint ? `<span class="bila-hint">${group.hint}</span>` : "") +
    (save && save.title ? `<span class="bila-group-actions bila-title-actions">${statusHtml(group.id)}${saveHtml(group.id)}</span>`
      : save ? "" : statusHtml(group.id));
  return `<div class="mt_md" data-bila-group="${group.id}"><p class="b_text text1 bila-group-title">${title}</p><div class="bila-group-content mt_sm">${html}</div></div>`;
}

/* ------------------------------------------------------------------ build / sync */

function readControl(entry, input) {
  switch (entry.ui.kind) {
    case "text":
    case "combo":
    case "textarea":
      return entry.trim ? input.value.trim() : input.value;
    case "lines":
      return input.value.split(/\r?\n/).map((s) => s.trim()).filter((s) => s);
    case "intLines":
      return input.value.split(/\r?\n/).map((s) => parseInt(s.trim(), 10)).filter((n) => Number.isInteger(n) && n > 0);
    case "number":
      return Math.max(0, parseInt(input.value, 10) || 0);
  }
}

function buildEnhanceSection() {
  const sec = document.createElement("div");
  sec.className = "settings_content--item bila-enhance";
  sec.__bilaRender = {};
  sec.__bilaDirty = new Set();
  sec.innerHTML = `<h4 class="b_text mt_0 bila-enhance-title">增强设置
<a class="bila-project-link" href="https://github.com/moeskia/BiliTweak" target="_blank" rel="noopener noreferrer"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true"><path d="M12 .297C5.37.297 0 5.67 0 12.297c0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.043-1.61-4.043-1.61-.546-1.387-1.333-1.756-1.333-1.756-1.09-.745.083-.73.083-.73 1.205.085 1.838 1.237 1.838 1.237 1.07 1.835 2.807 1.305 3.492.998.108-.776.418-1.305.762-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.467-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23a11.51 11.51 0 0 1 3-.404c1.02.005 2.045.138 3 .404 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12"/></svg><span>BiliTweak</span></a></h4>${GROUPS.map(groupHtml).join("")}`;
  const resize = () => sec.classList.toggle("bila-narrow", sec.clientWidth < 640);
  if (typeof ResizeObserver === "function") new ResizeObserver(resize).observe(sec);
  resize();

  sec.querySelector(".bila-project-link").addEventListener("click", async (event) => {
    event.preventDefault();
    event.stopPropagation();
    try {
      await bridge().callNative("window/openInBrowser", "https://github.com/moeskia/BiliTweak");
    } catch (e) {
      console.warn("[BiliTweak] open project link failed:", e);
    }
  });

  sec.addEventListener("input", (event) => {
    const entry = SETTINGS.find((item) => item.ui && item.ui.el === event.target.dataset.bila && SAVED_KINDS.includes(kindOf(item)));
    if (entry) sec.__bilaDirty.add(entry.key);
  });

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
    if (!await persist(sec, entry.group, { [entry.key]: value })) {
      if (entry.ui.kind === "group") syncEnhanceSection(sec);
      else input.checked = !!cfg[entry.key];
      if (label) label.classList.toggle("vui_checkbox--checked", input.checked);
    }
  });

  for (const entry of SETTINGS) {
    if (kindOf(entry) === "combo") bindCombo(sec, entry);
    if (kindOf(entry) === "server") bindServer(sec, entry);
  }

  for (const group of GROUPS.filter(savePlacement)) {
    const save = async () => {
      if (!bridge()) return;
      status(sec, group.id, "保存中…");
      const payload = {};
      for (const entry of SETTINGS) {
        if (entry.group !== group.id || SAVED_KINDS.indexOf(kindOf(entry)) === -1) continue;
        payload[entry.key] = readControl(entry, sec.querySelector('[data-bila="' + entry.ui.el + '"]'));
      }
      if (await persist(sec, group.id, payload)) applyVersion();
    };
    sec.querySelector('[data-bila-save="' + group.id + '"]').addEventListener("click", save);
    sec.querySelectorAll('[data-bila-group="' + group.id + '"] input[type="text"]').forEach((input) => {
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
    for (const entry of SETTINGS) {
      const ui = entry.ui;
      const kind = kindOf(entry);
      if (!kind) continue;
      const value = cfg[entry.key];
      const input = kind === "toggle" ? sec.querySelector('[data-bila-toggle="' + entry.key + '"]')
        : ui.el ? sec.querySelector('[data-bila="' + ui.el + '"]') : null;
      if (SAVED_KINDS.includes(kind) && (sec.__bilaDirty.has(entry.key) || input === document.activeElement)) continue;
      switch (kind) {
        case "toggle":
          if (input) input.checked = value !== false;
          break;
        case "check":
          input.checked = !!value;
          break;
        case "text":
        case "combo":
        case "textarea":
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
          sec.querySelectorAll("[" + ui.attr + "]").forEach((el) => {
            el.checked = (value || []).indexOf(el.getAttribute(ui.attr)) !== -1;
          });
          break;
        case "server":
          sec.__bilaRender[ui.el]();
          if (sec.__bilaRender[ui.el + "-source"]) sec.__bilaRender[ui.el + "-source"]();
          break;
        case "font":
          refreshFont(sec);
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
