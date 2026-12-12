"use strict";

// Feature 3: hideCommentAds — strip goods/commercial jump_url entries from reply JSON
const GOODS_RE = /mall\.bilibili\.com|gaoneng|cm\.bilibili\.com|taobao\.com|tb\.cn|jd\.com|pinduoduo/i;
const REPLY_HIT = new RegExp('"(?:cm|cm_info|goods_item_id|goods_show_type)"\\s*:|' + GOODS_RE.source, "i");

function isGoodsJumpUrl(v) {
  if (!v || typeof v !== "object") return false;
  if (v.extra && typeof v.extra === "object") {
    if (v.extra.goods_item_id || v.extra.goods_show_type) return true;
    // Keep word-search links (blue search-keyword on normal comments)
    if (v.extra.is_word_search) return false;
  }
  if (v.pc_url && GOODS_RE.test(v.pc_url)) return true;
  if (v.app_url_schema && GOODS_RE.test(v.app_url_schema)) return true;
  if (v.click_report && GOODS_RE.test(v.click_report)) return true;
  return false;
}

function scrubJumpUrls(reply) {
  if (!reply || typeof reply !== "object") return false;
  const c = reply.content;
  if (!c || typeof c !== "object" || !c.jump_url || typeof c.jump_url !== "object") return false;
  let changed = false;
  for (const key of Object.keys(c.jump_url)) {
    if (isGoodsJumpUrl(c.jump_url[key])) {
      delete c.jump_url[key];
      changed = true;
    }
  }
  return changed;
}

function scrubComments(j) {
  if (!j || typeof j !== "object") return false;
  const d = j.data;
  if (!d || typeof d !== "object") return false;
  let changed = false;
  if (d.cm) { d.cm = null; changed = true; }
  if (d.cm_info) { d.cm_info = null; changed = true; }
  // UP主推荐商品 pinned card
  if (d.top && d.top.upper) {
    if (scrubJumpUrls(d.top.upper)) {
      d.top.upper = null;
      changed = true;
    }
  }
  // UP置顶回复
  if (d.upper && d.upper.top) {
    if (scrubJumpUrls(d.upper.top)) changed = true;
  }
  // Regular replies + sub-replies
  if (Array.isArray(d.replies)) {
    for (const r of d.replies) {
      if (scrubJumpUrls(r)) changed = true;
      if (r && Array.isArray(r.replies)) {
        for (const sub of r.replies) {
          if (scrubJumpUrls(sub)) changed = true;
        }
      }
    }
  }
  return changed;
}

module.exports = { REPLY_HIT, scrubComments };
