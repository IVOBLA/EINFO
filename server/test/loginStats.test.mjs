import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import {loginStats} from "../utils/loginStats.mjs";
import {createLoginStatsRoutes} from "../routes/loginStatsRoutes.mjs";

const row=(username,displayName,roles,count)=>({username,displayName,roles,count});

test("Beschriftung mit Stabsstelle, nie mit dem Anmeldenamen",()=>{
  assert.deepEqual(loginStats([
    row("s4login","Maria Muster",["S4"],3),
    row("s3login","S3 Einsatz",["S3"],7),
    row("s1login","S1LOGIN",["S1"],2),        // Anzeigename = Anmeldename
    row("s1zwei","s1zwei",["S1"],1),          // gleiche Beschriftung wird zusammengezählt
    row("s10","Reserve S10",["S1"],1),        // „S1“ steckt nur in „S10“
    row("nie","LtStb",["LtStb"],0),
    row("leer","leer",[],1),
  ]),[
    {label:"S3 Einsatz",count:7},{label:"S1",count:3},{label:"S4 – Maria Muster",count:3},
    {label:"Ohne Rolle",count:1},{label:"S1 – Reserve S10",count:1},
  ]);
  assert.deepEqual(loginStats([row("x","Anzeige",[],2)]),[{label:"Anzeige",count:2}]);
});

test("Öffentliche Route liefert nur im Demomodus Zahlen, Rücksetzen nur für Admin",async()=>{
  let demo=false,admin=false,fehler=false,reset=null,abfragen=0;
  const app=express();
  app.use("/api",createLoginStatsRoutes({
    identity:{loginCounts:async()=>{abfragen++;if(fehler)throw Error("DB weg");return reset?[]:[row("geheim","geheim",["S2"],4)];},resetLoginCounts:async id=>{reset=id;}},
    readDemoMode:async()=>demo,
    requireAdmin:(req,res,next)=>{if(!admin)return res.status(403).json({error:"FORBIDDEN"});req.user={id:9};next();},
  }));
  const server=await new Promise(r=>{const s=app.listen(0,"127.0.0.1",()=>r(s));});
  const call=async(path,method="GET")=>{const r=await fetch(`http://127.0.0.1:${server.address().port}/api${path}`,{method});return [r.status,await r.json()];};
  try{
    assert.deepEqual(await call("/demo/logins"),[200,{demoMode:false,logins:[]}]);
    assert.equal(abfragen,0);
    demo=true;
    const antwort=await call("/demo/logins");
    assert.deepEqual(antwort,[200,{demoMode:true,logins:[{label:"S2",count:4}]}]);
    assert.equal(JSON.stringify(antwort).includes("geheim"),false);
    assert.equal((await call("/admin/login-stats"))[0],403);
    assert.equal((await call("/admin/login-stats","DELETE"))[0],403);
    assert.equal(reset,null);
    fehler=true;
    assert.deepEqual(await call("/demo/logins"),[503,{error:"Anmeldezahlen nicht verfügbar"}]);
    fehler=false;admin=true;
    assert.deepEqual(await call("/admin/login-stats","DELETE"),[200,{logins:[]}]);
    assert.equal(reset,9);
    assert.deepEqual(await call("/demo/logins"),[200,{demoMode:true,logins:[]}]);
  }finally{server.close();}
});
