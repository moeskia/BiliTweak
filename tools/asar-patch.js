#!/usr/bin/env node
/*
 * asar-patch.js — rebuild Electron app.asar with the BiliTweak main-process hook.
 *
 * usage:
 *   node tools/asar-patch.js --src "C:\Program Files\bilibili\resources\app.asar" \
 *                            --out "%LOCALAPPDATA%\BiliTweak\app.patch.asar"
 *
 * The rebuilt archive keeps every original entry byte-identical except:
 *   /main/index.js        -> prepends: require("./tweak-boot.js");
 *   /main/tweak-boot.js -> new: main-process hook, built by tools/build-hooks.js
 *   /main/tweak-inject.js -> new: page payload evaluated at document start, built by tools/build-hooks.js
 */
"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

function parseAsar(file) {
  const fd = fs.openSync(file, "r");
  const head = Buffer.alloc(16);
  fs.readSync(fd, head, 0, 16, 0);
  const jsonLen = head.readUInt32LE(12);
  const headerBuf = Buffer.alloc(jsonLen);
  fs.readSync(fd, headerBuf, 0, jsonLen, 16);
  const header = JSON.parse(headerBuf.toString("utf8"));
  const dataBase = 16 + ((jsonLen + 3) & ~3);
  const stat = fs.statSync(file);
  return { fd, header, dataBase, file, size: stat.size, mtime: stat.mtimeMs };
}

function readEntry(archive, node) {
  const buf = Buffer.alloc(node.size);
  fs.readSync(archive.fd, buf, 0, node.size, archive.dataBase + Number(node.offset));
  return buf;
}

function main() {
  const args = process.argv.slice(2);
  const get = (name) => {
    const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : null;
  };
  const src = get("--src");
  const out = get("--out");
  if (!src || !out) {
    console.error("usage: node tools/asar-patch.js --src <app.asar> --out <app.patch.asar>");
    process.exit(2);
  }

  const archive = parseAsar(src);
  const root = archive.header;

  const mainDir = root.files && root.files["main"];
  if (!mainDir || !mainDir.files || !mainDir.files["index.js"]) {
    throw new Error("unexpected asar layout: /main/index.js missing");
  }

  const { boot, inject } = require("./build-hooks").buildHooks();

  // Build a fresh tree: {files:{name: node}}, node = {files} or {size,offset|unpacked,executable}
  const dst = { files: {} };
  const chunks = [];
  let offset = 0;

  function put(parent, name, node) {
    const entry = {};
    if (node.executable) entry.executable = true;
    if (node.unpacked) {
      entry.size = node.size;
      entry.unpacked = true;
    } else {
      const data = node.data;
      entry.size = data.length;
      entry.offset = String(offset);
      chunks.push({ offset, data });
      offset += data.length;
    }
    parent.files[name] = entry;
  }

  function copyTree(srcNode, dstNode, nodePath) {
    for (const name of Object.keys(srcNode.files)) {
      const child = srcNode.files[name];
      const childPath = nodePath + "/" + name;
      if (child.files) {
        const dir = { files: {} };
        dstNode.files[name] = dir;
        copyTree(child, dir, childPath);
        continue;
      }
      if (child.unpacked) {
        put(dstNode, name, { unpacked: true, size: child.size, executable: child.executable });
        continue;
      }
      let data = readEntry(archive, child);
      if (childPath === "/main/index.js") {
        data = Buffer.concat([Buffer.from('require("./tweak-boot.js");\n', "utf8"), data]);
      } else if (childPath === "/index.js") {
        data = Buffer.concat([Buffer.from('require("./main/tweak-boot.js");\n', "utf8"), data]);
      }
      put(dstNode, name, { data, executable: child.executable });
    }
  }

  copyTree(root, dst, "");

  put(dst.files.main, "tweak-boot.js", { data: boot });
  put(dst.files.main, "tweak-inject.js", { data: inject });

  const json = Buffer.from(JSON.stringify(dst), "utf8");
  const paddedLen = (json.length + 3) & ~3;
  const head = Buffer.alloc(16 + paddedLen);
  head.writeUInt32LE(4, 0);
  head.writeUInt32LE(8 + paddedLen, 4);
  head.writeUInt32LE(4 + paddedLen, 8);
  head.writeUInt32LE(json.length, 12);
  json.copy(head, 16);

  const tmp = out + ".tmp";
  fs.mkdirSync(path.dirname(out), { recursive: true });
  let fd;
  try {
    fd = fs.openSync(tmp, "w");
    fs.writeSync(fd, head, 0, head.length, 0);
    for (const c of chunks) fs.writeSync(fd, c.data, 0, c.data.length, 16 + paddedLen + c.offset);
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = undefined;
    fs.renameSync(tmp, out);
  } catch (e) {
    if (fd !== undefined) { try { fs.closeSync(fd); } catch (e2) {} }
    try { fs.unlinkSync(tmp); } catch (e2) {}
    throw e;
  }

  const stamp = {
    source: path.resolve(src),
    sourceSize: archive.size,
    sourceMtimeMs: Math.round(archive.mtime),
    patchSize: fs.statSync(out).size,
    sha256: crypto.createHash("sha256").update(fs.readFileSync(out)).digest("hex"),
    builtAt: new Date().toISOString(),
    builder: "asar-patch.js",
  };
  fs.writeFileSync(out + ".stamp.json", JSON.stringify(stamp, null, 2));

  // stamp.bin consumed by version.dll: uint64 size, uint64 FILETIME (100ns since 1601)
  const big = fs.statSync(src, { bigint: true });
  const filetime = big.mtimeNs / 100n + 116444736000000000n;
  const stampBin = Buffer.alloc(16);
  stampBin.writeBigUInt64LE(big.size, 0);
  stampBin.writeBigUInt64LE(filetime, 8);
  fs.writeFileSync(path.join(path.dirname(out), "stamp.bin"), stampBin);

  console.log("patched asar :", out);
  console.log("source       :", src, archive.size, "bytes");
  console.log("patch        :", stamp.patchSize, "bytes", stamp.sha256.slice(0, 16));
  console.log("entries      :", chunks.length + 1, "data blobs");
}

main();