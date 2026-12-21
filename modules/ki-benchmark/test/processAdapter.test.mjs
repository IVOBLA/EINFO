import test from "node:test";
import assert from "node:assert/strict";
import {createServer} from "node:http";
import {fork} from "node:child_process";
import {fileURLToPath} from "node:url";
import {createHash} from "node:crypto";
import {EventEmitter} from "node:events";
import {executeBenchmark} from "../runner.mjs";
import {createBenchmarkProcessAdapter} from "../processAdapter.mjs";

const raw=JSON.stringify({operations:{board:{createIncidentSites:[],updateIncidentSites:[]},protokoll:{create:[]}}});
const name="local:test",digest="a".repeat(64),version="test-version";
const emptyValidation=()=>({activeRoles:[],incidentIds:[],protocolNumbers:[],taskIds:[]});
async function fixture(t,{hang=false,streamReply=false,unloadError=false,spawnWorker,applySimulationProbe,prepareSequenceCase,advanceSequenceContext,reply=raw}={}){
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
    ...(prepareSequenceCase?{prepareSequenceCase,advanceSequenceContext}:{}),
    ...(spawnWorker?{spawnWorker}:{}),cancelTimeoutMs:3000,startupTimeoutMs:10000,shutdownTimeoutMs:5000
  });
  return {adapter,lease,item,baseUrl,requests,events,entered,assertions:()=>assertions,loaded:()=>loaded};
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

