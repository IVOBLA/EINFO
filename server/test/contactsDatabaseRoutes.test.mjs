import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import createContactsRouter from "../routes/contacts.js";
import { databaseRegistry } from "../db/runtime.mjs";

test("Contact routes report an unavailable Config DB with a stable 503 (no empty list, no credentials)",async t=>{
  const dataDir=await fs.mkdtemp(path.join(os.tmpdir(),"einfo-contact-route-"));
  t.after(()=>fs.rm(dataDir,{recursive:true,force:true}));
  await databaseRegistry.pauseAndDrain();
  t.after(()=>databaseRegistry.resume());
  const app=express();
  app.use(express.json());
  app.use((req,res,next)=>{req.user={username:"testadmin",roles:["ADMIN"]};next();});
  app.use("/contacts",createContactsRouter({dataDir}));
  const server=await new Promise(resolve=>{const s=app.listen(0,"127.0.0.1",()=>resolve(s));});
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const base="http://127.0.0.1:"+server.address().port+"/contacts";
  for(const [method,url,body] of [["GET","?limit=50&offset=0"],["GET","/meta/options"],["GET","/export"],["GET","/1"],["POST","",{display_name:"CI"}],["POST","/1",{display_name:"CI"}],["POST","/1/active",{}],["DELETE","/1"]]){
    const r=await fetch(base+url,{method,headers:{"Content-Type":"application/json"},body:body===undefined?undefined:JSON.stringify(body)});
    assert.equal(r.status,503,method+" "+url);
    assert.deepEqual(await r.json(),{error:"contacts_database_unavailable"});
  }
  const r=await fetch(base+"?limit=-1");
  assert.equal(r.status,400);
});
