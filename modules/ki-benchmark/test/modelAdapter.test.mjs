import test from 'node:test';
import assert from 'node:assert/strict';
import {createConfiguredModelAdapter} from '../modelAdapter.mjs';
import {candidateProfiles} from '../profiles.mjs';
import {BenchmarkFailure} from '../failureCatalog.mjs';
function fixture({digest='sha1',prepare,applySimulationProbe,...retry}={}){
  const events=[];
  const makeClient=(server,name,hash)=>({
    assertExclusiveModel:async()=>true,
    inventory:async()=>({version:'test',models:[{name,digest:hash,quantization:'Q4'}]}),
    generate:async args=>{events.push('generate:'+server+':'+args.model);return {raw:JSON.stringify({operations:{board:{createIncidentSites:[],updateIncidentSites:[]},protokoll:{create:[]}}}),done:true};},
    unload:async name=>events.push('unload:'+server+':'+name)
  });
  const a=makeClient('a','model',digest),b=makeClient('b','second','sha2');
  const adapter=createConfiguredModelAdapter({resolveServer:async id=>({a,b})[id],
    ...retry,applySimulationProbe,prepareCase:prepare??(async()=>({messages:[{role:'system',content:'ESAS-Test'}],options:{temperature:.02},profileId:'baseline',promptVersion:'p1'}))});
  const lease={assertExclusive:async()=>{}};
  const item={fixture:{id:'operations-1',task:'operations',version:'v1'},model:{name:'model',digest:'sha1',serverId:'a'},repetition:0};
  return {events,adapter,lease,item,a,b};
}
test('checks selected digest and produces comparable evaluation identity',async()=>{
  const f=fixture();
  const result=await f.adapter.execute(f.item,{lease:f.lease});
  assert.equal(result.modelDigest,'sha1');assert.equal(result.catalogVersion,'v1');
  assert.match(result.profileId,/^[0-9a-f]{64}$/);assert.equal(result.profileLabel,'baseline');assert.equal(result.promptVersion,'p1');
  assert.equal(result.ollamaVersion,'test');assert.equal(result.quantization,'Q4');
  assert.equal(result.evaluation.finalSchemaValid,true);
  await f.adapter.cleanup({lease:f.lease});
  assert.deepEqual(f.events,['generate:a:model','unload:a:model']);
});
test('wrong model digest never invokes generation or unload',async()=>{
  const f=fixture({digest:'changed'});
  await assert.rejects(f.adapter.execute(f.item,{lease:f.lease}),/Modell-Digest/);
  await f.adapter.cleanup({lease:f.lease});
  assert.deepEqual(f.events,[]);
});
test('model switches unload previous model before next generation',async()=>{
  const f=fixture();
  await f.adapter.execute(f.item,{lease:f.lease});
  await f.adapter.execute({...f.item,model:{name:'second',digest:'sha2',serverId:'b'}},{lease:f.lease});
  await f.adapter.cleanup({lease:f.lease});
  assert.deepEqual(f.events,['generate:a:model','unload:a:model','generate:b:second','unload:b:second']);
});
test('a failed generation is also cleaned up under the lease',async()=>{
  const f=fixture();
  f.a.generate=async()=>{f.events.push('generation failed');throw Error('timeout');};
  await assert.rejects(f.adapter.execute(f.item,{lease:f.lease}),/timeout/);
  await f.adapter.cleanup({lease:f.lease});
  assert.deepEqual(f.events,['generation failed','unload:a:model']);
});
test('no fabricated OCR, RAG, or prompt fallback',async()=>{
  const f=fixture({prepare:async()=>({messages:[],options:{},profileId:'baseline',promptVersion:'p1'})});
  await assert.rejects(f.adapter.execute({...f.item,fixture:{...f.item.fixture,task:'scan'}},{lease:f.lease}),/Bildreferenz/);
  await assert.rejects(f.adapter.execute(f.item,{lease:f.lease}),/Testinput/);
  assert.deepEqual(f.events,[]);
});
test('simulation uses the production structured contract and rejects any lost lease',async()=>{
  const f=fixture();
  let body;
  f.a.generate=async args=>{body=args;return {raw:'{}',done:true};};
  const r=await f.adapter.execute(f.item,{lease:f.lease});
  assert.equal(body.format.additionalProperties,false);
  assert.equal(r.evaluation.finalSchemaValid,false);
  await assert.rejects(f.adapter.cleanup({lease:{assertExclusive:async()=>{throw Error('lease lost');}}}),/lease lost/);
  assert.deepEqual(f.events,[]);
});