function sequenceItem(item,step){
  return {...item,index:step,sequence:{startIndex:0,step,total:100},fixture:{...item.fixture,id:"seq-"+step}};
}
test("Langzeitkontext wird im Core fortgeschrieben und nach Worker-Neustart wiederverwendet",async t=>{
  const seen=[],advanced=[];
  const opts={
    prepareSequenceCase:async({item,previousContext})=>{
      seen.push(previousContext);
      const sequenceContext=previousContext??{confirmed:[],numbers:[],privateMarker:"CORE_ONLY"};
      return {messages:[{role:"system",content:"Bestätigte Schritte: "+sequenceContext.confirmed.join(",")}],
        options:{temperature:.02},promptVersion:"p1",profileId:"baseline",
        sequenceContext,validationContext:{activeRoles:[],incidentIds:sequenceContext.confirmed,protocolNumbers:sequenceContext.numbers,taskIds:[],privateMarker:"CORE_ONLY"},
        applicationContext:{scope:{id:"scope"},context:{step:item.sequence.step}}};
    },
    reply:body=>JSON.stringify({operations:{board:body.messages[0].content.endsWith("incident-0")?
      {createIncidentSites:[],updateIncidentSites:[{incidentId:"incident-0",changes:{status:"erledigt"}}]}:
      {createIncidentSites:[{content:"Test",status:"open",ort:"Testort",typ:"Test"}],updateIncidentSites:[]},
      protokoll:{create:[{information:"Test",infoTyp:"Info",anvon:"S3",richtung:"aus",
        ...(body.messages[0].content.endsWith("incident-0")?{bezugNr:17}:{})}]}}}),
    applySimulationProbe:async({context,raw})=>{
      const operations=JSON.parse(raw).operations;
      if(context.step===0)assert.equal(operations.board.createIncidentSites.length,1);
      else{
        assert.equal(operations.board.updateIncidentSites[0].incidentId,"incident-0");
        assert.equal(operations.protokoll.create[0].bezugNr,17);
      }
      return {applicationVerified:true,rollbackVerified:true,applied:{
        board:{appliedCount:1,appliedOps:{createIncidentSites:context.step===0?[{canonicalId:"incident-0"}]:[]}},
        protokoll:{appliedCount:1,appliedOps:{create:[{nr:17+context.step}]}}
      }};
    },
    advanceSequenceContext:async({context,proof})=>{
      const ids=proof.applied.board.appliedOps.createIncidentSites.map(op=>op.canonicalId);
      const nrs=proof.applied.protokoll.appliedOps.create.map(op=>op.nr);
      advanced.push(...nrs);
      return {...context,confirmed:[...context.confirmed,...ids],numbers:[...context.numbers,...nrs]};
    }
  };
  const f=await fixture(t,opts);
  const state={plan:Array.from({length:100},(_,step)=>sequenceItem(f.item,step)),status:"queued",nextIndex:0};
  const rows=new Map();
  const repository={
    load:async()=>state,start:async()=>{state.status="running";},
    checkpoint:async(_id,index,result)=>{rows.set(index,structuredClone(result));state.nextIndex=index+1;},
    checkpointAt:async(_id,index)=>structuredClone(rows.get(index)),
    finish:async(_id,status)=>{state.status=status;},
    markRecovery:async()=>assert.fail("unerwartete Recovery")
  };
  Object.assign(f.lease,{release:async()=>{},requireRecovery:()=>assert.fail("unerwartete Recovery")});
  assert.deepEqual(await executeBenchmark({runId:"seq",repository,guard:{acquire:async()=>f.lease},
    adapter:f.adapter,pauseRequested:({nextIndex})=>nextIndex===1}),{status:"paused",nextIndex:1});
  const a=rows.get(0);
  assert.deepEqual(a.sequenceCheckpoint.context.confirmed,["incident-0"]);
  assert.equal(a.evaluation.applicationVerified,true);
  // Restart the worker with identical configured server and persisted plan.
  const adapter2=createBenchmarkProcessAdapter({
    prepareCase:async()=>assert.fail("Einzelprompt unerwartet"),...opts,
    resolveServerUrl:async()=>f.baseUrl
  });
  assert.deepEqual(await executeBenchmark({runId:"seq",repository,guard:{acquire:async()=>f.lease},
    adapter:adapter2,pauseRequested:({nextIndex})=>nextIndex===2}),{status:"paused",nextIndex:2});
  const b=rows.get(1);
  assert.deepEqual(b.sequenceCheckpoint.context.confirmed,["incident-0"]);
  assert.deepEqual(b.sequenceCheckpoint.context.numbers,[17,18]);
  assert.equal(b.evaluation.finalSchemaValid,true);
  assert.equal(b.evaluation.applicationVerified,true);
  assert.deepEqual(seen,[null,a.sequenceCheckpoint.context]);
  assert.deepEqual(advanced,[17,18]);
  const prompt=f.requests.filter(r=>r.path==="/api/chat"&&r.body.keep_alive!==0).at(-1).body;
  assert.equal(prompt.messages[0].content,"Bestätigte Schritte: incident-0");
  assert.doesNotMatch(JSON.stringify(prompt),/CORE_ONLY/);
  assert.deepEqual(a.sequenceCheckpoint.context.confirmed,["incident-0"]);
});

test("Schemafehler verändert den fortlaufenden Kontext nicht",async t=>{
  let advanced=0,probes=0;
  const baseline={confirmed:["existing"]};
  const f=await fixture(t,{
    reply:"abgeschnittenes JSON",
    prepareSequenceCase:async()=>({messages:[{role:"system",content:"Test"}],options:{temperature:.02},promptVersion:"p1",
      profileId:"baseline",sequenceContext:baseline,validationContext:emptyValidation(),applicationContext:{scope:{id:"s"},context:{step:0}}}),
    advanceSequenceContext:async()=>{advanced++;throw Error("unexpected");},
    applySimulationProbe:async()=>{probes++;throw Error("unexpected");}
  });
  const a=await f.adapter.executeSequenceStep(sequenceItem(f.item,0),{lease:f.lease,previousContext:null});
  assert.equal(a.result.evaluation.finalSchemaValid,false);
  assert.deepEqual(a.context,baseline);
  assert.equal(advanced,0);assert.equal(probes,0);
  await f.adapter.cleanup({lease:f.lease});
});

