import test from "node:test";
import assert from "node:assert/strict";
import {createServer} from "node:http";
import {fork} from "node:child_process";
import {fileURLToPath} from "node:url";
import {createHash} from "node:crypto";
import {EventEmitter} from "node:events";
import {executeBenchmark} from "../runner.mjs";
import {createBenchmarkProcessAdapter} from "../processAdapter.mjs";

const raw="S3 ordnet die Kräfte, S2 führt die Lage.";
const name="local:test",digest="a".repeat(64),version="test-version";
async function fixture(t,{hang=false,streamReply=false,unloadError=false,spawnWorker,knowledge,reply=raw}={}){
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
      if(streamReply){
        res.setHeader("Content-Type","application/x-ndjson");
        res.write(JSON.stringify({message:{content:raw.slice(0,5)},done:false})+"\n");
        return res.end(JSON.stringify({message:{content:raw.slice(5)},done:true,eval_count:10})+"\n");
      }
      return respond({message:{content:typeof reply==="function"?reply(body):reply},done:true,eval_duration:500000000,eval_count:10});
    }
    res.statusCode=404;res.end();
  });
  await new Promise((resolve,reject)=>{server.once("error",reject);server.listen(0,"127.0.0.1",resolve);});
  t.after(async()=>{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));});
  const baseUrl="http://127.0.0.1:"+server.address().port;
  const model={name,digest,serverId:"local",serverFingerprint:createHash("sha256").update(baseUrl).digest("hex"),ollamaVersion:version,timeoutMs:10000};
  const item={fixture:{id:"chat1",task:"chat",version:"v1"},model};
  let assertions=0;
  const lease={assertExclusive:async()=>{assertions++;}};
  const adapter=createBenchmarkProcessAdapter({
    prepareCase:async args=>{
      assert.equal(args.lease,lease);
      return {messages:[{role:"system",content:"ESAS synthetic test"}],options:{temperature:.02},
        promptVersion:"p1",profileId:"baseline",...(knowledge?{knowledge}:{})};
    },
    resolveServerUrl:async id=>{assert.equal(id,"local");return baseUrl;},
    ...(spawnWorker?{spawnWorker}:{}),cancelTimeoutMs:3000,startupTimeoutMs:10000,shutdownTimeoutMs:5000
  });
  return {adapter,lease,item,baseUrl,requests,events,entered,assertions:()=>assertions,loaded:()=>loaded};
}

test("actual child process uses production model adapter; the result is evaluated and the model unloaded",async t=>{
  const f=await fixture(t);
  assert.deepEqual(f.requests,[]);
  const result=await f.adapter.execute(f.item,{lease:f.lease});
  assert.equal(result.evaluation.completed,true);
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
  await f.adapter.cleanup({lease:f.lease});
  assert.deepEqual(f.events,["generate","unload"]);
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
  await assert.rejects(adapter.execute({fixture:{task:"scan"},model:{}},{lease}),/nicht angebunden/);
  await assert.rejects(adapter.execute({fixture:{task:"chat"},model:{timeoutMs:Infinity}},{lease}),/Zeitlimit/);
  await adapter.cleanup({lease});
  assert.equal(spawned,0);
});

test("a second case reuses the process and records the actual warm model before unload",async t=>{
  const f=await fixture(t);
  const a=await f.adapter.execute(f.item,{lease:f.lease});
  const b=await f.adapter.execute({...f.item,fixture:{...f.item.fixture,id:"chat2"}},{lease:f.lease});
  assert.equal(a.warmModel,false);
  assert.equal(b.warmModel,true);
  assert.equal(b.caseId,"chat2");
  await f.adapter.cleanup({lease:f.lease});
  assert.deepEqual(f.events,["generate","generate","unload"]);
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
  assert.deepEqual(f.events,["generate","unload"]);
});

