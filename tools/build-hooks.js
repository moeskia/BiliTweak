"use strict";

// Both hooks are bundled CommonJS modules.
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
      const source = fs.readFileSync(path.join(root, file), "utf8").replace(/\r\n?/g, "\n");
      definitions.push("    // ---- module: " + name + "\n" +
        "    " + JSON.stringify(name) + ": function (module, exports, require) {\n" +
        source + "\n    },");
    }
  }
  return Buffer.from("\"use strict\";\n" +
    "(function () {\n" +
    "  const __defs = {\n" +
    definitions.join("\n") + "\n" +
    "  };\n" +
    "  const __cache = {};\n" +
    "  function __require(id) {\n" +
    "    const m = /^\\.\\.?\\/(?:shared\\/)?([\\w-]+?)(?:\\.js)?$/.exec(id);\n" +
    "    if (!m) return (" + fallback + ")(id);\n" +
    "    const name = m[1];\n" +
    "    if (__cache[name]) return __cache[name].exports;\n" +
    "    if (!__defs[name]) throw new Error(\"bundle: unknown module \" + id);\n" +
    "    const module = (__cache[name] = { exports: {} });\n" +
    "    __defs[name].call(module.exports, module, module.exports, __require);\n" +
    "    return module.exports;\n" +
    "  }\n" +
    "  __require(\"./index\");\n" +
    "})();\n", "utf8");
}

function buildHooks() {
  const dir = path.join(__dirname, "..", "src", "main-hook");
  const boot = bundle(path.join(dir, "boot"), "require");
  const inject = bundle(path.join(dir, "inject"));
  new vm.Script(require("module").wrap(boot.toString("utf8")), { filename: "tweak-boot.js" });
  new vm.Script(inject.toString("utf8"), { filename: "tweak-inject.js" });
  return { boot, inject };
}

module.exports = { buildHooks };

if (require.main === module) {
  const hooks = buildHooks();
  const dist = path.join(__dirname, "..", "dist");
  fs.mkdirSync(dist, { recursive: true });
  for (const [name, data] of Object.entries(hooks)) {
    const file = path.join(dist, `tweak-${name}.js`);
    fs.writeFileSync(file, data);
    console.log(`${file}: ${data.length} bytes`);
  }
}