test("Langzeitschritte ohne vollständigen Core-Kontextpfad werden nicht als Einzelprompts ausgeführt",async t=>{
  const f=await fixture(t);
  try{
    assert.equal(f.adapter.executeSequenceStep,undefined);
    await assert.rejects(f.adapter.execute(sequenceItem(f.item,0),{lease:f.lease}),/persistenten Kontextadapter/);
    assert.deepEqual(f.requests,[]);
    assert.throws(()=>createBenchmarkProcessAdapter({prepareCase:async()=>{},resolveServerUrl:async()=>{},prepareSequenceCase:async()=>{}}),/nicht vollständig/);
  }finally{await f.adapter.cleanup({lease:f.lease});}
});

test("fachlich abgewiesene Langzeitoperationen verändern den autoritativen Kontext nicht",async t=>{
  let advanced=0;
  const before={confirmed:["existing"]};
  const f=await fixture(t,{
    prepareSequenceCase:async()=>({messages:[{role:"system",content:"Test"}],options:{temperature:.02},promptVersion:"p1",
      profileId:"baseline",sequenceContext:before,validationContext:emptyValidation(),applicationContext:{scope:{id:"s"},context:{step:0}}}),
    advanceSequenceContext:async()=>{advanced++;throw Error("unexpected");},
    applySimulationProbe:async()=>{throw Object.assign(Error("Rollenprüfung"),{status:409});}
  });
  const a=await f.adapter.executeSequenceStep(sequenceItem(f.item,1),{lease:f.lease,previousContext:before});
  assert.equal(a.result.evaluation.applicationRejected,true);
  assert.deepEqual(a.context,before);
  assert.equal(advanced,0);
  await f.adapter.cleanup({lease:f.lease});
});