test("lease failure before cleanup dispatch terminates child without unfenced unload",async t=>{
  const worker=captureWorker(t);
  const f=await fixture(t,{spawnWorker:worker.spawnWorker});
  await f.adapter.execute(f.item,{lease:f.lease});
  f.lease.assertExclusive=async()=>{throw Error("Lease verloren");};
  await assert.rejects(f.adapter.cleanup({lease:f.lease}),/Lease verloren/);
  assert.equal(worker.exited,true);
  assert.deepEqual(f.events,["generate"]);
  await assert.rejects(f.adapter.cleanup({lease:f.lease}),{code:"BENCHMARK_MODEL_UNCONFIRMED"});
});






test("vorzeitige Worker-Erfolgsmeldung bei offener Core-Anfrage erzwingt Recovery",async t=>{
  let child,job,release,entered;
  const waiting=new Promise(resolve=>{entered=resolve;});
  const pending=new Promise(resolve=>{release=resolve;});
  const outgoing=[];
  const adapter=createBenchmarkProcessAdapter({
    prepareCase:async()=>({messages:[]}),
    resolveServerUrl:async()=>{entered();return pending;},
    spawnWorker(){
      child=new EventEmitter();
      child.connected=true;
      child.send=(message,callback)=>{
        outgoing.push(message);callback?.();
        if(message.type==="command"&&message.kind==="execute"){
          job=message;
          queueMicrotask(()=>child.emit("message",{type:"rpc",id:job.id,rpcId:"pending-core",method:"resolveServer",serverId:"local"}));
        }
      };
      child.kill=()=>{child.connected=false;queueMicrotask(()=>child.emit("exit",null,"SIGKILL"));};
      queueMicrotask(()=>child.emit("message",{type:"ready"}));
      return child;
    }
  });
  t.after(()=>release("http://127.0.0.1:1234"));
  const lease={assertExclusive:async()=>{}};
  const item={fixture:{task:"chat"},model:{serverId:"local",timeoutMs:1000}};
  const run=adapter.execute(item,{lease});
  const rejected=assert.rejects(run,{code:"BENCHMARK_MODEL_UNCONFIRMED"});
  await waiting;
  child.emit("message",{type:"result",id:job.id,value:{evaluation:{passed:true}}});
  await rejected;
  await assert.rejects(adapter.cleanup({lease}),{code:"BENCHMARK_MODEL_UNCONFIRMED"});
  release("http://127.0.0.1:1234");
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(outgoing.some(message=>message.type==="rpcResult"),false);
  await assert.rejects(adapter.cleanup({lease}),{code:"BENCHMARK_MODEL_UNCONFIRMED"});
});



test("Fundstellen der Wissensbasis bleiben im Elternprozess",async t=>{
  const worker=captureWorker(t),sent=[];
  const f=await fixture(t,{knowledge:{intent:"semantic",chunks:[{text:"CORE_PRIVATE"}]},
    spawnWorker:()=>{
      const child=worker.spawnWorker();
      const send=child.send.bind(child);
      child.send=(message,...args)=>{sent.push(structuredClone(message));return send(message,...args);};
      return child;
    }
  });
  const result=await f.adapter.execute(f.item,{lease:f.lease});
  assert.equal(result.evaluation.completed,true);
  assert.doesNotMatch(JSON.stringify(sent),/CORE_PRIVATE/);
  await f.adapter.cleanup({lease:f.lease});
});



test("Worker measures streamed content over HTTP before the result is complete",async t=>{
  const f=await fixture(t,{streamReply:true});
  try{
    const result=await f.adapter.execute(f.item,{lease:f.lease});
    assert.equal(result.raw,raw);
    assert.ok(Number.isFinite(result.ttftMs)&&result.ttftMs>=0&&result.ttftMs<=result.wallMs);
    assert.equal(result.evaluation.completed,true);
  }finally{await f.adapter.cleanup({lease:f.lease});}
  assert.deepEqual(f.events,["generate","unload"]);
});

