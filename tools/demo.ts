import {cp,mkdir,readFile,readdir,writeFile} from "node:fs/promises";
const dir="client/demo-dist";
await mkdir(dir,{recursive:true});
await cp("client/dist",dir,{recursive:true});
await cp("docs/film",dir+"/film",{recursive:true});
for(const file of ["sql-wasm.js","sql-wasm.wasm"]) await cp("node_modules/sql.js/dist/"+file,dir+"/"+file);
await cp("node_modules/sql.js/LICENSE",dir+"/sql-license.txt");
const sql=await Promise.all((await readdir("drizzle")).filter(x=>x.endsWith(".sql")).sort().map(x=>readFile("drizzle/"+x,"utf8")));
await writeFile(dir+"/schema.sql",sql.join("\n"));
const bundle=await Bun.build({entrypoints:["client/src/demo.ts"],target:"browser",minify:true,format:"iife",outdir:dir});
if(!bundle.success)throw new Error(bundle.logs.join("\n"));
const html=await readFile(dir+"/index.html","utf8");
await writeFile(dir+"/index.html",html.replace("<head>",`<head>
<meta property="og:title" content="CanvasReel Studio · 灯塔与纸船">
<meta property="og:description" content="在画布上重剪一部 15 秒原创动画。无需登录或密钥。">
<meta property="og:image" content="https://fuzzylogic112.github.io/canvasreel-studio/film/cover.jpg">
<script src="./sql-wasm.js"></script><script src="./demo.js"></script>`));