test("fehlgeschlagene Fortschreibung kann nicht als bestätigter Langzeit-Checkpoint zurückkehren",async t=>{
  const f=await fixture(t,{
    prepareSequenceCase:async()=>({messages:[{role:"system",content:"Test"}],options:{temperature:.02},promptVersion:"p1",
      profileId:"baseline",sequenceContext:{confirmed:[]},validationContext:emptyValidation(),applicationContext:{scope:{id:"s"},context:{step:0}}}),
    applySimulationProbe:async()=>({applicationVerified:true,rollbackVerified:true}),
    advanceSequenceContext:async()=>{throw Error("Snapshot fehlgeschlagen");}
  });
  await assert.rejects(f.adapter.executeSequenceStep(sequenceItem(f.item,0),{lease:f.lease,previousContext:null}),{code:"BENCHMARK_APPLICATION_UNCONFIRMED"});
  await f.adapter.cleanup({lease:f.lease});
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

test("Statische Referenzen dürfen einen fehlenden dynamischen Bezug nicht freigeben",async t=>{
  let probes=0;
  const f=await fixture(t,{
    reply:JSON.stringify({operations:{board:{createIncidentSites:[],updateIncidentSites:[{incidentId:"old",changes:{status:"erledigt"}}]},protokoll:{create:[]}}}),
    prepareSequenceCase:async()=>({messages:[{role:"system",content:"Test"}],options:{temperature:.02},promptVersion:"p1",profileId:"baseline",
      sequenceContext:{confirmed:[]},validationContext:emptyValidation(),applicationContext:{scope:{id:"s"},context:{step:0}}}),
    applySimulationProbe:async()=>{probes++;throw Error("unexpected");},
    advanceSequenceContext:async()=>assert.fail("unerwartete Fortschreibung")
  });
  const item=sequenceItem({...f.item,fixture:{...f.item.fixture,context:{phase:"operations",incidentIds:["old"]}}},0);
  const a=await f.adapter.executeSequenceStep(item,{lease:f.lease,previousContext:null});
  assert.equal(a.result.evaluation.finalSchemaValid,false);
  assert.match(a.result.evaluation.validationError,/Einsatzstellenänderung/);
  assert.equal(probes,0);
  await f.adapter.cleanup({lease:f.lease});
});

test("Fehlender oder ungültiger dynamischer Validierungssnapshot verhindert Inferenz",async t=>{
  for(const validationContext of [undefined,{...emptyValidation(),protocolNumbers:["17"]}]){
    const f=await fixture(t,{
      prepareSequenceCase:async()=>({messages:[{role:"system",content:"Test"}],options:{temperature:.02},promptVersion:"p1",profileId:"baseline",
        sequenceContext:{confirmed:[]},validationContext,applicationContext:{scope:{id:"s"},context:{step:0}}}),
      applySimulationProbe:async()=>assert.fail("unerwartete Probe"),
      advanceSequenceContext:async()=>assert.fail("unerwartete Fortschreibung")
    });
    await assert.rejects(f.adapter.executeSequenceStep(sequenceItem(f.item,0),{lease:f.lease,previousContext:null}),/Langzeit-Validierungskontext/);
    assert.deepEqual(f.requests,[]);
    await f.adapter.cleanup({lease:f.lease});
  }
});

test("Core-Snapshots und kanonische Operationsdaten bleiben auch bei Einzelprompts im Elternprozess",async t=>{
  const worker=captureWorker(t),sent=[];
  const f=await fixture(t,{
    spawnWorker:()=>{
      const child=worker.spawnWorker();
      const send=child.send.bind(child);
      child.send=(message,...args)=>{sent.push(structuredClone(message));return send(message,...args);};
      return child;
    },
    applySimulationProbe:async()=>({applicationVerified:true,rollbackVerified:true,
      applied:{board:{appliedCount:1,appliedOps:{createIncidentSites:[{canonicalId:"CORE_PRIVATE"}]}},protokoll:{appliedCount:2}},
      snapshot:{revisions:{incidents:{"CORE_PRIVATE":2}}}})
  });
  const result=await f.adapter.execute(f.item,{lease:f.lease});
  assert.equal(result.evaluation.applicationVerified,true);
  assert.deepEqual(result.evaluation.appliedCounts,{board:1,protocol:2});
  assert.doesNotMatch(JSON.stringify(sent),/CORE_PRIVATE/);
  await f.adapter.cleanup({lease:f.lease});
});

test("neue Modellsequenz erhält die ursprüngliche Vergleichsbasis nur im Core",async t=>{
  const referenceContext={baselineDigest:"original",privateMarker:"CORE_BASELINE_PRIVATE"};
  const f=await fixture(t,{
    prepareSequenceCase:async({referenceContext:ref,previousContext})=>{
      assert.equal(previousContext,null);assert.deepEqual(ref,referenceContext);
      return {messages:[{role:"system",content:"Test"}],options:{temperature:.02},promptVersion:"p1",profileId:"baseline",
        sequenceContext:{baselineDigest:ref.baselineDigest},validationContext:emptyValidation(),applicationContext:{scope:{id:"s"},context:{step:0}}};
    },
    applySimulationProbe:async()=>({applicationVerified:true,rollbackVerified:true}),
    advanceSequenceContext:async({context})=>context
  });
  const item={...sequenceItem(f.item,0),index:100,sequence:{startIndex:100,step:0,total:100}};
  await assert.rejects(f.adapter.executeSequenceStep(item,{lease:f.lease,previousContext:null}),/Ungültiger Langzeit-Simulationsschritt/);
  assert.deepEqual(f.requests,[]);
  const a=await f.adapter.executeSequenceStep(item,{lease:f.lease,previousContext:null,referenceContext});
  assert.equal(a.context.baselineDigest,"original");
  assert.doesNotMatch(JSON.stringify(f.requests),/CORE_BASELINE_PRIVATE/);
  await f.adapter.cleanup({lease:f.lease});
});

test("Hochwasserübung über 100 echte Worker-Aufträge mit ESAS-Vorlagen und Neustart nach 50",async t=>{
  const {createExerciseProvider}=await import("../exerciseProvider.mjs");
  const {loadExerciseCases,exerciseTime}=await import("../longExercise.mjs");
  const {defaultChatbotBehavior}=await import("../../../server/utils/chatbotBehaviorConfig.mjs");
  const {readFile}=await import("node:fs/promises");
  const templates=JSON.parse(await readFile(new URL("../../../server/db/seeds/prompt-templates.json",import.meta.url)));
  const cases=loadExerciseCases(),scope={id:"test",generation:"test"},baselineDigest="b".repeat(64);
  const stateDigest=i=>createHash("sha256").update(String(i)).digest("hex");
  const snapshot=i=>({scope,readOnlyTasks:[
      {responsible:"S2",status:"Neu",title:"Lagebild prüfen",id:"PRIVATE_TASK_ID"},
      {responsible:"S3",status:"Neu",title:"PRIVATE_INACTIVE"},
      {responsible:"S2",status:"Erledigt",title:"PRIVATE_DONE"}
    ],roles:{active:["S2"]},validationContext:{...emptyValidation(),activeRoles:["S2"],protocolNumbers:i?[i]:[]},
    board:{columns:{neu:{items:[{id:"i1",content:"Übungsgebiet"}]}}},
    protocol:i?[{id:"PRIVATE_UUID",nr:i,information:"Stand "+i}]:[]});
  const probe=Object.assign(()=>assert.fail(),{
    captureSequence:async({history})=>({rollbackVerified:true,snapshot:snapshot(history.length),baselineDigest,stateDigest:stateDigest(history.length),base:{version:"leer-2026-12-21.1",digest:"f".repeat(64)}}),
    applySequence:async({history,stepId,capturedAt,raw:answer})=>{
      const i=history.length;
      assert.equal(answer,raw);assert.equal(Date.parse(capturedAt),Date.parse("2026-06-01T06:00:00Z")+i*300000);
      return {applicationVerified:true,rollbackVerified:true,snapshot:snapshot(i+1),baselineDigest,stateDigest:stateDigest(i+1),base:{version:"leer-2026-12-21.1",digest:"f".repeat(64)},
        acceptedStep:{stepId,capturedAt,raw:answer,activeRoles:["S2"],stateDigest:stateDigest(i+1)}};
    }
  });
  const provider=(limit=defaultChatbotBehavior.promptMaxProtocol)=>createExerciseProvider({probe,resolveScope:async()=>scope,loadTemplates:async()=>templates,
    loadTaskConfig:async()=>({numCtx:4096,maxTokens:500,temperature:.1}),
    readBehavior:async()=>({rows:[{settings:{...defaultChatbotBehavior,promptMaxProtocol:limit}}]})});
  const f=await fixture(t,provider());
  const plan=cases.map((fixture,i)=>({...sequenceItem(f.item,i),fixture}));
  assert.throws(()=>exerciseTime({item:plan[1],fixture:cases[0]}),/Übungsschritt/);
  const state={plan,status:"queued",nextIndex:0},rows=[];
  const repository={load:async()=>state,start:async()=>{state.status="running";},
    checkpoint:async(_id,index,result)=>{assert.equal(index,rows.length);rows.push(structuredClone(result));state.nextIndex++;},
    checkpointAt:async(_id,i)=>structuredClone(rows[i]),finish:async(_id,status)=>{state.status=status;},
    markRecovery:async()=>assert.fail("unerwartete Recovery")};
  Object.assign(f.lease,{operationId:"exercise",release:async()=>{},requireRecovery:()=>{}});
  const common={runId:"exercise",repository,guard:{acquire:async()=>f.lease}};
  assert.deepEqual(await executeBenchmark({...common,adapter:f.adapter,pauseRequested:({nextIndex})=>nextIndex===50}),
    {status:"paused",nextIndex:50});
  assert.equal(f.events.filter(value=>value==="unload").length,1);
  await assert.rejects(provider(1).prepareSequenceCase({item:plan[50],fixture:cases[50],model:f.item.model,
    lease:f.lease,previousContext:rows[49].sequenceCheckpoint.context}),/Kontextgrenzen/);
  const adapter=createBenchmarkProcessAdapter({...provider(),resolveServerUrl:async()=>f.baseUrl,prepareCase:async()=>assert.fail()});
  assert.deepEqual(await executeBenchmark({...common,adapter}),{status:"completed",nextIndex:100});
  const chats=f.requests.filter(r=>r.path==="/api/chat"&&r.body.messages?.length);
  assert.equal(chats.length,100);
  assert.equal(f.events.filter(value=>value==="unload").length,2);
  for(const [i,{body}] of chats.entries()){
    const user=body.messages.find(m=>m.role==="user").content;
    assert.ok(user.includes(cases[i].prompt));
    assert.ok(user.includes("Lagebild prüfen"));
    assert.doesNotMatch(user,/PRIVATE_/);
    assert.ok(!user.includes(cases[(i+1)%100].prompt));
    assert.ok(!user.includes("PRIVATE_UUID")&&!user.includes(cases[i].criterion));
    if(i)assert.ok(user.includes('"id":'+i+',"information":"Stand '+i+'"'));
    assert.equal(rows[i].sequenceCheckpoint.context.history.length,i+1);
    assert.equal(rows[i].modelContextSha256,createHash("sha256").update(JSON.stringify(body.messages)).digest("hex"));
    // Core attests the fictional starting state of every step (3.3).
    assert.equal(rows[i].baseVersion,"leer-2026-12-21.1");assert.equal(rows[i].baseDigest,"f".repeat(64));
  }
  assert.equal(f.loaded(),false);
});

test("Worker measures streamed content over HTTP before complete Core application",async t=>{
  const f=await fixture(t,{streamReply:true});
  try{
    const result=await f.adapter.execute(f.item,{lease:f.lease});
    assert.equal(result.raw,raw);
    assert.ok(Number.isFinite(result.ttftMs)&&result.ttftMs>=0&&result.ttftMs<=result.wallMs);
    assert.equal(result.evaluation.rollbackVerified,true);
  }finally{await f.adapter.cleanup({lease:f.lease});}
  assert.deepEqual(f.events,["generate","core-probe","unload"]);
});

test("Übungsmanager verbindet konfigurierte Planung, Sperre, Worker, Pause und Fortsetzung",async t=>{
  const {createExerciseManager}=await import("../exerciseManager.mjs");
  const {defaultChatbotBehavior}=await import("../../../server/utils/chatbotBehaviorConfig.mjs");
  const {readFile}=await import("node:fs/promises");
  const f=await fixture(t,{streamReply:true});
  const scope={id:"test",generation:"one"},snapshot={scope,readOnlyTasks:[],roles:{active:[]},validationContext:emptyValidation(),
    board:{columns:{}},protocol:[]},baselineDigest="b".repeat(64),stateDigest="c".repeat(64);
  let held=false,releases=0,run,manager;
  const rows=[];
  const probe=Object.assign(()=>assert.fail(),{
    captureSequence:async()=>({rollbackVerified:true,snapshot,baselineDigest,stateDigest,base:{version:"leer-2026-12-21.1",digest:"f".repeat(64)}}),
    applySequence:async({stepId,capturedAt,raw,history})=>{
      assert.equal(held,true);assert.equal(history.length,rows.length);
      return {applicationVerified:true,rollbackVerified:true,snapshot,baselineDigest,stateDigest,base:{version:"leer-2026-12-21.1",digest:"f".repeat(64)},
        acceptedStep:{stepId,capturedAt,raw,activeRoles:[],stateDigest}};
    }
  });
  const repository={settings:async()=>({enabled:true}),listCustomCases:async()=>[],
    create:async data=>{run={...data,status:"queued",nextIndex:0};},
    load:async()=>{assert.equal(held,true);return structuredClone(run);},
    start:async()=>{run.status="running";},finish:async(_,status)=>{run.status=status;},
    checkpointAt:async(_,index)=>structuredClone(rows[index]),
    checkpoint:async(runId,index,result)=>{
      assert.equal(held,true);assert.equal(index,rows.length);rows.push(structuredClone(result));run.nextIndex++;
      if(index===24)await manager.pause({actor:"admin",runId});
    },markRecovery:async()=>{run.status="recovery";}};
  const maintenance={status:()=>held?{id:run.id}:null,acquire:async({id})=>{
    assert.equal(held,false);held=true;
    return {operationId:id,assertExclusive:async()=>assert.equal(held,true),
      release:async()=>{assert.equal(f.loaded(),false);held=false;releases++;},requireRecovery:()=>{}};
  }};
  const make=()=>createExerciseManager({repository,maintenance,authorize:async a=>a==="admin",
    loadConfiguration:async()=>({tasks:{operations:{model:name,server:"local",timeout:10000}}}),
    localBaseUrl:f.baseUrl,probe,resolveScope:async()=>scope,
    loadTemplates:async()=>JSON.parse(await readFile(new URL("../../../server/db/seeds/prompt-templates.json",import.meta.url))),
    readBehavior:async()=>({rows:[{settings:defaultChatbotBehavior}]})});
  manager=make();
  const request={mode:"long",tasks:["operations"]};
  await assert.rejects(manager.prepare({actor:"user",request}),{status:403});
  await assert.rejects(manager.prepare({actor:"admin",request:{...request,mode:"full",tasks:["start","operations"]}}),{status:409});
  assert.equal(f.requests.length,0);
  const {runId,total}=await manager.prepare({actor:"admin",request});
  assert.equal(total,100);
  const control={actor:"admin",runId};
  const original=run.plan[99].fixture.prompt;
  run.plan[99].fixture.prompt="verändert";
  await manager.start(control);
  assert.equal((await manager.settle()).phase,"failed");assert.equal(run.status,"queued");
  assert.equal(f.events.length,0);run.plan[99].fixture.prompt=original;
  const fingerprint=run.plan[99].model.serverFingerprint;
  delete run.plan[99].model.serverFingerprint;
  await manager.start(control);
  assert.equal((await manager.settle()).phase,"failed");assert.equal(run.status,"queued");
  assert.equal(f.events.length,0);run.plan[99].model.serverFingerprint=fingerprint;
  for(const phase of ["paused","completed"]){
    manager=make();await manager.start(control);
    const status=await manager.settle();
    assert.equal(status.phase,phase,status.error);assert.equal(held,false);
    assert.equal(run.nextIndex,phase==="paused"?25:100);
  }
  assert.equal(releases,4);assert.equal(rows.length,100);
  assert.ok(rows.every(row=>row.evaluation.rollbackVerified&&Number.isFinite(row.ttftMs)));
  assert.equal(f.events.filter(value=>value==="unload").length,2);
});

test("ScenarioPack prüft alle Standardfälle getrennt und übergibt nur vollständige Protokollantworten",async t=>{
  const {createExperimentalProvider}=await import("../experimentalProvider.mjs");
  const {standardCases}=await import("../catalog.mjs");
  const {readFile}=await import("node:fs/promises");
  const cases=standardCases.filter(f=>f.context?.phase==="experimental");
  assert.equal(cases.length,21);
  const scope={id:"PRIVATE_SCOPE",generation:null};
  const entry={information:"Übung",infoTyp:"Info",anvon:"POL",richtung:"ein"};
  const response=(entries,other={})=>JSON.stringify({operations:{protokoll:{create:entries}},...other});
  let answer=response([entry]),calls=0;
  const f=await fixture(t,{reply:()=>answer});
  f.lease.operationId="test";
  const probe=Object.assign(async({phase,context,raw})=>{
    assert.equal(phase,"experimental");assert.equal(context.protocolLimit,1);
    assert.deepEqual(context.activeRoles,["S4"]);assert.equal(raw,response([entry]));
    calls++;return {applicationVerified:true,rollbackVerified:true,base:{version:"leer-2026-12-21.1",digest:"f".repeat(64)}};
  },{capture:async()=>({rollbackVerified:true,snapshot:{scope,roles:{active:["S4"]},protocol:[{information:"PRIVATE_RAW"}]},base:{version:"leer-2026-12-21.1",digest:"f".repeat(64)}})});
  const experimentalProvider=createExperimentalProvider({probe,resolveScope:async()=>scope,
    loadLimits:async()=>({min:1,max:1}),loadTaskConfig:async()=>({numCtx:4096,maxTokens:400,temperature:.1}),
    loadTemplates:async()=>JSON.parse(await readFile(new URL("../../../server/db/seeds/prompt-templates.json",import.meta.url)))});
  const adapter=createBenchmarkProcessAdapter({experimentalProvider,resolveServerUrl:async()=>f.baseUrl,
    prepareCase:async()=>assert.fail("falscher Promptpfad")});
  try{
    const item={...f.item,index:0,fixture:cases[1]};
    await assert.rejects(f.adapter.execute(item,{lease:f.lease}),/Experimenteller/);
    for(const [index,fixture] of cases.entries()){
      const result=await adapter.execute({...item,index,fixture},{lease:f.lease});
      assert.equal(result.simulationPhase,"experimental");
      assert.equal(result.evaluation.applicationVerified,true);
      assert.deepEqual([result.baseVersion,result.baseDigest],["leer-2026-12-21.1","f".repeat(64)]);
      const chat=f.requests.findLast(r=>r.path==="/api/chat").body;
      assert.match(chat.messages[1].content,/WORLD_NOW:/);
      assert.ok(chat.messages[1].content.includes(fixture.prompt));
      assert.doesNotMatch(JSON.stringify(chat),/PRIVATE_/);
      assert.equal(chat.format.properties.operations.properties.board,undefined);
    }
    for(answer of [raw,response([{...entry,anvon:"S4"}]),response([{...entry,anvon:"S1"}]),
      response([{...entry,bezugNr:1}]),response([entry],{user_effects:[{}]}),response([]),response([entry,entry])]){
      const result=await adapter.execute(item,{lease:f.lease});
      assert.equal(result.evaluation.applicationVerified,false);
    }
    assert.equal(calls,21);
  }finally{await adapter.cleanup({lease:f.lease});}
});

test("Stabschat, Zusammenfassung, Lagefragen und Lageanalyse verwenden vollständige Standardfälle und ESAS-Parameter ohne Core-Schreibprobe",async t=>{
  const {createExerciseManager}=await import("../exerciseManager.mjs");
  const {readFile}=await import("node:fs/promises");
  const {standardCases}=await import("../catalog.mjs");
  const f=await fixture(t,{reply:"Synthetische Antwort"});
  const templates=JSON.parse(await readFile(new URL("../../../server/db/seeds/prompt-templates.json",import.meta.url)));
  const probe=Object.assign(assert.fail,{captureSequence:assert.fail,applySequence:assert.fail});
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
    localBaseUrl:f.baseUrl,probe,resolveScope:assert.fail,loadTemplates:async()=>templates,readBehavior:assert.fail,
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
    localBaseUrl:f.baseUrl,probe:Object.assign(assert.fail,{captureSequence:assert.fail,applySequence:assert.fail}),resolveScope:assert.fail,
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