test("Manager verbindet konfigurierte Planung, Sperre, Worker, Pause und Fortsetzung",async t=>{
  const {createExerciseManager}=await import("../exerciseManager.mjs");
  const {readFile}=await import("node:fs/promises");
  const f=await fixture(t,{streamReply:true});
  const templates=JSON.parse(await readFile(new URL("../../../server/db/seeds/prompt-templates.json",import.meta.url)));
  let held=false,releases=0,run,manager;
  const rows=[];
  const repository={settings:async()=>({enabled:true}),listCustomCases:async()=>[],
    create:async data=>{run=JSON.parse(JSON.stringify({...data,status:"queued",nextIndex:0}));},
    load:async()=>{assert.equal(held,true);return structuredClone(run);},
    start:async()=>{run.status="running";},finish:async(_,status)=>{run.status=status;},
    checkpoint:async(runId,index,result)=>{
      assert.equal(held,true);assert.equal(index,rows.length);rows.push(structuredClone(result));run.nextIndex++;
      if(index===3)await manager.pause({actor:"admin",runId});
    },markRecovery:async()=>{run.status="recovery";}};
  const maintenance={status:()=>held?{id:run.id}:null,acquire:async({id})=>{
    assert.equal(held,false);held=true;
    return {operationId:id,assertExclusive:async()=>assert.equal(held,true),
      release:async()=>{assert.equal(f.loaded(),false);held=false;releases++;},requireRecovery:()=>{}};
  }};
  const make=()=>createExerciseManager({repository,maintenance,authorize:async a=>a==="admin",
    loadConfiguration:async()=>({tasks:{analysis:{model:name,server:"local",timeout:10000}}}),
    localBaseUrl:f.baseUrl,resolveScope:assert.fail,loadTemplates:async()=>templates,readBehavior:assert.fail});
  manager=make();
  const request={mode:"quick",tasks:["analysis"]};
  await assert.rejects(manager.prepare({actor:"user",request}),{status:403});
  // Seit 28.12.2026 gibt es keine Simulationsfälle mehr.
  for(const mode of ["quick","full","long"])for(const task of ["start","operations"])
    await assert.rejects(manager.prepare({actor:"admin",request:{mode,tasks:[task]}}));
  assert.equal(f.requests.length,0);
  const {runId,total}=await manager.prepare({actor:"admin",request});
  assert.equal(total,10);
  const control={actor:"admin",runId},last=run.plan.at(-1);
  const original=last.fixture.prompt;
  last.fixture.prompt="verändert";
  await manager.start(control);
  assert.equal((await manager.settle()).phase,"failed");assert.equal(run.status,"queued");
  assert.equal(f.events.length,0);last.fixture.prompt=original;
  const fingerprint=last.model.serverFingerprint;
  delete last.model.serverFingerprint;
  await manager.start(control);
  assert.equal((await manager.settle()).phase,"failed");assert.equal(run.status,"queued");
  assert.equal(f.events.length,0);last.model.serverFingerprint=fingerprint;
  for(const phase of ["paused","completed"]){
    manager=make();await manager.start(control);
    const status=await manager.settle();
    assert.equal(status.phase,phase,status.error);assert.equal(held,false);
    assert.equal(run.nextIndex,phase==="paused"?4:10);
  }
  assert.equal(releases,4);assert.equal(rows.length,10);
  assert.ok(rows.every(row=>row.evaluation.completed&&Number.isFinite(row.ttftMs)));
  assert.equal(f.events.filter(value=>value==="unload").length,2);
});

