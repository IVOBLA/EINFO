import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import express from "express";
import {createConfigMailRulesStore,validateMailRules} from "../services/configMailRulesStore.mjs";
import {evaluateConfiguredInbox} from "../utils/mailEvaluator.mjs";
import createAdminMailRoutes from "../routes/adminMail.js";

const rule={name:"Alarm",patterns:["alarm|einsatz"],fields:["subject"],weight:2};
const rules=[rule,{name:"Übung",patterns:["übung"],fields:["body"],weight:-1}];

test("Config stores revisioned mail rules and reads legacy array defaults",async()=>{
  let state={revision:null,settings:rules},writes=0,audit=0;
  const client={query:async(sql,params)=>{
    if(sql.includes("COALESCE"))return {rows:[state]};
    if(sql.includes("INSERT INTO public.module_settings")){
      writes++;state={revision:String(Number(state.revision??0)+1),settings:JSON.parse(params[1])};
      return {rows:[{revision:state.revision}]};
    }
    if(sql.includes("mailRules.update"))audit++;
    return {rows:[]};
  }};
  const io=fn=>fn(client),store=createConfigMailRulesStore({read:io,transaction:io});
  assert.deepEqual(await store.get(),{isDefault:true,minScore:1,rules,revision:0});
  assert.deepEqual(await store.save({minScore:2,rules},"42",0),{isDefault:false,minScore:2,rules,revision:1});
  await assert.rejects(store.save({minScore:3,rules},"42",0),{status:409});
  assert.equal(writes,1);
  assert.equal(audit,1);
});

test("mail rules reject invalid expressions, limits, fields and names",()=>{
  for(const [rules,minScore] of [
    [[{...rule,patterns:["["]}],1],[[{...rule,patterns:["x".repeat(201)]}],1],
    [[{...rule,fields:["headers"]}],1],[[rule,{...rule,name:" alarm "}],1],
    [[{...rule,weight:11}],1],[[{...rule,weight:1.5}],1],[[{...rule,patterns:[]}],1],
    [[{...rule,fields:[]}],1],[[rule],101],[Array(51).fill(rule),1],
  ])assert.throws(()=>validateMailRules({rules,minScore}),{status:400});
  assert.throws(()=>validateMailRules({minScore:1,rules:[{...rule,patterns:["["]}]}),/„Alarm“: Ungültiger regulärer Ausdruck „\[“/);
});

test("configured inbox honors the score, records rejected mails and only dispatches relevant messages",async(t)=>{
  const dataDir=await fs.mkdtemp(path.join(os.tmpdir(),"einfo-mail-rules-"));
  t.after(()=>fs.rm(dataDir,{recursive:true,force:true}));
  const tracked=new Set(),pending=new Set(),dispatched=[];
  const data=[
    ["plain","Dienstplan","Änderung","leitstelle@example.invalid"],
    ["too-low","Alarm","Übung","leitstelle@example.invalid"],
    ["alarm","Einsatz","Reale Meldung","leitstelle@example.invalid"],
    ["wrong-sender","Alarm","Einsatz","fremd@example.invalid"],
  ];
  const entries=data.map(([id,subject,body,from])=>({id,mail:{id,subject,body,from},file:null}));
  const inboxStore={
    get:async()=>({enabled:true,mode:"filesystem",limit:10,allowedFrom:["leitstelle@example.invalid"]}),
    tracker:async()=>({
      queued:async()=>entries.filter(e=>!tracked.has(e.id)),
      has:id=>tracked.has(id),identity:id=>id,mark:id=>pending.add(id),
      acknowledge:async id=>tracked.add(id),
      async save(){for(const id of pending)tracked.add(id);pending.clear();},
    }),
  };
  const consume=async result=>{
    for(const mail of result.mails.filter(m=>m.evaluation.relevant)){
      dispatched.push(mail.id);
      await result.acknowledge(mail._inboxId,"committed");
    }
    return result;
  };
  const options={dataDir,consume,inboxStore,loadRules:async()=>({rules,minScore:2})};
  const first=await evaluateConfiguredInbox(null,options);
  assert.deepEqual(first.mails.map(({id,evaluation})=>[id,evaluation.score,evaluation.relevant]),
    [["plain",0,false],["too-low",1,false],["alarm",2,true]]);
  assert.deepEqual(first.skippedMails.map(({id,reason})=>[id,reason]),
    [["plain","keine_regel"],["too-low","keine_regel"],["wrong-sender","absender_not_allowed"]]);
  assert.deepEqual(dispatched,["alarm"]);
  assert.deepEqual(tracked,new Set(entries.map(({id})=>id)));
  await t.test("repeat fetch and empty-list fallback",async()=>{
    await fs.mkdir(path.join(dataDir,"mail","inbox"),{recursive:true});
    assert.equal((await evaluateConfiguredInbox(null,options)).mails.length,0);
    tracked.delete("plain");
    const result=await evaluateConfiguredInbox(null,{...options,loadRules:async()=>({rules:[],minScore:99})});
    assert.equal(result.mails[0].evaluation.relevant,true);
    assert.equal(result.mails[0].evaluation.score,1);
    assert.deepEqual(dispatched,["alarm","plain"]);
  });
});

test("rules preview uses draft settings, is Admin only, and neither saves nor fetches mail",async(t)=>{
  const app=express();
  app.use(express.json(),(req,_res,next)=>{
    req.user={id:1,roles:[req.get("X-Test-Role")||"Admin"]};
    next();
  });
  const calls=[];
  app.use(createAdminMailRoutes({
    loadRules:async()=>{calls.push("load");return {rules:[],minScore:1};},
    saveRules:async()=>{assert.fail("preview must not save rules");},
    inboxStore:{
      get:async()=>({allowedFrom:["ci@example.invalid"]}),
      tracker:async()=>{assert.fail("preview must not fetch mail");},
    },
  }));
  const server=await new Promise(resolve=>{const listening=app.listen(0,"127.0.0.1",()=>resolve(listening));});
  t.after(()=>server.close());
  const post=(data,role)=>fetch(`http://127.0.0.1:${server.address().port}/rules/test`,{
    method:"POST",headers:{"Content-Type":"application/json","X-Test-Role":role},body:JSON.stringify(data),
  });
  const draft={from:"ci@example.invalid",subject:"ALARM",body:"",rules,minScore:2};
  assert.equal((await post(draft,"S2")).status,403);
  const relevant=await (await post(draft,"Admin")).json();
  assert.equal(relevant.relevant,true);
  assert.equal(relevant.score,2);
  assert.deepEqual(relevant.matches.map(m=>m.rule),["Alarm"]);
  assert.equal((await (await post({...draft,from:"other@example.invalid"},"Admin")).json()).relevant,false);
  assert.deepEqual(calls,[]);
});
