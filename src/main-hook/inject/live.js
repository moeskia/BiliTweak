"use strict";

// ---------------------------------------------------------------- live

const { cfg, state } = require("./config");

const STEALTH_LIVE = location.hostname === "live.bilibili.com";
const LIVE_FAKE = '{"code":0,"message":"0","ttl":1,"data":{}}';
function isLiveFakeUrl(u) {
  return STEALTH_LIVE && cfg.stealthLive && (u.indexOf("/xlive/web-room/v1/index/roomEntryAction") !== -1 ||
    (u.indexOf("//live-trace.bilibili.com/xlive/data-interface/v1/x25Kn/X") !== -1));
}
function isDanmuInfoUrl(u) {
  return STEALTH_LIVE && u.indexOf("/xlive/web-room/v1/index/getDanmuInfo") !== -1;
}
function anonymousDanmu(url) {
  const b = window.biliBridgePc || (window.parent !== window && window.parent.biliBridgePc);
  if (!b) return Promise.resolve(null);
  return b.callNative("store/getData", "bilienhance.anonDanmu:" + url).then((j) => {
    state.liveAnonymous = !!(j && j.code === 0 && j.data && typeof j.data.token === "string" && j.data.token);
    if (!state.liveAnonymous) return null;
    return new Response(JSON.stringify(j), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }).catch(() => null);
}

function sendLiveAuth(socket, data) {
  try {
    if (!state.liveAnonymous) return state.ws.call(socket, data);
    const bytes = new Uint8Array(data.buffer || data, data.byteOffset || 0, data.byteLength);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const headerLength = view.getUint16(4);
    if (view.getUint32(8) !== 7 || headerLength < 16 || headerLength > bytes.byteLength) return state.ws.call(socket, data);
    const body = JSON.parse(new TextDecoder().decode(bytes.subarray(headerLength)));
    body.uid = 0;
    const encoded = new TextEncoder().encode(JSON.stringify(body));
    const out = new Uint8Array(headerLength + encoded.byteLength);
    out.set(bytes.subarray(0, headerLength));
    out.set(encoded, headerLength);
    new DataView(out.buffer).setUint32(0, out.byteLength);
    return state.ws.call(socket, out);
  } catch (e) {}
  return state.ws.call(socket, data);
}

function install() {
  state.ws = WebSocket.prototype.send;
  WebSocket.prototype.send = function (data) {
    try {
      if (!STEALTH_LIVE || !cfg.stealthLive || !state.liveAnonymous || this.url.indexOf(".chat.bilibili.com") === -1 ||
          this.url.indexOf("/sub") === -1 || !(data instanceof ArrayBuffer || ArrayBuffer.isView(data))) {
        return state.ws.apply(this, arguments);
      }
      return sendLiveAuth(this, data);
    } catch (e) {}
    return state.ws.apply(this, arguments);
  };
}

module.exports = { LIVE_FAKE, isLiveFakeUrl, isDanmuInfoUrl, anonymousDanmu, install };
