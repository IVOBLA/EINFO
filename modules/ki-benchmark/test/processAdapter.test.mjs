import test from "node:test";
import assert from "node:assert/strict";
import {createServer} from "node:http";
import {fork} from "node:child_process";
import {fileURLToPath} from "node:url";
import {createHash} from "node:crypto";
import {executeBenchmark} from "../runner.mjs";
import {createBenchmarkProcessAdapter} from "../processAdapter.mjs";

const raw=JSON.stringify({operations:{board:{createIncidentSites:[],updateIncidentSites:[]},protokoll:{create:[]}}});
const name="local:test",digest="a".repeat(64),version="test-version";
async function fixture(t,{hang=false,unloadError=false,spawnWorker,applySimulationProbe,reply=raw}={}){
  const events=[],requests=[];
  let loaded=false,enteredResolve;
  const entered=new Promise(resolve=>{enteredResolve=resolve;});
  const server=createServer(async(req,res)=>{
    const chunks=[];
    for await(const chunk of req)chunks.push(chunk);
    const body=chunks.length?JSON.parse(Buffer.concat(chunks).toString()):null;
    const respond=data=>{res.setHeader("Content-Type","application/json");res.end(JSON.stringify(data));};
    requests.push({path:req.url,body});
    if(req.url==="/api/version")return respond({version});
    if(req.url==="/api/tags")return respond({models:[{name,digest,details:{quantization_level:"Q4"}}]});
    if(req.url==="/api/show")return respond({capabilities:["completion"]});
    if(req.url==="/api/ps")return respond({models:loaded?[{name,digest,size:200,size_vram:100,context_length:4096}]:[]});
    if(req.url==="/api/chat"&&body.keep_alive===0){events.push("unload");if(unloadError){res.statusCode=500;return respond({error:"unload failed"});}loaded=false;return respond({done:true});}
    if(req.url==="/api/chat"){
      events.push("generate");loaded=true;enteredResolve();
      if(hang)return;
      return respond({message:{content:reply},done:true,eval_duration:500000000,eval_count:10});
    }
    res.statusCode=404;res.end();
  });
  await new Promise((resolve,reject)=>{server.once("error",reject);server.listen(0,"127.0.0.1",resolve);});
  t.after(async()=>{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));});
  const baseUrl="http://127.0.0.1:"+server.address().port;
  const model={name,digest,serverId:"local",serverFingerprint:createHash("sha256").update(baseUrl).digest("hex"),ollamaVersion:version,timeoutMs:10000};
  const item={fixture:{id:"ops1",task:"operations",version:"v1",context:{phase:"operations"}},model};
  let assertions=0;
  const lease={assertExclusive:async()=>{assertions++;}};
  const adapter=createBenchmarkProcessAdapter({
    prepareCase:async args=>{
      assert.equal(args.lease,lease);
      return {messages:[{role:"system",content:"ESAS synthetic test"}],options:{temperature:.02},
        promptVersion:"p1",profileId:"baseline",applicationContext:{scope:{id:"authoritative"},context:{stepId:"step",nonSerializable:()=>{}}}};
    },
    resolveServerUrl:async id=>{assert.equal(id,"local");return baseUrl;},
    applySimulationProbe:applySimulationProbe??(async args=>{
      assert.equal(args.lease,lease);assert.equal(args.phase,"operations");assert.equal(args.raw,raw);
      assert.equal(args.scope.id,"authoritative");assert.equal(args.context.stepId,"step");
      assert.equal(typeof args.context.nonSerializable,"function");
      events.push("core-probe");
      return {applicationVerified:true,rollbackVerified:true};
    }),
    ...(spawnWorker?{spawnWorker}:{}),cancelTimeoutMs:3000,startupTimeoutMs:10000,shutdownTimeoutMs:5000
  });
  return {adapter,lease,item,requests,events,entered,assertions:()=>assertions,loaded:()=>loaded};
}

