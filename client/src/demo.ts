// Browser-only runtime. No adapters, secrets or server process are bundled.
import type { SqlJsStatic } from "sql.js";
import { drizzle } from "drizzle-orm/sql-js";
import { Actions } from "../../server/src/actions";
import type { ActionsModule, Ctx, Db } from "../../server/src/define";
import * as tables from "../../server/src/schema";
import { bytesToBase64 } from "./api";

declare const initSqlJs: (config: { locateFile(path:string):string }) => Promise<SqlJsStatic>;
const scenes = [
  ["出港", "夕阳落向海面，折纸船顺着暖色波纹漂出港口。"],
  ["夜航", "月牙升起，灯塔扫过深蓝的海面，纸船穿过光束。"],
  ["晨光", "天色转青，海鸥飞越船头，纸船驶向初升的太阳。"],
] as const;
const movie = (n:number) => "shot"+n+".mp4";
const still = (n:number) => "frame"+n+".jpg";
const clock = (ms:number) => new Promise(resolve=>setTimeout(resolve,ms));
const seedText = scenes.map(([title,line])=>title+" · "+line).join("\n");
const sampleKeys=new Set(["score.m4a",...[1,2,3].flatMap(i=>[movie(i),still(i)])]);
async function boot(){
  const [SQL,res] = await Promise.all([initSqlJs({locateFile:p=>"./"+p}),fetch("./schema.sql")]);
  if(!res.ok)throw Error("演示数据库加载失败，请刷新。");
  const sqlite = new SQL.Database();
  sqlite.exec(await res.text());
  const raw = drizzle(sqlite,{schema:tables});
  const db = Object.assign(raw,{batch:async (stmts:unknown[])=>{
    const results=[];for(const stmt of stmts)results.push(await stmt);return results;
  }}) as unknown as Db;
  const [project] = await db.insert(tables.projects).values({title:"灯塔与纸船 · 15s"}).returning();
  const projectId=project!.id;
  const add=async (type:"image"|"video"|"text"|"audio",title:string,x:number,y:number,prompt:string,blobKey:string|null,contentType:string|null,shotOrder:number|null=null)=>{
    const settings=JSON.stringify({aspect:"16:9",duration:"5",transition:"cut"});
    const [n]=await db.insert(tables.nodes).values({projectId,type,title,x,y,w:320,prompt,content:type==="text"?prompt:"",status:"done",blobKey,contentType,shotOrder,settings}).returning();
    if(!n)throw Error("示例节点初始化失败");
    if(blobKey){
      if(type==="video"&&shotOrder===1)await db.insert(tables.takes).values({nodeId:n.id,projectId,blobKey:movie(1),contentType,label:"备选 · 夕照",prompt,settings});
      await db.insert(tables.takes).values({nodeId:n.id,projectId,blobKey,contentType,label:title,prompt,settings,starred:1});
    }
    return n.id;
  };
  const text=await add("text","脚本 · 灯塔与纸船",0,60,seedText,null,null);
  const music=await add("audio","配乐 · 潮汐",0,540,"原创合成器与海浪声", "score.m4a","audio/mp4");
  for(const [i,[title,line]] of scenes.entries()){
    const x=425+i*410;
    const image=await add("image","0"+(i+1)+" · "+title+"首帧",x,0,line,still(i+1),"image/jpeg");
    const video=await add("video","镜头 0"+(i+1)+" · "+title,x,520,line,movie(i+1),"video/mp4",i);
    await db.insert(tables.edges).values([{projectId,fromId:text,toId:image,role:"prompt"},{projectId,fromId:image,toId:video,role:"first_frame"}]);
    if(!i)await db.insert(tables.edges).values({projectId,fromId:music,toId:video,role:"soundtrack"});
  }
  const files=new Map<string,string>();
  let frame=0;
  const ctx:Ctx={
    slug:"demo",db:()=>db,invalidateQueries(){},
    blobs:{
      async getUrl(key){return sampleKeys.has(key)?"./film/"+key:files.get(key)||""},
      async put(key,bytes,o){
        if(!/^(image|video|audio)\//.test(o.contentType))throw Error("仅支持媒体文件");
        files.set(key,URL.createObjectURL(new Blob([new Uint8Array(bytes)],{type:o.contentType})));
      },
      async delete(key){const url=files.get(key);if(url)URL.revokeObjectURL(url);files.delete(key)}
    },
    inference:{async complete(prompt,opts){
      await clock(350);
      const count=Number(prompt.match(/拆成 (\d+)/)?.[1]||3);
      return opts.schema.parse({
        text:scenes[0][1],prompt:seedText,
        descriptions:(opts.images||[]).map(()=>"暖白色折纸船、灯塔、海面与远山"),
        shots:Array.from({length:count},(_,i)=>{
          const [title,visualPrompt]=scenes[i%3]!;
          return {title,visualPrompt,dialogue:"",camera:"横向跟拍"};
        })
      });
    }},
    tool:{async generate_media(){
      await clock(600);
      const key=still(1+frame++%3);
      const url="./film/"+key;
      return {blobKey:key,url,contentType:"image/jpeg",bytes:(await (await fetch(url)).blob()).size};
    }},
    jobs:{async enqueueMedia(req){
      const idx=Math.max(0,scenes.findIndex(([label])=>req.title.includes(label)));
      const offset=Number(req.variation.match(/第 (\d+)/)?.[1]||1)-1;
      const file=req.kind==="audio"?"score.m4a":movie((idx+offset)%3+1);
      const ids={nodeId:req.nodeId,jobId:req.jobId};
      setTimeout(async()=>{
        try{
          const r=await fetch("./film/"+file);
          if(!r.ok)throw Error("样片加载失败");
          const fileBase64=bytesToBase64(new Uint8Array(await r.arrayBuffer()));
          await Actions.saveGenerationResult.handler(ctx,{...ids,status:"done",fileBase64,mimeType:req.kind==="audio"?"audio/mp4":"video/mp4"});
        }catch{
          await Actions.saveGenerationResult.handler(ctx,{...ids,status:"error",error:"回放失败，请检查网络后重试。"}).catch(()=>{});
        }
      },1200);
      return {ok:true};
    }}
  };
  return ctx;
}
const ready=boot();
window.canvasDemo=async (name,args)=>{
  const ctx=await ready;
  const def=(Actions as ActionsModule)[name];
  if(!def||!Object.hasOwn(Actions,name)||name==="saveGenerationResult")throw Error("未知操作");
  return def.response.parse(await def.handler(ctx,def.request.parse(args||{})));
};