const preparedCase=async()=>({messages:[{role:"system",content:"ESAS"}],options:{},profileId:"p",promptVersion:"p1",applicationContext:{scope:{id:"scope",generation:null},context:{stepId:"step"}}});
test("only complete validated responses reach the rollback-only Core probe",async()=>{
  let calls=0;
  const f=fixture({prepare:preparedCase,applySimulationProbe:async args=>{
    calls++;assert.equal(args.phase,"operations");assert.equal(args.scope.id,"scope");
    return {applicationVerified:true,rollbackVerified:true,applied:{board:{appliedCount:0},protokoll:{appliedCount:0}}};
  }});
  const result=await f.adapter.execute(f.item,{lease:f.lease});
  assert.equal(result.evaluation.applicationVerified,true);
  assert.equal(result.evaluation.rollbackVerified,true);
  f.a.generate=async()=>({raw:"{}",done:true});
  assert.equal((await f.adapter.execute(f.item,{lease:f.lease})).evaluation.applicationVerified,false);
  assert.equal(calls,1);
});
test("known application rejection is recorded but unconfirmed rollback aborts",async()=>{
  const domainError=Object.assign(Error("stale"),{status:409});
  let error=domainError;
  const f=fixture({prepare:preparedCase,applySimulationProbe:async()=>{throw error;}});
  const r=await f.adapter.execute(f.item,{lease:f.lease});
  assert.equal(r.evaluation.applicationVerified,false);
  assert.equal(r.evaluation.applicationError,"stale");
  error=Object.assign(Error("unknown rollback"),{code:"EINFO_ROLLBACK_UNCONFIRMED",status:503});
  await assert.rejects(f.adapter.execute(f.item,{lease:f.lease}),{code:"EINFO_ROLLBACK_UNCONFIRMED"});
});
test("no application proof can be acquired without the authoritative scope",async()=>{
  const f=fixture({applySimulationProbe:async()=>assert.fail("unexpected probe")});
  await assert.rejects(f.adapter.execute(f.item,{lease:f.lease}),/Anwendungskontext/);
  assert.deepEqual(f.events,[]);
});

test("adapter reports measured loaded allocation and cold/warm status, not GPU utilization",async()=>{
  const f=fixture();let calls=0;
  f.a.modelResidency=async()=>++calls===1?{loaded:false}:{loaded:true,residentModelBytes:600,residentVramBytes:400,residentContextLength:4096};
  const r=await f.adapter.execute(f.item,{lease:f.lease});
  assert.equal(r.warmModel,false);assert.equal(r.residentVramBytes,400);assert.equal(r.residentContextLength,4096);
  f.a.modelResidency=async()=>{throw Error("unavailable");};
  const unavailable=await f.adapter.execute(f.item,{lease:f.lease});
  assert.equal(unavailable.warmModel,null);assert.equal(unavailable.residentVramBytes,null);
  f.a.modelResidency=async()=>{throw Object.assign(Error("digest mismatch"),{code:"BENCHMARK_MODEL_RESIDENCY_MISMATCH"});};
  await assert.rejects(f.adapter.execute(f.item,{lease:f.lease}),{code:"BENCHMARK_MODEL_RESIDENCY_MISMATCH"});
});

test("unknown application proof failures are explicitly marked as recovery failures",async()=>{
  for(const applySimulationProbe of [async()=>({applicationVerified:true,rollbackVerified:false}),async()=>{throw Error("transport lost");}]){
    const f=fixture({prepare:preparedCase,applySimulationProbe});
    await assert.rejects(f.adapter.execute(f.item,{lease:f.lease}),{code:"BENCHMARK_APPLICATION_UNCONFIRMED"});
  }
});
test("model exclusivity is mandatory before generation; unload must be proved",async()=>{
  const f=fixture();
  f.a.assertExclusiveModel=async()=>{throw Error("other model loaded");};
  await assert.rejects(f.adapter.execute(f.item,{lease:f.lease}),/other model loaded/);
  assert.deepEqual(f.events,[]);
  f.a.assertExclusiveModel=async(_name,_digest,_signal,{unloaded=false}={})=>{
    if(unloaded)throw Object.assign(Error("model remains loaded"),{code:"BENCHMARK_MODEL_UNCONFIRMED"});
  };
  await f.adapter.execute(f.item,{lease:f.lease});
  await assert.rejects(f.adapter.cleanup({lease:f.lease}),{code:"BENCHMARK_MODEL_UNCONFIRMED"});
  assert.deepEqual(f.events,["generate:a:model","unload:a:model"]);
});

