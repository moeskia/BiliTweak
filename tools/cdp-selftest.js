#!/usr/bin/env node
/*
 * Black-box BiliTweak regression checks via CDP, IPC, DOM, fetch and clipboard.
 * Settings and the main-window hash are restored afterwards. The client must be
 * running on CDP port 9333 (sh analysis/restart.sh). Run:
 *   node tools/cdp-selftest.js [--only <substring>]
 */
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { connect } = require("./cdp");

const args = process.argv.slice(2);
const only = args[0] === "--only" ? args[1] || "" : "";
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const results = [];
let main;
let originalSettings;
let originalHash;
const settingsFile = path.join(process.env.LOCALAPPDATA || "", "BiliTweak", "settings.json");
let originalSnapshot;

function concise(value) {
  return JSON.stringify(value);
}

async function ev(expression, target = main) {
  const response = await target.send("Runtime.evaluate", {
    expression, awaitPromise: true, returnByValue: true, userGesture: true,
  });
  if (response.error) throw new Error(response.error.message);
  if (response.result && response.result.exceptionDetails) {
    const detail = response.result.exceptionDetails;
    throw new Error(detail.exception && detail.exception.description || detail.text);
  }
  return response.result && response.result.result ? response.result.result.value : undefined;
}

async function waitFor(expression, ms = 5000, target = main) {
  const deadline = Date.now() + ms;
  let last;
  while (Date.now() < deadline) {
    try {
      last = await ev(`(() => { const v = (${expression}); return { ok: !!v, value: v }; })()`, target);
      if (last.ok) return last.value;
    } catch (error) { last = error; }
    await sleep(100);
  }
  throw new Error(`timeout waiting for ${expression}${last instanceof Error ? ": " + last.message : ""}`);
}

const getData = () => ev(`biliBridgePc.callNative("store/getData", "bilitweak.settings")`);
async function setData(patch) {
  await ev(`biliBridgePc.callNative("store/setData", "bilitweak.settings", ${JSON.stringify(patch)})`);
  await sleep(180);
}
async function navigate(hash) {
  await ev(`(() => { location.hash = ${JSON.stringify(hash)}; return location.hash; })()`);
  await sleep(600);
}

function selected(name) {
  return !only || name.includes(only);
}
async function check(name, fn) {
  if (!selected(name)) return;
  try {
    const value = await Promise.race([
      Promise.resolve().then(fn),
      sleep(15000).then(() => { throw new Error("check timeout"); }),
    ]);
    if (value && value.skip) {
      results.push("skip");
      console.log(`SKIP ${name}: ${value.skip}`);
    } else {
      results.push("pass");
      console.log(`PASS ${name}`);
    }
  } catch (error) {
    results.push("fail");
    const detail = error.code === "ERR_ASSERTION" && error.actual !== undefined
      ? `${error.message.split("\n")[0]} actual=${concise(error.actual)} expected=${concise(error.expected)}`
      : String(error.message || error);
    console.log(`FAIL ${name}: ${detail.split("\n")[0].slice(0, 500)}`);
  }
}

function sampleValue(key, value) {
  if (typeof value === "boolean") return !value;
  if (typeof value === "number") return value + 7;
  if (typeof value === "string") {
    return { fakeVersion: "9.9.9", cdnHost: "upos-sz-mirrorcos.bilivideo.com", customCss: "/*selftest*/", sbServer: "https://bsb.yqu.moe" }[key] || "selftest";
  }
  if (Array.isArray(value)) {
    if (key === "blockMids" || key === "hideSidebarKeys" || key === "hideHomeTabs" || key === "sbCategories") {
      return { blockMids: [123], hideSidebarKeys: ["theme"], hideHomeTabs: ["cinema"], sbCategories: ["poi_highlight"] }[key];
    }
    if (value.every((x) => typeof x === "string")) return ["selftest"];
    if (value.every((x) => typeof x === "number")) return [123];
  }
  return undefined;
}

async function reloadPanel() {
  await navigate("#/page/home/recommends");
  await main.send("Page.reload");
  await sleep(1200);
  await navigate("#/page/settings");
  await waitFor(`document.querySelector(".bila-enhance")`, 10000);
}

async function copyInput(enabled) {
  await setData({ cleanShareLinks: enabled });
  await main.send("Page.bringToFront");
  await ev("window.focus()");
  await sleep(250);
  return ev(`(async () => {
    const input = document.createElement("input");
    input.style.cssText = "position:fixed;left:0;top:0;z-index:2147483647";
    input.value = "https://www.bilibili.com/video/BV1xx411c7mD/?share_source=copy_web&vd_source=abc&p=2#r";
    document.body.appendChild(input); input.focus(); input.select();
    try {
      document.execCommand("copy");
      return await navigator.clipboard.readText();
    } finally { input.remove(); }
  })()`);
}