test("Stabschat, Zusammenfassung, Lagefragen und Lageanalyse verwenden vollständige Standardfälle und ESAS-Parameter",async t=>{
  const {createExerciseManager}=await import("../exerciseManager.mjs");
  const {readFile}=await import("node:fs/promises");
  const {standardCases}=await import("../catalog.mjs");
  const f=await fixture(t,{reply:"Synthetische Antwort"});
  const templates=JSON.parse(await readFile(new URL("../../../server/db/seeds/prompt-templates.json",import.meta.url)));
  let run,held=false,rows=[];
  const repository={settings:async()=>({enabled:true}),listCustomCases:assert.fail,
    create:async data=>{run=JSON.parse(JSON.stringify({...data,status:"queued",nextIndex:0}));},
    load:async()=>{assert.equal(held,true);return structuredClone(run);},
    start:async()=>{run.status="running";},finish:async(_,status)=>{run.status=status;},
    checkpoint:async(_,index,result)=>{assert.equal(held,true);assert.equal(index,rows.length);rows.push(result);run.nextIndex++;},
    markRecovery:assert.fail};
  const maintenance={status:()=>held?{id:run.id}:null,acquire:async({id})=>{
    assert.equal(held,false);held=true;
    return {operationId:id,assertExclusive:async()=>assert.equal(held,true),
      release:async()=>{assert.equal(f.loaded(),false);held=false;},requireRecovery:assert.fail};
  }};
  const manager=createExerciseManager({repository,maintenance,authorize:async a=>a==="admin",
    loadConfiguration:async()=>({tasks:Object.fromEntries(["chat","summarization","situation-question","analysis"].map(task=>[task,{model:name,server:"local",timeout:10000}]))}),
    localBaseUrl:f.baseUrl,resolveScope:assert.fail,loadTemplates:async()=>templates,readBehavior:assert.fail,
    loadSummaryOverrides:async()=>({model:name,maxTokens:312,temperature:0,timeout:10000})});
  const actor="admin";
  for(const request of [{tasks:["chat"],mode:"long"},{tasks:["chat","summarization"],mode:"full"},
    {tasks:["chat"],mode:"quick",customCaseIds:["id"]},{tasks:["summarization"],mode:"full",includeStandard:false}])
    await assert.rejects(manager.prepare({actor,request}));
  for(const [task,mode] of [["chat","full"],["summarization","full"],["chat","quick"],["summarization","quick"],
    ["situation-question","full"],["situation-question","quick"],["analysis","full"],["analysis","quick"]]){
    rows=[];
    const expected=standardCases.filter(c=>c.task===task).slice(0,mode==="quick"?10:Infinity);
    const {runId,total}=await manager.prepare({actor,request:{mode,tasks:[task]}});
    assert.equal(total,expected.length);
    const old=run.plan.at(-1).fixture.prompt;
    run.plan.at(-1).fixture.prompt="verändert";
    await manager.start({runId,actor});
    assert.equal((await manager.settle()).phase,"failed");assert.equal(run.status,"queued");
    run.plan.at(-1).fixture.prompt=old;
    const before=f.requests.length;
    await manager.start({runId,actor});
    const result=await manager.settle();
    assert.equal(result.phase,"completed",result.error??"");
    const prompts=f.requests.slice(before).filter(r=>r.path==="/api/chat"&&r.body.keep_alive!==0);
    assert.equal(prompts.length,expected.length);
    assert.deepEqual(rows.map(row=>row.caseId),expected.map(c=>c.id));
    prompts.forEach(({body},i)=>{
      assert.ok(body.messages.some(m=>m.role==="user"&&m.content.includes(expected[i].prompt)));
      if(task==="summarization"){assert.equal(body.options.num_predict,312);assert.equal(body.options.temperature,0);}
      // 3.5: isolated fictional context; criteria and reference facts stay out.
      const prompt=JSON.stringify(body.messages);
      assert.ok(!prompt.includes(expected[i].criterion));
      if(task==="analysis")assert.equal(body.format,"json");
      if(["analysis","situation-question"].includes(task))assert.ok(prompt.includes("Fiktive Übungslage"));
      assert.equal(rows[i].evaluation.manualReviewRequired,true);
      assert.equal(rows[i].evaluation.qualityPassed,null);
    });
  }
});

