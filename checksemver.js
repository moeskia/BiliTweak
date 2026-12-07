const fs=require("fs");
const src="C:\\Program Files\\bilibili\\resources\\app.asar";
const fd=fs.openSync(src,"r");const b=Buffer.alloc(16);fs.readSync(fd,b,0,16,0);
const hs=b.readUInt32LE(12);const hb=Buffer.alloc(hs);fs.readSync(fd,hb,0,hs,16);
const hdr=JSON.parse(hb.toString("utf8"));
function exists(p){let n=hdr;for(const s of p.split("/").filter(Boolean)){if(!n.files)return false;n=n.files[s];if(!n)return false}return true}
for(const p of ["/node_modules/semver/package.json","/node_modules/semver/index.js","/node_modules/electron-updater/package.json"]) console.log(p, exists(p));
if(exists("/node_modules/semver/package.json")){let n=hdr;for(const s of "node_modules/semver/package.json".split("/"))n=n.files[s];const base=8+b.readUInt32LE(4);const buf=Buffer.alloc(n.size);fs.readSync(fd,buf,0,n.size,base+Number(n.offset));console.log(buf.toString("utf8").slice(0,200))}
