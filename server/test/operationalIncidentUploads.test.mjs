import test from "node:test";
import assert from "node:assert/strict";
import {once} from "node:events";
import express from "express";
import {openRequestDataCache,cachedRequestData} from "../utils/requestDataCache.mjs";
process.env.INCIDENT_UPLOAD_INVITE_SECRET="test-secret-not-for-deployment";
const {createIncidentUploadsRoutes}=await import("../routes/incidentUploadsRoutes.js");
const id="fa0a3db9-9226-4900-8fb0-2e45ddc3de5e";
const scope={id:"normal",generation:null};
test("incident invite and mobile upload are bound to the original scope and UUID",async()=>{
  let current=scope;
  const rows=[],audits=[];
  const state=()=>({scenario_id:current.id,generation:current.generation});
  const card={id,humanId:"E-1",revision:3};
  const domain={
    snapshot:fn=>fn(state(),{incidents:{list:async({incidentId})=>incidentId===id?[card]:[]},payloads:{list:async()=>rows}}),
    atomic:async({scope:expected,board},fn)=>{
      assert.equal(board,true);
      if(expected.id!==current.id||expected.generation!==current.generation)throw Object.assign(Error("stale"),{status:409});
      return fn({incidents:{item:async({id:actual})=>{assert.equal(actual,id);return card;}},
        payloads:{auditInvite:async c=>audits.push(c),publish:async c=>{
          const chunks=[];for await(const chunk of c.source)chunks.push(chunk);
          assert.deepEqual(c.parent,{kind:"incident",id});assert.equal(c.parentLabel,"E-1");
          const row={id:c.requestId,original_name:c.originalName,byte_count:Buffer.concat(chunks).length,created_at:new Date()};
          rows.push(row);return row;
        }}});
    }
  };
  let s6Level="view";
  const app=express();
  // Isolated HTTP tests use the same request-local role policy as the real routes.
  app.use((req,res,next)=>openRequestDataCache(close=>{
    res.once("finish",close);res.once("close",close);
    cachedRequestData("config.roles",async()=>[{id:"S6",apps:{einsatzboard:s6Level,kachelkontakt:"edit"}}]).then(()=>next(),next);
  }));
  app.use(express.json());app.use(createIncidentUploadsRoutes({domain,requireAuth:(req,_res,next)=>{req.user={id:1,username:"test",role:req.get("x-test-role")||"S3"};next();}}));
  const server=app.listen(0,"127.0.0.1");await once(server,"listening");
  const url="http://127.0.0.1:"+server.address().port,base=url+"/api/incidents/"+id,
    headers={"X-EINFO-Operational-Scope":JSON.stringify(scope),"Content-Type":"application/json"};
  try{
    const post=(body,h=headers)=>fetch(base+"/upload-invite",{method:"POST",headers:h,body:JSON.stringify(body)});
    assert.equal((await post({revision:3},{...headers,"x-test-role":"S6"})).status,403);
    assert.equal(audits.length,0);
    assert.equal((await post({revision:2})).status,409);
    assert.equal((await post({revision:3},{"Content-Type":"application/json"})).status,428);
    s6Level="edit";
    const invite=await post({revision:3,ttlMinutes:10},{...headers,"x-test-role":"S6"});
    assert.equal(invite.status,200);
    const data=await invite.json();
    assert.equal(data.incidentId,"E-1");assert.equal(audits.length,1);
    const token=new URL(data.uploadUrl).searchParams.get("t");
    const upload=()=>{const body=new FormData();body.append("files",new Blob(["abc"]),"test.txt");
      return fetch(url+"/api/incident-upload?t="+encodeURIComponent(token),{method:"POST",body});};
    assert.equal((await upload()).status,200);
    assert.equal((await (await fetch(base+"/uploads",{headers})).json())[0].name,"test.txt");
    current={id:"replacement",generation:null};
    assert.equal((await upload()).status,409);
    assert.equal(rows.length,1);
    assert.equal((await fetch(base+"/uploads",{headers})).status,409);
  }finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
});
