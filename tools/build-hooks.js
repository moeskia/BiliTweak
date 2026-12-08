"use strict";

// Each directory contains contiguous slices of one shared-scope IIFE.
// Concatenate in filename order; fragment order is significant.
const fs = require("fs");
const path = require("path");
const vm = require("vm");

function buildHooks() {
  const result = {};
  for (const name of ["boot", "inject"]) {
    const dir = path.join(__dirname, "..", "src", "main-hook", name);
    const files = fs.readdirSync(dir).filter((file) => file.endsWith(".js")).sort();
    result[name] = Buffer.concat(files.map((file) => fs.readFileSync(path.join(dir, file))));
  }
  new vm.Script(require("module").wrap(result.boot.toString("utf8")), { filename: "enhance-boot.js" });
  new vm.Script(result.inject.toString("utf8"), { filename: "enhance-inject.js" });
  return result;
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
