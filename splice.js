const fs=require("fs");
const f="D:\\projects\\c\\bili\\src\\main-hook\\adblock-inject.js";
let t=fs.readFileSync(f,"utf8");
const start=t.indexOf("  function populateFonts(sec) {");
const end=t.indexOf("  /* ------------------------------------------------------------------ driver */");
if(start<0||end<0||end<=start) throw new Error("markers not found "+start+" "+end);
const block=fs.readFileSync("D:\\projects\\c\\bili\\newblock.txt","utf8");
t=t.slice(0,start)+block+"\n"+t.slice(end);
// tick: add removeNativeFontBlock
t=t.replace("    fixSidebar();\n    ensureSettings();\n    applyConfiguredFont();", "    fixSidebar();\n    ensureSettings();\n    removeNativeFontBlock();\n    applyConfiguredFont();");
fs.writeFileSync(f,t);
console.log("spliced, length",t.length);
