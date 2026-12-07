const fs=require("fs");
const f="D:\\projects\\c\\bili\\src\\main-hook\\adblock-boot.js";
let t=fs.readFileSync(f,"utf8");
const before=(t.match(/`n/g)||[]).length;
t=t.split("`n").join("\n");
fs.writeFileSync(f,t);
console.log("replaced",before);