test("profile changes unload the same physical model and verify the actual options before inference",async()=>{
  const [baseline,variant]=candidateProfiles("operations",{temperature:.02},{temperature:[.1],contexts:[],baselineThink:false});
  const f=fixture({prepare:async({model})=>({messages:[{role:"system",content:"ESAS"}],options:model.profile.options,
    think:model.profile.think,profileId:model.profile.label,promptVersion:"p1"})});
  const first={...f.item,model:{...f.item.model,profile:baseline}};
  const second={...f.item,model:{...f.item.model,profile:variant}};
  const requests=[];
  const generate=f.a.generate;
  f.a.generate=async args=>{requests.push(args);return generate(args);};
  assert.equal((await f.adapter.execute(first,{lease:f.lease})).profileId,baseline.id);
  assert.equal((await f.adapter.execute(second,{lease:f.lease})).profileId,variant.id);
  await f.adapter.cleanup({lease:f.lease});
  assert.deepEqual(f.events,["generate:a:model","unload:a:model","generate:a:model","unload:a:model"]);
  assert.deepEqual(requests.map(args=>[args.options.temperature,args.think]),[[.02,false],[.1,false]]);
  const ignored=fixture();
  await assert.rejects(ignored.adapter.execute(second,{lease:ignored.lease}),/nicht mit dem Testplan/);
  assert.deepEqual(ignored.events,[]);
});

test("planned server identity and Ollama version must still match before any generation",async()=>{
  const f=fixture();
  f.a.serverFingerprint="origin-a";
  f.a.describeModel=async()=>({capabilities:["completion"]});
  const item={...f.item,model:{...f.item.model,serverFingerprint:"origin-a",ollamaVersion:"test",timeoutMs:12345}};
  const generate=f.a.generate;
  let timeout;
  f.a.generate=async args=>{timeout=args.timeout;return generate(args);};
  await f.adapter.execute(item,{lease:f.lease});
  assert.equal(timeout,12345);
  f.a.serverFingerprint="origin-b";
  await assert.rejects(f.adapter.execute(item,{lease:f.lease}),/Server wurde seit der Planung geändert/);
  f.a.serverFingerprint="origin-a";
  f.a.inventory=async()=>({version:"changed",models:[{name:"model",digest:"sha1"}]});
  await assert.rejects(f.adapter.execute(item,{lease:f.lease}),/Ollama-Version stimmt nicht/);
  assert.deepEqual(f.events,["generate:a:model"]);
});

test("fremde Modelle werden einmal je Server vor dem ersten eigenen Aufruf entladen, später geladene brechen ab",async()=>{
  const f=fixture();
  let resident=["gemma4:26b","bge-m3"],unloads=0;
  const foreign=()=>{if(resident.length)throw Object.assign(Error("Fremdes oder abweichendes Modell auf dem Benchmark-Server geladen"),{code:"BENCHMARK_MODEL_UNCONFIRMED"});};
  f.a.serverFingerprint="nuc";
  f.a.assertExclusiveModel=async()=>foreign();
  f.a.unloadAll=async()=>{unloads++;resident=[];};
  await f.adapter.execute(f.item,{lease:f.lease});
  assert.equal(unloads,1);
  assert.deepEqual(f.events,["generate:a:model"]);
  // Someone loads a model during the run: no second automatic unload.
  resident=["gemma4:26b"];
  await assert.rejects(f.adapter.execute(f.item,{lease:f.lease}),{code:"BENCHMARK_MODEL_UNCONFIRMED"});
  assert.equal(unloads,1);
  // A failed unload keeps the confirmed "not exclusive" rejection.
  const g=fixture();
  g.a.assertExclusiveModel=async()=>{throw Object.assign(Error("Fremdes Modell"),{code:"BENCHMARK_MODEL_UNCONFIRMED"});};
  g.a.unloadAll=async()=>{throw Object.assign(Error("Geladene Modelle konnten nicht entladen werden"),{code:"BENCHMARK_MODEL_UNCONFIRMED"});};
  await assert.rejects(g.adapter.execute(g.item,{lease:g.lease}),{code:"BENCHMARK_MODEL_NOT_EXCLUSIVE"});
  assert.deepEqual(g.events,[]);
});

