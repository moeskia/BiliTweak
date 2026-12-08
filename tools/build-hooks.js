"use strict";

// boot is bundled as CommonJS modules; inject is still ordered shared-scope fragments.
const fs = require("fs");
const path = require("path");
const vm = require("vm");

function bundle(dir, fallback) {
  fallback = fallback || function (id) {
    throw new Error("bundle: external module unavailable in page bundle: " + id);
  };
  const definitions = [];
  const names = new Set();
  const shared = path.join(dir, "..", "shared");
  for (const root of [dir, shared]) {
    if (!fs.existsSync(root)) continue;
    for (const file of fs.readdirSync(root).filter((file) => file.endsWith(".js")).sort()) {
      const name = file.slice(0, -3);
      if (names.has(name)) throw new Error("bundle: duplicate module " + name);
      names.add(name);
      const source = fs.readFileSync(path.join(root, file), "utf8");
      definitions.push("    // ---- module: " + name + "\r\n" +
        "    " + JSON.stringify(name) + ": function (module, exports, require) {\r\n" +
        source + "\r\n    },");
    }
  }
  return Buffer.from("\"use strict\";\r\n" +
    "(function () {\r\n" +
    "  const __defs = {\r\n" +
    definitions.join("\r\n") + "\r\n" +
    "  };\r\n" +
    "  const __cache = {};\r\n" +
    "  function __require(id) {\r\n" +
    "    const m = /^\\.\\.?\\/(?:shared\\/)?([\\w-]+?)(?:\\.js)?$/.exec(id);\r\n" +
    "    if (!m) return (" + fallback + ")(id);\r\n" +
    "    const name = m[1];\r\n" +
    "    if (__cache[name]) return __cache[name].exports;\r\n" +
    "    if (!__defs[name]) throw new Error(\"bundle: unknown module \" + id);\r\n" +
    "    const module = (__cache[name] = { exports: {} });\r\n" +
    "    __defs[name].call(module.exports, module, module.exports, __require);\r\n" +
    "    return module.exports;\r\n" +
    "  }\r\n" +
    "  __require(\"./index\");\r\n" +
    "})();\r\n", "utf8");
}

function buildHooks() {
  const dir = path.join(__dirname, "..", "src", "main-hook");
  const boot = bundle(path.join(dir, "boot"), "require");
  // Next task: replace the following concat with bundle(injectDir).
  const injectDir = path.join(dir, "inject");
  const files = fs.readdirSync(injectDir).filter((file) => file.endsWith(".js")).sort();
  const inject = Buffer.concat(files.map((file) => fs.readFileSync(path.join(injectDir, file))));
  new vm.Script(require("module").wrap(boot.toString("utf8")), { filename: "enhance-boot.js" });
  new vm.Script(inject.toString("utf8"), { filename: "enhance-inject.js" });
  return { boot, inject };
}

module.exports = { buildHooks };

if (require.main === module) {
  const hooks = buildHooks();
  const dist = path.join(__dirname, "..", "dist");
  fs.mkdirSync(dist, { recursive: true });
  for (const [name, data] of Object.entries(hooks)) {
    const file = path.join(dist, `enhance-${name}.js`);
    fs.writeFileSync(file, data);
    console.log(`${file}: ${data.length} bytes`);
  }
}