test("actual child process uses production model adapter; authoritative Core context stays in parent",async t=>{
  const f=await fixture(t);
  assert.deepEqual(f.requests,[]);
  const result=await f.adapter.execute(f.item,{lease:f.lease});
  assert.equal(result.evaluation.applicationVerified,true);
  assert.equal(result.evaluation.rollbackVerified,true);
  assert.equal(result.warmModel,false);
  assert.equal(result.residentVramBytes,100);
  if(process.platform==="linux"){
    assert.ok(result.hostRamBytesSamples>=2);
    assert.ok(result.hostRamBytesMax>=0);
  }
  assert.equal(result.promptVersion,"p1");
  assert.equal(result.modelDigest,digest);
  assert.ok(f.assertions()>10);
  const generate=f.requests.find(r=>r.path==="/api/chat").body;
  assert.equal(generate.messages[0].content,"ESAS synthetic test");
  assert.equal(generate.options.temperature,.02);
  assert.equal(generate.format.additionalProperties,false);
  await f.adapter.cleanup({lease:f.lease});
  assert.deepEqual(f.events,["generate","core-probe","unload"]);
  assert.equal(f.loaded(),false);
  assert.equal(f.requests.at(-1).path,"/api/ps");
  await f.adapter.cleanup({lease:f.lease});
  await assert.rejects(f.adapter.execute(f.item,{lease:f.lease}),/nicht bereit/);
});

test("in-flight abort is acknowledged and model unload verified before child exits",async t=>{
  const f=await fixture(t,{hang:true});
  const controller=new AbortController();
  const task=f.adapter.execute(f.item,{lease:f.lease,signal:controller.signal});
  const rejected=assert.rejects(task,/abgebrochen|abort/i);
  await f.entered;
  controller.abort(Error("abort test"));
  await rejected;
  await f.adapter.cleanup({lease:f.lease});
  assert.deepEqual(f.events,["generate","unload"]);
  assert.equal(f.loaded(),false);
});

test("unplanned child death during generation requires recovery; no false cleanup proof",async t=>{
  let child;
  const f=await fixture(t,{hang:true,spawnWorker:()=>{
    child=fork(fileURLToPath(new URL("../workerProcess.mjs",import.meta.url)),[],{env:{PATH:process.env.PATH},execArgv:[],stdio:["ignore","ignore","ignore","ipc"],serialization:"advanced"});
    return child;
  }});
  const task=f.adapter.execute(f.item,{lease:f.lease});
  const rejected=assert.rejects(task,{code:"BENCHMARK_MODEL_UNCONFIRMED"});
  await f.entered;
  child.kill("SIGKILL");
  await rejected;
  await assert.rejects(f.adapter.cleanup({lease:f.lease}),{code:"BENCHMARK_MODEL_UNCONFIRMED"});
  assert.equal(f.loaded(),true);
  assert.deepEqual(f.events,["generate"]);
});

test("failed startup has no model access and needs no model recovery",async t=>{
  const f=await fixture(t,{spawnWorker:()=>{throw Error("spawn failure");}});
  await assert.rejects(f.adapter.execute(f.item,{lease:f.lease}),error=>error.code!=="BENCHMARK_MODEL_UNCONFIRMED"&&/gestartet/.test(error.message));
  await f.adapter.cleanup({lease:f.lease});
  assert.deepEqual(f.requests,[]);
});

test("a real child that exits before handshake has not dispatched any model request",async t=>{
  const f=await fixture(t,{spawnWorker:()=>fork("/nonexistent-benchmark-worker.mjs",[],{env:{},execArgv:[],stdio:["ignore","ignore","ignore","ipc"]})});
  await assert.rejects(f.adapter.execute(f.item,{lease:f.lease}),error=>error.code!=="BENCHMARK_MODEL_UNCONFIRMED"&&/Benchmark-Worker/.test(error.message));
  await f.adapter.cleanup({lease:f.lease});
  assert.deepEqual(f.requests,[]);
});

