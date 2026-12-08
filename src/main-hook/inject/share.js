"use strict";

// ---------------------------------------------------------------- share links

const { cfg } = require("./config");

const SHARE_PARAMS = [
  "share_medium", "share_source", "bbid", "ts", "spm_id_from", "vd_source",
  "from_spmid", "unique_k", "share_plat", "share_session_id", "share_tag",
  "share_from", "buvid", "up_id", "timestamp", "mid", "plat_id", "is_story_h5",
];

function cleanUrl(text) {
  if (typeof text !== "string") return text;
  return text.replace(/https?:\/\/[^\s<>"'\u0080-￿]+/gi, (raw) => {
    let url;
    try {
      url = new URL(raw);
    } catch (e) {
      return raw;
    }
    const host = url.hostname.toLowerCase();
    if (host !== "bilibili.com" && !host.endsWith(".bilibili.com") &&
        host !== "b23.tv" && host !== "bili2233.cn") return raw;
    let changed = false;
    for (const key of SHARE_PARAMS) {
      if (url.searchParams.has(key)) {
        url.searchParams.delete(key);
        changed = true;
      }
    }
    return changed ? url.toString() : raw;
  });
}

function install() {
  document.addEventListener("copy", (e) => {
    if (!cfg.cleanShareLinks || !e.clipboardData) return;
    const active = document.activeElement;
    const input = active && (active.tagName === "INPUT" || active.tagName === "TEXTAREA") &&
      typeof active.selectionStart === "number" && typeof active.selectionEnd === "number";
    const text = input ? active.value.substring(active.selectionStart, active.selectionEnd) : String(getSelection());
    const cleaned = cleanUrl(text);
    if (cleaned !== text) {
      e.clipboardData.setData("text/plain", cleaned);
      e.preventDefault();
    }
  }, true);

  try {
    const origWriteText = navigator.clipboard && navigator.clipboard.writeText;
    if (typeof origWriteText === "function") {
      navigator.clipboard.writeText = function (text) {
        if (!cfg.cleanShareLinks) return origWriteText.apply(this, arguments);
        return origWriteText.call(this, cleanUrl(text));
      };
    }
  } catch (e) {}
}

module.exports = { install };