async function run() {
  main = await connect(null, false);
  originalSettings = await getData();
  assert(originalSettings && typeof originalSettings === "object", "settings unavailable");
  originalSnapshot = JSON.parse(fs.readFileSync(settingsFile, "utf8"));
  originalHash = await ev("location.hash");

  await check("inject.marker", async () => {
    assert.ok(await ev("window.__BILI_TWEAK__"), "injection marker missing");
  });

  await check("settings.compat", async () => {
    const c = (await getData()).compat;
    assert(c && typeof c.app === "string" && typeof c.electron === "string" && typeof c.verified === "boolean",
      `invalid compat: ${concise(c)}`);
  });

  for (const [key, oldValue] of Object.entries(originalSettings)) {
    if (["compat", "systemFont", "safeModeOnce"].includes(key)) continue;
    const name = `settings.roundtrip.${key}`;
    await check(name, async () => {
      const value = sampleValue(key, oldValue);
      if (value === undefined) return { skip: `unsupported type for ${concise(oldValue)}` };
      try {
        await setData({ [key]: value });
        const now = await getData();
        assert.deepStrictEqual(now[key], value, "stored value differs");
        for (const other of Object.keys(originalSettings)) {
          if (other !== key && other !== "compat") {
            assert.deepStrictEqual(now[other], originalSettings[other], `cross-key change: ${other}`);
          }
        }
      } finally { await setData({ [key]: oldValue }); }
    });
  }

  const validations = [
    ["minViews", 2.7, 2],
    ["minDuration", -5, 0],
    ["cdnHost", "http://x/y", ""],
    ["hideSidebarKeys", ["home", "bogus", "upload", "upload"], ["upload"]],
    ["hideHomeTabs", ["recommend", "hot", "hot"], ["hot"]],
    ["blockMids", [1, -2, 3.5, "4"], [1]],
    ["filterFeedAds", "yes", originalSettings.filterFeedAds],
  ];
  for (const [key, value, expected] of validations) {
    if (!(key in originalSettings)) continue;
    await check(`settings.validate.${key}`, async () => {
      try {
        await setData({ [key]: value });
        assert.deepStrictEqual((await getData())[key], expected);
      } finally { await setData({ [key]: originalSettings[key] }); }
    });
  }

  await check("settings.broadcast", async () => {
    if (!(await ev(`typeof biliBridgePc.addListener === "function"`))) return { skip: "addListener unavailable" };
    const key = "cleanShareLinks";
    const value = !originalSettings[key];
    try {
      await ev(`(() => {
        window.__selftestBroadcast = [];
        biliBridgePc.addListener("bilitweak/settingsChange", (...args) => window.__selftestBroadcast.push(args));
        return true;
      })()`);
      await setData({ [key]: value });
      const payload = await waitFor(`window.__selftestBroadcast.length && window.__selftestBroadcast[window.__selftestBroadcast.length - 1].find(x => x && x.cleanShareLinks === ${value})`, 2000);
      assert(payload, `listener payload lacks new value: ${concise(payload)}`);
    } finally { await setData({ [key]: originalSettings[key] }); }
  });

  await navigate("#/page/settings");
  await check("panel.render", async () => {
    await reloadPanel();
    const dom = await ev(`(() => {
      const s = document.querySelector(".bila-enhance");
      return {
        toggles: [...s.querySelectorAll("[data-bila-toggle]")].map(e => e.getAttribute("data-bila-toggle")),
        inputs: ["fakever", "cdn-host", "custom-css"].map(k => !!s.querySelector('[data-bila="' + k + '"]')),
        saves: [...s.querySelectorAll("[data-bila-save]")].map(e => e.dataset.bilaSave).sort(),
        globalSave: !!s.querySelector('[data-bila="save"]'),
        statuses: [...s.querySelectorAll("[data-bila-status]")].map(e => e.dataset.bilaStatus).sort(),
        sides: s.querySelectorAll("[data-bila-side]").length,
        tabs: s.querySelectorAll("[data-bila-hometab]").length,
      };
    })()`);
    assert(dom.toggles.length >= 10, `only ${dom.toggles.length} toggles`);
    const settings = await getData();
    for (const key of dom.toggles) assert(key in settings && typeof settings[key] === "boolean", `unknown toggle ${key}`);
    assert(dom.inputs.every(Boolean), `required inputs missing: ${concise(dom.inputs)}`);
    assert.deepStrictEqual(dom.saves, ["advanced", "basic", "block"], "group save buttons differ");
    assert.deepStrictEqual(dom.statuses, ["ads", "advanced", "basic", "block", "page", "privacy", "sponsor"], "group status spans differ");
    assert.strictEqual(dom.globalSave, false, "global save button remains");
    assert.strictEqual(dom.sides, 6, "sidebar toggle count");
    assert.strictEqual(dom.tabs, 4, "home tab toggle count");
  });

  await check("panel.sync", async () => {
    const stored = await getData();
    const values = await ev(`(() => {
      const s = document.querySelector(".bila-enhance");
      if (!s) return null;
      const q = k => s.querySelector('[data-bila="' + k + '"]');
      return {
        toggles: Object.fromEntries([...s.querySelectorAll("[data-bila-toggle]")].map(e => [e.dataset.bilaToggle, e.checked])),
        fakeVersion: q("fakever").value, cdnHost: q("cdn-host").value, customCss: q("custom-css").value,
        blockKeywords: q("block-keywords").value, blockUpNames: q("block-upnames").value,
        blockReasons: q("block-reasons").value, blockMids: q("block-mids").value,
      };
    })()`);
    assert(values, "panel missing");
    for (const [key, checked] of Object.entries(values.toggles)) assert.strictEqual(checked, stored[key], key);
    for (const key of ["fakeVersion", "cdnHost", "customCss"]) assert.strictEqual(values[key], stored[key], key);
    for (const key of ["blockKeywords", "blockUpNames", "blockReasons", "blockMids"]) {
      assert.strictEqual(values[key], stored[key].join("\n"), key);
    }
  });

  await check("panel.toggle.instant", async () => {
    const before = await getData();
    const expected = !before.cleanShareLinks;
    try {
      await ev(`document.querySelector('[data-bila-toggle="cleanShareLinks"]').closest("label").click()`);
      await waitFor(`biliBridgePc.callNativeSync("store/getData", "bilitweak.settings").cleanShareLinks === ${expected}`, 2000);
      assert.strictEqual((await getData()).cleanShareLinks, expected);
      assert.strictEqual(await ev(`document.querySelector('[data-bila-status="privacy"]').textContent`), "已保存");
    } finally { await setData({ cleanShareLinks: before.cleanShareLinks }); }
  });

  await check("panel.group.save", async () => {
    const before = await getData();
    try {
      await ev(`(() => {
        const fake = document.querySelector('[data-bila="fakever"]');
        fake.focus(); fake.value = "8.8.8";
        fake.dispatchEvent(new Event("input", { bubbles: true }));
        fake.dispatchEvent(new Event("change", { bubbles: true }));
        const keywords = document.querySelector('[data-bila="block-keywords"]');
        keywords.focus(); keywords.value = "selftest-group-save";
        keywords.dispatchEvent(new Event("input", { bubbles: true }));
        document.querySelector('[data-bila-save="basic"]').click();
        return true;
      })()`);
      await waitFor(`biliBridgePc.callNativeSync("store/getData", "bilitweak.settings").fakeVersion === "8.8.8"`, 2000);
      assert.deepStrictEqual((await getData()).blockKeywords, before.blockKeywords, "keywords saved before block save");
      await ev(`document.querySelector('[data-bila-save="block"]').click()`);
      await waitFor(`biliBridgePc.callNativeSync("store/getData", "bilitweak.settings").blockKeywords.includes("selftest-group-save")`, 2000);
      assert.deepStrictEqual((await getData()).blockKeywords, ["selftest-group-save"]);
    } finally {
      await setData({ fakeVersion: before.fakeVersion, blockKeywords: before.blockKeywords });
    }
    await ev(`document.querySelector('[data-bila="block-keywords"]').blur()`);
    await setData({ blockKeywords: before.blockKeywords });
    assert.strictEqual(await ev(`document.querySelector('[data-bila="block-keywords"]').value`), before.blockKeywords.join("\n"));
    await navigate("#/page/home/recommends");
    await navigate("#/page/settings");
    await waitFor(`document.querySelector(".bila-enhance")`, 10000);
    await sleep(300);
    const restored = await ev(`({
      fake: document.querySelector('[data-bila="fakever"]').value,
      keywords: document.querySelector('[data-bila="block-keywords"]').value,
    })`);
    assert.strictEqual(restored.fake, before.fakeVersion, "restored fakeVersion not shown");
    assert.strictEqual(restored.keywords, before.blockKeywords.join("\n"), "restored keywords not shown");
  });

  await check("panel.dropdown", async () => {
    await ev(`document.querySelector('[data-bila="cdn-host"]').click()`);
    await waitFor(`document.querySelector('[data-bila="cdn-pop"]').classList.contains("open")`);
    await ev(`document.querySelector('[data-bila="font-btn"]').click()`);
    await waitFor(`document.querySelector('[data-bila="font-pop"]').classList.contains("open")`);
    assert.strictEqual(await ev(`document.querySelector('[data-bila="cdn-pop"]').classList.contains("open")`), false,
      "CDN pop did not close");
    await ev(`document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`);
    assert.strictEqual(await ev(`!!document.querySelector(".bila-enhance .bila-dropdown-pop.open")`), false, "Escape did not close");
    await ev(`document.querySelector('[data-bila="cdn-host"]').click()`);
    await waitFor(`document.querySelector('[data-bila="cdn-pop"]').classList.contains("open")`);
    await ev(`document.querySelector(".bila-enhance h4").click()`);
    assert.strictEqual(await ev(`!!document.querySelector(".bila-enhance .bila-dropdown-pop.open")`), false, "outside click did not close");
  });

  await check("style.toggles", async () => {
    try {
      await setData({ hidePageAds: true });
      await waitFor(`document.getElementById("bila-ad-style")`, 2000);
      await setData({ hidePageAds: false });
      await waitFor(`!document.getElementById("bila-ad-style")`, 2000);
      await setData({ hideSidebarKeys: ["theme"] });
      await waitFor(`(() => { const e = document.querySelector('li[data-fold-key="theme"]'); return e && getComputedStyle(e).display === "none"; })()`, 2000);
      await setData({ hideSidebarKeys: [] });
      await waitFor(`(() => { const e = document.querySelector('li[data-fold-key="theme"]'); return e && getComputedStyle(e).display !== "none"; })()`, 2000);
      await setData({ customCss: "/*selftest*/ body{}" });
      await waitFor(`document.getElementById("bila-user-css")?.textContent.includes("/*selftest*/ body{}")`, 2000);
    } finally {
      await setData({ hidePageAds: originalSettings.hidePageAds, hideSidebarKeys: originalSettings.hideSidebarKeys, customCss: originalSettings.customCss });
    }
  });

  await navigate("#/page/home/recommends");
  await check("home.tabs", async () => {
    try {
      await setData({ hideHomeTabs: ["hot"] });
      await waitFor(`(() => { const e = [...document.querySelectorAll(".app_home .vui_tabs--nav-item")].find(e => e.textContent.trim() === "热门"); return e && getComputedStyle(e).display === "none"; })()`, 4000);
      await setData({ hideHomeTabs: [] });
      await waitFor(`(() => { const e = [...document.querySelectorAll(".app_home .vui_tabs--nav-item")].find(e => e.textContent.trim() === "热门"); return e && getComputedStyle(e).display !== "none"; })()`, 4000);
    } finally { await setData({ hideHomeTabs: originalSettings.hideHomeTabs }); }
  });

  await check("feed.filter", async () => {
    const url = await ev(`(() => {
      const e = performance.getEntriesByType("resource").reverse().find(e => /\\/index\\/top\\/feed\\/rcmd/.test(e.name));
      return e && e.name;
    })()`);
    if (!url) return { skip: "no recorded /index/top/feed/rcmd resource" };
    const baseline = { blockKeywords: [], blockUpNames: [], blockMids: [], minDuration: 0, minViews: 0, maxAgeDays: 0, hideLivePgcCards: false };
    const fetchItems = async () => {
      const items = await ev(`fetch(${JSON.stringify(url)}, { credentials: "include" }).then(r => r.json()).then(j => j.data && j.data.item || [])`);
      assert(Array.isArray(items) && items.length, "feed response has no data.item");
      return items;
    };
    try {
      await setData(baseline);
      const items = await fetchItems();
      const item = items.find(x => x && typeof x.title === "string" && x.title && x.owner && typeof x.owner.name === "string" && x.owner.name);
      if (!item) return { skip: "no feed item with both title and owner.name" };
      await setData({ blockKeywords: [item.title] });
      const filteredTitle = await fetchItems();
      assert(!filteredTitle.some(x => x.title === item.title), "blocked title still present");
      await setData({ blockKeywords: [], blockUpNames: [item.owner.name] });
      const filteredOwner = await fetchItems();
      assert(!filteredOwner.some(x => x.owner && x.owner.name === item.owner.name), "blocked UP name still present");
    } finally {
      await setData({ blockKeywords: originalSettings.blockKeywords, blockUpNames: originalSettings.blockUpNames,
        blockMids: originalSettings.blockMids, minDuration: originalSettings.minDuration,
        minViews: originalSettings.minViews, maxAgeDays: originalSettings.maxAgeDays, hideLivePgcCards: originalSettings.hideLivePgcCards });
    }
  });

  await check("share.clean", async () => {
    const input = "https://www.bilibili.com/video/BV1xx411c7mD/?share_source=copy_web&vd_source=abc&p=2#r";
    const expected = "https://www.bilibili.com/video/BV1xx411c7mD/?p=2#r";
    try {
      const cleaned = await copyInput(true);
      assert.strictEqual(cleaned, expected);
      const raw = await copyInput(false);
      assert.strictEqual(raw, input);
    } catch (error) {
      if (/clipboard|readText|permission|denied|focused/i.test(error.message)) return { skip: error.message.split("\n")[0] };
      throw error;
    } finally { await setData({ cleanShareLinks: originalSettings.cleanShareLinks }); }
  });

  await check("ipc.version", async () => {
    try {
      await setData({ fakeVersion: "" });
      const baseline = (await ev(`biliBridgePc.callNative("app/version")`)).data;
      await setData({ fakeVersion: "9.9.9" });
      assert.strictEqual((await ev(`biliBridgePc.callNative("app/version")`)).data, "9.9.9");
      await setData({ fakeVersion: "" });
      assert.strictEqual((await ev(`biliBridgePc.callNative("app/version")`)).data, baseline);
    } finally { await setData({ fakeVersion: originalSettings.fakeVersion }); }
  });

  await check("ipc.anonDanmu.guard", async () => {
    const value = await ev(`biliBridgePc.callNative("store/getData", "bilitweak.anonDanmu:https://example.com/x")`);
    assert.strictEqual(value, null);
  });

  await check("player.avid", async () => {
    let player;
    const oldMatch = process.env.MATCH;
    try {
      process.env.MATCH = "player\\.html";
      player = await connect(null, false);
    } catch (error) { return { skip: "no player.html target" }; }
    finally { if (oldMatch === undefined) delete process.env.MATCH; else process.env.MATCH = oldMatch; }
    try {
      const value = await ev(`(() => {
        const anchor = document.querySelector(".app_video--detail-bvid");
        if (!anchor) return null;
        const el = anchor.querySelector(".bila-avid");
        return { text: el && el.textContent, aid: new URLSearchParams(location.search).get("aid") };
      })()`, player);
      if (!value) return { skip: "player target has no .app_video--detail-bvid" };
      if (!value.aid && !(await ev(`document.querySelector(".app_video--detail-bvid .bvid")?.textContent.trim()`, player))) {
        return { skip: "player target has no aid or BV id" };
      }
      assert(value.text && /^av\d+$/.test(value.text), `unexpected AV text: ${concise(value.text)}`);
      if (value.aid) assert.strictEqual(value.text, "av" + value.aid);
    } finally { player.close(); }
  });
}