test("ein anfangs leerer Server gilt ebenfalls als geprüft: A→B→A mit fremdem Modell bricht ab (Codex)",async()=>{
  const f=fixture();
  const resident={a:[],b:[]};
  let unloads=0;
  for(const [name,client] of [["a",f.a],["b",f.b]]){
    client.serverFingerprint=name;
    client.assertExclusiveModel=async(_m,_d,_s,{unloaded=false}={})=>{
      if(!unloaded&&resident[name].length)throw Object.assign(Error("Fremdes Modell"),{code:"BENCHMARK_MODEL_UNCONFIRMED"});
    };
    client.unloadAll=async()=>{unloads++;resident[name]=[];};
  }
  await f.adapter.execute(f.item,{lease:f.lease});
  await f.adapter.execute({...f.item,model:{name:"second",digest:"sha2",serverId:"b"}},{lease:f.lease});
  resident.a=["fremd"];
  await assert.rejects(f.adapter.execute(f.item,{lease:f.lease}),{code:"BENCHMARK_MODEL_NOT_EXCLUSIVE"});
  assert.equal(unloads,0);
});

test("Ladefehler oder kurzer Ausfall: Modell entladen, auf den Server warten, Fall genau einmal wiederholen",async()=>{
  for(const code of ["MODEL_LOAD_FAILED","OLLAMA_UNREACHABLE"]){
    const f=fixture({retryWaitMs:1,retryLimitMs:2000}),answer=f.a.generate,inventory=f.a.inventory;
    let resident=true,calls=0,down=2;
    f.a.assertExclusiveModel=async()=>resident;
    f.a.modelResidency=async()=>({loaded:resident});
    f.a.unload=async name=>{resident=false;f.events.push("unload:"+name);};
    f.a.generate=async args=>{
      if(++calls===1){
        f.a.inventory=async()=>{if(down-->0)throw new BenchmarkFailure("OLLAMA_UNREACHABLE");return inventory();};
        throw new BenchmarkFailure(code);
      }
      resident=true;return answer(args);
    };
    const result=await f.adapter.execute(f.item,{lease:f.lease});
    assert.equal(calls,2);assert.ok(result.loadRetryMs>0);
    // The model was resident before the failure, the measured retry starts cold.
    assert.equal(result.warmModel,false);
    assert.deepEqual(f.events,["unload:model","generate:a:model"]);
    // The next case has its own attempt and no retry mark.
    const next=await f.adapter.execute(f.item,{lease:f.lease});
    assert.equal(next.loadRetryMs,undefined);assert.equal(next.warmModel,true);
  }
});
test("Wiederholung endet mit dem ursprünglichen Grund: zweiter Fehler, fremdes Modell, Server bleibt aus, Abbruch",async()=>{
  const run=async(change,signal)=>{
    const f=fixture({retryWaitMs:1,retryLimitMs:20});let calls=0;
    f.a.assertExclusiveModel=async()=>false;
    f.a.generate=async()=>{calls++;change?.(f);throw new BenchmarkFailure("MODEL_LOAD_FAILED");};
    let error;try{await f.adapter.execute(f.item,{lease:f.lease,signal});}catch(e){error=e;}
    return {error,calls};
  };
  let r=await run();assert.equal(r.error.failureCode,"MODEL_LOAD_FAILED");assert.equal(r.calls,2);
  r=await run(f=>{f.a.assertExclusiveModel=async()=>{throw new BenchmarkFailure("FOREIGN_MODEL");};});
  assert.equal(r.error.failureCode,"MODEL_LOAD_FAILED");assert.equal(r.calls,1);
  r=await run(f=>{f.a.inventory=async()=>{throw new BenchmarkFailure("OLLAMA_UNREACHABLE");};});
  assert.equal(r.error.failureCode,"MODEL_LOAD_FAILED");assert.equal(r.calls,1);
  const stop=new AbortController();
  r=await run(()=>stop.abort(Error("Stopp")),stop.signal);
  assert.match(r.error.message,/Stopp/);assert.equal(r.calls,1);
});
