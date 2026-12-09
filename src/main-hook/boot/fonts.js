"use strict";

// ---------------------------------------------------------------- fonts

const cp = require("child_process");
const { log } = require("./log");

let fontsCache = null;

// PowerShell + GDI+ returns real font family names (localized, including
// families whose names contain spaces); reg.exe is only a fallback.
const PS_ARGS = ["-NoProfile", "-NonInteractive", "-Command",
  "Add-Type -AssemblyName System.Drawing;" +
  "[Console]::OutputEncoding=[Text.Encoding]::UTF8;" +
  "(New-Object System.Drawing.Text.InstalledFontCollection).Families | ForEach-Object { $_.Name } | ConvertTo-Json -Compress"];
const PS_OPTS = { encoding: "utf8", windowsHide: true, timeout: 20000 };

function addName(families, raw) {
  if (!raw || typeof raw !== "string") return;
  const name = raw.replace(/\s*\((TrueType|OpenType|All res)\)\s*$/i, "").trim();
  for (const part of name.split("&")) {
    const family = part.trim();
    if (family && family.charAt(0) !== "@") families.add(family);
  }
}

function parsePowerShell(out) {
  const families = new Set();
  const parsed = JSON.parse(String(out));
  for (const name of Array.isArray(parsed) ? parsed : [parsed]) addName(families, name);
  return families;
}

// Fill the cache off the main thread so startup never waits on PowerShell;
// systemFonts() still enumerates synchronously if asked before this finishes.
function warmFonts() {
  cp.execFile("powershell.exe", PS_ARGS, PS_OPTS, function (err, out) {
    if (fontsCache || err) return;
    try {
      const families = parsePowerShell(out);
      if (families.size > 0) setCache(families, "(powershell, async)");
    } catch (e) {}
  });
}

function systemFonts() {
  if (fontsCache) return fontsCache;
  let families = new Set();
  try {
    families = parsePowerShell(cp.execFileSync("powershell.exe", PS_ARGS, PS_OPTS));
  } catch (e) {
    log("powershell font enumeration failed:", e && e.message);
  }
  const usedPowerShell = families.size > 0;

  if (!usedPowerShell) {
    const roots = [
      "HKLM\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Fonts",
      "HKCU\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Fonts",
    ];
    for (const root of roots) {
      try {
        const out = cp.execFileSync("reg.exe", ["query", root], {
          encoding: "utf8",
          windowsHide: true,
          timeout: 8000,
        });
        for (const line of String(out).split(/\r?\n/)) {
          const m = line.match(/^\s{4}(.+?)\s{2,}REG_\w+\s{2,}(.+)$/);
          if (m) addName(families, m[1]);
        }
      } catch (e) {
        log("reg font enumeration failed:", root, e && e.message);
      }
    }
  }
  return setCache(families, usedPowerShell ? "(powershell)" : "(reg)");
}

function setCache(families, source) {
  fontsCache = Array.from(families)
    .sort(function (a, b) { return a.localeCompare(b, "zh-CN"); })
    .map(function (family) {
      const id = "sysfont_" + Buffer.from(family, "utf8").toString("hex");
      return {
        id: id,
        name: family,
        isDefaultFont: false,
        isReady: true,
        dataFont: id,
        path: "",
        cssFile: "",
        zipPath: "",
        url: "",
        hrefs: [],
      };
    });
  log("system fonts discovered:", fontsCache.length, source);
  return fontsCache;
}

function augmentFonts(list) {
  if (!Array.isArray(list)) return list;
  return list.concat(systemFonts());
}

function isSysFont(font) {
  return !!(font && typeof font.id === "string" && font.id.indexOf("sysfont_") === 0);
}

module.exports = { warmFonts, augmentFonts, isSysFont };
