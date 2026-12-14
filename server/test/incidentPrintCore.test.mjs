import {test} from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {mkdtemp,readdir,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import path from "node:path";
import express from "express";
import {openRequestDataCache,cachedRequestData} from "../utils/requestDataCache.mjs";
import {createIncidentPrintRouter} from "../routes/incidentPrintRoutes.js";

test("Core incident PDF and mail validate scope and displayed revision before rendering and delivery",async()=>{
  const dir=await mkdtemp(path.join(tmpdir(),"core-incident-print-"));
  const scope={id:"normal",generation:null},id=randomUUID();
  let revision=3,renders=0,deliveries=0,changeDuringRender=false;
  const domain={atomic:async({scope:actual,board},work)=>{
    assert.equal(board,true);
    if(JSON.stringify(actual)!==JSON.stringify(scope))throw Object.assign(Error("stale scope"),{status:409});
    return work({incidents:{get:async({id:actualId})=>{
      assert.equal(actualId,id);return {revision,human_id:"E-1"};
    }}});
  }};
  let s6Level="view";
  const app=express();
  // Isolated HTTP tests use the same request-local role policy as the real routes.
  app.use((req,res,next)=>openRequestDataCache(close=>{
    res.once("finish",close);res.once("close",close);
    cachedRequestData("config.roles",async()=>[{id:"S6",apps:{einsatzboard:s6Level,kachelkontakt:"edit"}}]).then(()=>next(),next);
  }));
  app.use(createIncidentPrintRouter({domain,pdfDir:dir,requireAuth:(req,_res,next)=>{req.user={role:req.get("x-test-role")||"S3"};next();},
    mailConfigured:async()=>true,render:async()=>{renders++;if(changeDuringRender)revision++;return Buffer.from("PDF");},
    deliver:async mail=>{deliveries++;assert.equal(mail.attachments[0].filename,"E-1.pdf");return {messageId:"test"};}}));
  const server=app.listen(0,"127.0.0.1");await new Promise(resolve=>server.once("listening",resolve));
  const request=(action,opts={})=>fetch(`http://127.0.0.1:${server.address().port}/${id}/${action}`,{
    method:"POST",headers:{"Content-Type":"application/json","x-test-role":opts.role||"S3",...(opts.scope===null?{}:{"X-EINFO-Operational-Scope":JSON.stringify(opts.scope||scope)})},
    body:JSON.stringify({html:"<p>Report</p>",to:"test@example.invalid",revision:opts.revision??3})});
  try{
    assert.equal((await request("print",{role:"S6"})).status,403);
    assert.equal((await request("mail",{role:"S6"})).status,403);
    assert.equal((await request("print",{scope:null})).status,428);
    assert.equal((await request("mail",{scope:{id:"old",generation:null}})).status,409);
    assert.equal((await request("mail",{revision:2})).status,409);
    assert.equal(renders,0);
    changeDuringRender=true;
    assert.equal((await request("print")).status,409);
    assert.deepEqual(await readdir(dir),[]);
    assert.equal((await request("mail",{revision:4})).status,409);
    assert.equal(deliveries,0);
    changeDuringRender=false;
    assert.equal((await request("print",{revision:5})).status,200);
    assert.equal((await readdir(dir)).length,1);
    assert.equal((await request("mail",{revision:5})).status,200);
    assert.equal(deliveries,1);
    s6Level="edit";
    assert.equal((await request("print",{role:"S6",revision:5})).status,200);
    assert.equal((await request("mail",{role:"S6",revision:5})).status,200);
    assert.equal(deliveries,2);
  }finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await rm(dir,{recursive:true,force:true});}
});
