import { test,expect } from "bun:test";
import { planSegments } from "../client/src/compose";
import { inputFingerprint,Actions } from "../server/src/actions";
import { Database } from "bun:sqlite";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { readdirSync,readFileSync } from "node:fs";
import * as schema from "../server/src/schema";
import type { Ctx } from "../server/src/define";

const shots=["出港","夜航","晨光"].map(title=>({title,sourceSeconds:5}));
test("three original shots yield 15s at normal speed",()=>{
 const {plan,total}=planSegments(shots,15,0);
 expect(total).toBe(15);
 expect(plan.map(s=>s.playbackRate)).toEqual([1,1,1]);
});
test("only adjacent shots overlap",()=>{
 expect(planSegments(shots,null,0.5).total).toBe(14);
 expect(planSegments([],15,1).total).toBe(0);
});
test("render inputs invalidate the cache, UI metadata does not",()=>{
 const seed={type:"video" as const,prompt:"sea",settings:"{}"};
 const fp=(settings:string)=>inputFingerprint({...seed,settings},[]);
 expect(fp("{}")).toBe(fp('{"mark":"blue"}'));
 expect(fp("{}")).not.toBe(fp('{"seed":"2"}'));
});
test("fresh SQLite project supports graph edits and rejects a cycle",async()=>{
 const sqlite=new Database(":memory:");
 try{
  for(const file of readdirSync("drizzle").filter(f=>f.endsWith(".sql")).sort())
   sqlite.exec(readFileSync("drizzle/"+file,"utf8"));
  const db=drizzle(sqlite,{schema});
  const ctx={db:()=>db,invalidateQueries(){}} as unknown as Ctx;
  const {project}=await Actions.getProject.handler(ctx,{});
  const projectId=project.id;
  const add=async(x:number)=>(await Actions.addNode.handler(ctx,{type:"text",projectId,x,y:0})).node.id;
  const a=await add(0),b=await add(400);
  const edge=(fromId:number,toId:number)=>Actions.addEdge.handler(ctx,{projectId,fromId,toId,role:"prompt"});
  await edge(a,b);
  await expect(edge(b,a)).rejects.toThrow();
  expect((await Actions.getProject.handler(ctx,{projectId})).edges.length).toBe(1);
 }finally{sqlite.close()}
});
