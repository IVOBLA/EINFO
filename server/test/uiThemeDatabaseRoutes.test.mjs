import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import {createUiThemeRouter} from "../routes/ui_theme.js";
import {databaseRegistry} from "../db/runtime.mjs";

test("UI Theme: admin-only write and stable DB failure without file fallback",async t=>{
  await databaseRegistry.pauseAndDrain();
  t.after(()=>databaseRegistry.resume());
  const app=express();
  app.use(express.json());
  app.use((req,_res,next)=>{
    req.user={id:1,username:"test",roles:[req.get("x-role")||"S3"]};
    next();
  });
  app.use("/theme",createUiThemeRouter());
  const server=await new Promise(resolve=>{const s=app.listen(0,"127.0.0.1",()=>resolve(s));});
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const url="http://127.0.0.1:"+server.address().port+"/theme";
  const read=await fetch(url);
  assert.equal(read.status,503);
  assert.deepEqual(await read.json(),{error:"UI-Themedatenbank nicht verfügbar"});
  const write=role=>fetch(url,{method:"PUT",headers:{"Content-Type":"application/json","x-role":role},body:JSON.stringify({colors:{col_new:"#123456"}})});
  assert.equal((await write("S3")).status,403);
  const response=await write("Admin");
  assert.equal(response.status,503);
  assert.deepEqual(await response.json(),{error:"UI-Themedatenbank nicht verfügbar"});
});
