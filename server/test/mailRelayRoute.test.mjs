import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import createMailRouter from "../routes/mail.js";

// Minimal role guard with the same contract as User_requireAdmin.
const requireAdmin=(req,res,next)=>req.user?.roles?.includes("Admin")?next():res.status(403).json({ok:false,error:"FORBIDDEN"});

async function serve(t,{user,send,logger=console}){
  const app=express();
  app.use(express.json());
  app.use((req,_res,next)=>{req.user=user;next();});
  app.use("/api/mail",createMailRouter({requireAdmin,configured:async()=>true,send,logger,
    readConfig:async()=>({host:"smtp.invalid",port:25,from:"stab@example.invalid"})}));
  const server=app.listen(0);
  t.after(()=>server.close());
  await new Promise(resolve=>server.once("listening",resolve));
  return `http://127.0.0.1:${server.address().port}/api/mail`;
}
const body={to:"a@example.invalid",subject:"Test",text:"Inhalt",from:"chef@fremd.invalid",headers:{"X-Injected":"1"},replyTo:"r@example.invalid"};
const post=(url,payload)=>fetch(url+"/send",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(payload)});

test("non-admin staff roles cannot use the system mail relay",async t=>{
  const sent=[];
  const url=await serve(t,{user:{id:5,roles:["S2"]},send:async m=>{sent.push(m);return {};}});
  const res=await post(url,body);
  assert.equal(res.status,403);
  assert.equal(sent.length,0);
});

test("admin relay ignores caller-defined sender and headers",async t=>{
  const sent=[];
  const url=await serve(t,{user:{id:1,roles:["Admin"]},send:async m=>{sent.push(m);return {messageId:"m1",accepted:["a@example.invalid"],rejected:[],response:"250 secret relay banner"};}});
  const res=await post(url,body);
  assert.equal(res.status,200);
  const json=await res.json();
  assert.equal(json.response,undefined);
  assert.equal(sent.length,1);
  assert.equal(sent[0].from,undefined);
  assert.equal(sent[0].headers,undefined);
  assert.equal(sent[0].replyTo,"r@example.invalid");
});

test("SMTP failures return no technical detail and log no recipients",async t=>{
  const logged=[];
  const logger={error:(...args)=>logged.push(args.join(" "))};
  const url=await serve(t,{user:{id:1,roles:["Admin"]},logger,send:async()=>{throw Object.assign(Error("550 user a@example.invalid unknown at smtp.internal"),{code:"EENVELOPE"});}});
  const res=await post(url,body);
  assert.equal(res.status,500);
  assert.deepEqual(await res.json(),{ok:false,error:"mail_send_failed"});
  assert.ok(logged.every(line=>!line.includes("a@example.invalid")&&!line.includes("smtp.internal")));
});

test("status stays readable for authenticated users",async t=>{
  const url=await serve(t,{user:{id:5,roles:["S2"]},send:async()=>({})});
  const res=await fetch(url+"/status");
  assert.equal(res.status,200);
  assert.equal((await res.json()).configured,true);
});