test("Eigene Textfälle sind als eigener Lauf ausführbar und an die gespeicherte Revision gebunden",async t=>{
  const {createExerciseManager}=await import("../exerciseManager.mjs");
  const {createCustomCaseService}=await import("../customCases.mjs");
  const {readFile}=await import("node:fs/promises");
  const {reviewPackage}=await import("../reviewPackage.mjs");
  const f=await fixture(t,{reply:"Synthetische Antwort"});
  const templates=JSON.parse(await readFile(new URL("../../../server/db/seeds/prompt-templates.json",import.meta.url)));
  const stored=new Map();
  const service=createCustomCaseService({authorize:async()=>true,repository:{insertCustomCase:async({id,definition})=>{stored.set(id,{id,enabled:true,definition});}}});
  for(const task of ["analysis","chat"])
    await service.add({actor:"admin",input:{task,prompt:"Eigener Fall "+task+": Pegel 3,1 m bestätigt.",criterion:"Pegel nennen",expectedFacts:["3,1"]}});
  // A stored case with test context does not block the group; it is left out.
  await service.add({actor:"admin",input:{task:"analysis",prompt:"Mit Kontext",criterion:"x",context:{activeRoles:["S3"]}}});
  let run,held=false,rows=[];
  const repository={settings:async()=>({enabled:true}),listCustomCases:async()=>[...stored.values()].map(r=>structuredClone(r)),
    loadCustomCase:async id=>structuredClone(stored.get(id)??null),
    create:async data=>{run=JSON.parse(JSON.stringify({...data,status:"queued",nextIndex:0}));},
    load:async()=>{assert.equal(held,true);return structuredClone(run);},
    start:async()=>{run.status="running";},finish:async(_,status)=>{run.status=status;},
    checkpoint:async(_,index,result)=>{assert.equal(index,rows.length);rows.push(result);run.nextIndex++;},markRecovery:assert.fail};
  const maintenance={status:()=>held?{id:run.id}:null,acquire:async({id})=>{held=true;
    return {operationId:id,assertExclusive:async()=>assert.equal(held,true),release:async()=>{held=false;},requireRecovery:assert.fail};}};
  const manager=createExerciseManager({repository,maintenance,authorize:async a=>a==="admin",
    loadConfiguration:async()=>({tasks:Object.fromEntries(["chat","analysis"].map(task=>[task,{model:name,server:"local",timeout:10000}]))}),
    localBaseUrl:f.baseUrl,resolveScope:assert.fail,
    loadTemplates:async()=>templates,readBehavior:assert.fail,loadSummaryOverrides:assert.fail});
  await assert.rejects(manager.prepare({actor:"admin",request:{mode:"custom",tasks:["chat"],customCaseIds:["x"]}}),{status:409});
  await assert.rejects(manager.prepare({actor:"admin",request:{mode:"custom",tasks:["summarization"]}}),/Keine aktiven eigenen/);
  const {runId,total}=await manager.prepare({actor:"admin",request:{mode:"custom",tasks:["analysis"]}});
  assert.equal(total,1);assert.equal(run.plan[0].textMode,"custom");
  // A changed stored revision blocks the start of the queued run.
  assert.ok(run.plan.every(item=>item.fixture.prompt!=="Mit Kontext"));
  const [id]=[...stored.keys()];
  stored.get(id).definition.prompt="verändert";
  await manager.start({runId,actor:"admin"});
  assert.equal((await manager.settle()).phase,"failed");
  stored.get(id).definition.prompt=run.plan[0].fixture.prompt;
  await manager.start({runId,actor:"admin"});
  const result=await manager.settle();
  assert.equal(result.phase,"completed",result.error??"");
  const chat=f.requests.findLast(r=>r.path==="/api/chat"&&r.body.keep_alive!==0).body;
  assert.ok(JSON.stringify(chat.messages).includes("Eigener Fall analysis"));
  assert.equal(rows[0].evaluation.manualReviewRequired,true);
  const packet=()=>reviewPackage({...run,status:"completed",nextIndex:1},[{case_index:0,result:rows[0]}]);
  const [entry]=packet().cases;
  assert.equal(entry.input,run.plan[0].fixture.prompt);
  assert.equal(entry.version,run.plan[0].fixture.version);
  assert.deepEqual(entry.expectedFacts,["3,1"]);
  assert.equal(Object.hasOwn(entry,"createdBy"),false);
  run.plan[0].fixture.context={activeRoles:["S3"]};
  assert.throws(packet);
});
