import test from "node:test";
import assert from "node:assert/strict";
import {createServer} from "node:http";
import {createHash} from "node:crypto";
import {confirmIdleModels,inspectRecovery,recoverBenchmark} from "../recovery.mjs";
import {verifyReleasedDatabases} from "../installerGate.mjs";

test("recovery requires two exact identifiers, no unknown operations or raw plan output",async()=>{
  await assert.rejects(recoverBenchmark({runId:"x",leaseId:"y"}),/Kennung|kennung/);
  const marker={id:"operation",lease:"lease",purpose:"other",status:"running",servers:[]};
  const core={query:async()=>({rows:[marker]})};
  await assert.rejects(inspectRecovery({core}),/Unbekannter/);
  marker.purpose="ki-benchmark";
  marker.servers=["private data",null,"a".repeat(64)];
  marker.secret="no output";
  const result=await inspectRecovery({core});
  assert.deepEqual(result.serverFingerprints,["a".repeat(64)]);
  assert.equal(Object.hasOwn(result,"secret"),false);
});

test("all planned servers must be approved before any recovery request and must be empty",async()=>{
  let requests=0,mode="loaded";
  const http=createServer((req,res)=>{
    requests++;
    assert.equal(req.method,"GET");
    assert.equal(req.url,"/api/ps");
    if(mode==="redirect"){res.writeHead(302,{Location:"/untrusted"});res.end();return;}
    res.end(JSON.stringify(mode==="missing"?{}:{models:mode==="loaded"?[{name:"ci",digest:"ci"}]:[]}));
  });
  await new Promise(resolve=>http.listen(0,"127.0.0.1",resolve));
  try{
    const url="http://127.0.0.1:"+http.address().port;
    const hash=createHash("sha256").update(url).digest("hex");
    for(const keys of [[],[hash,null],[hash,"a".repeat(64)],[hash,"invalid"]])
      await assert.rejects(confirmIdleModels(keys,[url]));
    assert.equal(requests,0);
    for(const state of ["loaded","missing","redirect"]){
      mode=state;await assert.rejects(confirmIdleModels([hash],[url]));
    }
    mode="idle";
    await confirmIdleModels([hash,hash],[url]);
    assert.equal(requests,4);
  }finally{http.closeAllConnections();await new Promise(resolve=>http.close(resolve));}
});

test("installer checks all three databases, including an orphaned Geo lease",async()=>{
  const ready={query:async()=>({rows:[{idle:true}]})};
  for(const rows of [[],[{idle:false}],[{idle:"true"}],[{idle:true},{idle:true}]]){
    await assert.rejects(verifyReleasedDatabases({core:ready,config:ready,geo:{query:async()=>({rows})}}),/Datenbanksperre/);
  }
  await verifyReleasedDatabases({core:ready,config:ready,geo:ready});
});
