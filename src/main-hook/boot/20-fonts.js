  // ---------------------------------------------------------------- fonts

  let fontsCache = null;

  function systemFonts() {
    if (fontsCache) return fontsCache;
    const families = new Set();

    function addName(raw) {
      if (!raw || typeof raw !== "string") return;
      const name = raw.replace(/\s*\((TrueType|OpenType|All res)\)\s*$/i, "").trim();
      for (const part of name.split("&")) {
        const family = part.trim();
        if (family && family.charAt(0) !== "@") families.add(family);
      }
    }

    // PowerShell + GDI+ returns real font family names (localized, including
    // families whose names contain spaces); reg.exe is only a fallback.
    let usedPowerShell = false;
    try {
      const script =
        "Add-Type -AssemblyName System.Drawing;" +
        "[Console]::OutputEncoding=[Text.Encoding]::UTF8;" +
        "(New-Object System.Drawing.Text.InstalledFontCollection).Families | ForEach-Object { $_.Name } | ConvertTo-Json -Compress";
      const out = cp.execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
        encoding: "utf8",
        windowsHide: true,
        timeout: 20000,
      });
      const parsed = JSON.parse(String(out));
      const names = Array.isArray(parsed) ? parsed : [parsed];
      for (const name of names) addName(name);
      usedPowerShell = families.size > 0;
    } catch (e) {
      log("powershell font enumeration failed:", e && e.message);
    }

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
            if (m) addName(m[1]);
          }
        } catch (e) {
          log("reg font enumeration failed:", root, e && e.message);
        }
      }
    }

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
    log("system fonts discovered:", fontsCache.length, usedPowerShell ? "(powershell)" : "(reg)");
    return fontsCache;
  }

  function augmentFonts(list) {
    if (!Array.isArray(list)) return list;
    return list.concat(systemFonts());
  }

  function isSysFont(font) {
    return !!(font && typeof font.id === "string" && font.id.indexOf("sysfont_") === 0);
  }

