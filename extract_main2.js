const fs=require("fs"),path=require("path");
const src="C:\\Program Files\\bilibili\\resources\\app.asar";
const fd=fs.openSync(src,"r");const b=Buffer.alloc(16);fs.readSync(fd,b,0,16,0);
const hs=b.readUInt32LE(12);const hb=Buffer.alloc(hs);fs.readSync(fd,hb,0,hs,16);
const hdr=JSON.parse(hb.toString("utf8"));const base=8+b.readUInt32LE(4);
const want=[/node_modules\/electron-updater\/out\/(AppUpdater|ElectronAppAdapter|main)\.js$/,/^\/main\/index\.js$/];
function get(p){let n=hdr;for(const s of p.split("/").filter(Boolean))n=n.files[s];if(!n||n.files)return null;const buf=Buffer.alloc(n.size);fs.readSync(fd,buf,0,n.size,base+Number(n.offset));return buf;}
(function walk(node,pre){for(const k in node.files){const n=node.files[k];const p=pre+"/"+k;if(n.files){walk(n,p);continue}if(want.some(r=>r.test(p))){const out=path.join("D:\\projects\\c\\bili\\extract2",p);fs.mkdirSync(path.dirname(out),{recursive:true});fs.writeFileSync(out,get(p));console.log("ok",p,n.size)}}})(hdr,"");