(async () => {
  let restoreError;
  try { await run(); }
  catch (error) {
    results.push("fail");
    console.log(`FAIL setup: ${error.message}`);
  } finally {
    if (main && originalSettings) {
      try {
        const snapshot = { ...originalSettings };
        delete snapshot.compat;
        Object.assign(snapshot, originalSnapshot);
        await setData(snapshot);
        await navigate("#/page/home/recommends");
        const restored = await getData();
        const actual = { ...restored };
        delete actual.compat;
        const expected = { ...snapshot };
        delete expected.systemFont; // publicCfg intentionally omits systemFont
        delete actual.systemFont;
        assert.deepStrictEqual(actual, expected, "settings restore differs");
        assert.strictEqual(await ev("location.hash"), "#/page/home/recommends", "home hash not restored");
        console.log("restored settings");
      } catch (error) {
        restoreError = error;
        results.push("fail");
        console.log(`FAIL restore: ${error.message}`);
      }
      main.close();
    }
    const pass = results.filter(x => x === "pass").length;
    const fail = results.filter(x => x === "fail").length;
    const skip = results.filter(x => x === "skip").length;
    console.log(`${pass} passed, ${fail} failed, ${skip} skipped`);
    process.exitCode = fail || restoreError ? 1 : 0;
  }
})();