test("unwired paths and invalid model timeout are rejected without spawning",async t=>{
  let spawned=0;
  const adapter=createBenchmarkProcessAdapter({prepareCase:async()=>{},resolveServerUrl:async()=>{},spawnWorker:()=>{spawned++;throw Error("unexpected");}});
  const lease={assertExclusive:async()=>{}};
  for(const task of ["rag","operations","scan"]){
    await assert.rejects(adapter.execute({fixture:{task},model:{}},{lease}),/nicht angebunden/);
  }
  await assert.rejects(adapter.execute({fixture:{task:"chat"},model:{timeoutMs:Infinity}},{lease}),/Zeitlimit/);
  await adapter.cleanup({lease});
  assert.equal(spawned,0);
});

test("a second case reuses the process and records the actual warm model before unload",async t=>{
  const f=await fixture(t);
  const a=await f.adapter.execute(f.item,{lease:f.lease});
  const b=await f.adapter.execute({...f.item,fixture:{...f.item.fixture,id:"ops2"}},{lease:f.lease});
  assert.equal(a.warmModel,false);
  assert.equal(b.warmModel,true);
  assert.equal(b.caseId,"ops2");
  await f.adapter.cleanup({lease:f.lease});
  assert.deepEqual(f.events,["generate","core-probe","generate","core-probe","unload"]);
});

test("incomplete Core rollback proof remains an explicitly uncertain result across IPC",async t=>{
  const f=await fixture(t,{applySimulationProbe:async()=>({applicationVerified:true,rollbackVerified:false})});
  await assert.rejects(f.adapter.execute(f.item,{lease:f.lease}),{code:"BENCHMARK_APPLICATION_UNCONFIRMED"});
  await f.adapter.cleanup({lease:f.lease});
  assert.deepEqual(f.events,["generate","unload"]);
});

function captureWorker(t){
  const state={child:null,exited:false};
  state.spawnWorker=()=>{
    const child=fork(fileURLToPath(new URL("../workerProcess.mjs",import.meta.url)),[],{
      env:{PATH:process.env.PATH},execArgv:[],stdio:["ignore","ignore","ignore","ipc"],serialization:"advanced"});
    state.child=child;
    child.once("exit",()=>{state.exited=true;});
    t.after(()=>{if(!state.exited)child.kill("SIGKILL");});
    return child;
  };
  return state;
}
test("HTTP 500 on unload terminates worker before runner records recovery, including cleanup retry",async t=>{
  const worker=captureWorker(t);
  const f=await fixture(t,{spawnWorker:worker.spawnWorker,unloadError:true});
  const events=[];
  const lease={...f.lease,release:async()=>events.push("release"),requireRecovery:()=>events.push("hold")};
  // Keep the exact Core lease identity used by the provider.
  Object.assign(f.lease,lease);
  const repository={
    load:async()=>({plan:[f.item],nextIndex:0,status:"queued"}),start:async()=>{},
    checkpoint:async()=>events.push("save"),finish:async()=>events.push("finish"),
    markRecovery:async()=>events.push(worker.exited?"recovery":"leaked")
  };
  await assert.rejects(executeBenchmark({runId:"ci",repository,guard:{acquire:async()=>f.lease},adapter:f.adapter}),/HTTP 500/);
  assert.deepEqual(events,["save","recovery","hold"]);
  assert.equal(worker.exited,true);
  assert.equal(worker.child.connected,false);
  assert.equal(f.loaded(),true);
  await assert.rejects(f.adapter.cleanup({lease:f.lease}),{code:"BENCHMARK_MODEL_UNCONFIRMED"});
  assert.deepEqual(f.events,["generate","core-probe","unload"]);
});

test("lease failure before cleanup dispatch terminates child without unfenced unload",async t=>{
  const worker=captureWorker(t);
  const f=await fixture(t,{spawnWorker:worker.spawnWorker});
  await f.adapter.execute(f.item,{lease:f.lease});
  f.lease.assertExclusive=async()=>{throw Error("Lease verloren");};
  await assert.rejects(f.adapter.cleanup({lease:f.lease}),/Lease verloren/);
  assert.equal(worker.exited,true);
  assert.deepEqual(f.events,["generate","core-probe"]);
  await assert.rejects(f.adapter.cleanup({lease:f.lease}),{code:"BENCHMARK_MODEL_UNCONFIRMED"});
});
