import {evaluateCase} from "../evaluate.mjs";
import test from 'node:test';
import assert from 'node:assert/strict';
import {createOllamaAdapter} from '../ollama.mjs';
import {candidateProfiles,profileFingerprint,resolvePlannedProfile} from '../profiles.mjs';
test('Ollama measures returned counters and reports unsupported resources as null',async()=>{
  let body;
  const adapter=createOllamaAdapter({baseUrl:'http://localhost:11434',fetchImpl:async(_,opts)=>{
    body=JSON.parse(opts.body);
    return {ok:true,json:async()=>({message:{content:'{}'},done:true,eval_duration:2e9,eval_count:10,load_duration:1e9})};
  }});
  const result=await adapter.generate({model:'test',messages:[],format:{type:'object'},think:false});
  assert.equal(result.tokensPerSecond,5);assert.equal(result.loadMs,1000);assert.equal(result.vram,null);assert.equal(body.think,false);
  assert.deepEqual(body.format,{type:'object'});
});
test('parameter sweep varies only one dimension without changing baseline',()=>{
  const base={temperature:.02,num_ctx:12288,top_p:.92};
  const profiles=candidateProfiles('analysis',base);
  assert.equal(profiles[0].options.temperature,.02);
  assert.ok(profiles.slice(1).every(p=>Object.keys(base).filter(k=>base[k]!==p.options[k]).length===1));
  assert.deepEqual(base,{temperature:.02,num_ctx:12288,top_p:.92});
});

test('stable profile fingerprints include actual parameters, task and thinking',()=>{
  const base={temperature:.02,num_ctx:12288,top_p:.92};
  assert.equal(profileFingerprint('analysis',base,false),profileFingerprint('analysis',{top_p:.92,num_ctx:12288,temperature:.02},false));
  assert.notEqual(profileFingerprint('analysis',base,false),profileFingerprint('analysis',{...base,temperature:.1},false));
  assert.notEqual(profileFingerprint('analysis',base,false),profileFingerprint('analysis',base,true));
  assert.notEqual(profileFingerprint('analysis',base,false),profileFingerprint('chat',base,false));
});
test('explicit hardware and sampling variants are one-factor and bounded',()=>{
  const baseline={temperature:.02,num_ctx:12288,num_gpu:-1,num_predict:4000,top_p:.92,top_k:50,repeat_penalty:1.15};
  const profiles=candidateProfiles('analysis',baseline,{baselineThink:false,temperature:[],contexts:[],gpuLayers:[-1,10],maxTokens:[2000],topP:[.8],topK:[30],repeatPenalty:[1.1],thinking:[false,true]});
  assert.equal(profiles.length,7);
  for(const profile of profiles.slice(1)){
    const changes=Object.keys(baseline).filter(k=>baseline[k]!==profile.options[k]).length+Number(profile.think!==false);
    assert.equal(changes,1);
  }
  assert.equal(new Set(profiles.map(profile=>profile.id)).size,profiles.length);
  assert.throws(()=>candidateProfiles('analysis',baseline,{gpuLayers:[-2]}),/Ungültige/);
  assert.throws(()=>candidateProfiles('analysis',baseline,{topP:[2]}),/Ungültige/);
});

test("Ollama resident allocation is sampled from /api/ps and exact digest, never inferred",async()=>{
  let models=[{name:"test",digest:"sha",size:5000,size_vram:3000,context_length:8192}];
  const adapter=createOllamaAdapter({baseUrl:"http://localhost:11434",fetchImpl:async(url,opts)=>{
    assert.equal(url.pathname,"/api/ps");assert.equal(opts.method,"GET");
    return {ok:true,json:async()=>({models})};
  }});
  assert.deepEqual(await adapter.modelResidency("test","sha"),{loaded:true,residentModelBytes:5000,residentVramBytes:3000,residentContextLength:8192});
  await assert.rejects(adapter.modelResidency("test","changed"),{code:"BENCHMARK_MODEL_RESIDENCY_MISMATCH"});
  models=[];assert.deepEqual(await adapter.modelResidency("test","sha"),{loaded:false,residentModelBytes:null,residentVramBytes:null,residentContextLength:null});
});

test("exclusive model proof rejects other models, malformed status and incomplete unload",async()=>{
  let models=[];
  const adapter=createOllamaAdapter({baseUrl:"http://localhost:11434",fetchImpl:async(url,opts)=>{
    assert.equal(url.pathname,"/api/ps");assert.equal(opts.redirect,"error");
    return {ok:true,json:async()=>({models})};
  }});
  assert.equal(await adapter.assertExclusiveModel("test","sha"),false);
  models=[{model:"test",digest:"sha"}];assert.equal(await adapter.assertExclusiveModel("test","sha"),true);
  await assert.rejects(adapter.assertExclusiveModel("test","sha",undefined,{unloaded:true}),{code:"BENCHMARK_MODEL_UNCONFIRMED"});
  models.push({name:"foreign",digest:"f"});await assert.rejects(adapter.assertExclusiveModel("test","sha"),{code:"BENCHMARK_MODEL_UNCONFIRMED"});
  models=[{name:"test"}];await assert.rejects(adapter.assertExclusiveModel("test","sha"),/Speicherstatus/);
  models=[];assert.equal(await adapter.assertExclusiveModel("test","sha",undefined,{unloaded:true}),false);
});

test("planned profile verifies baseline and one-factor identity without changing fixed options",()=>{
  const base={temperature:.02,num_ctx:12288,num_predict:4000,seed:77,stop:["end"],num_gpu:undefined};
  const profiles=candidateProfiles("analysis",base,{temperature:[.1],contexts:[],baselineThink:false,thinking:[true]});
  const [baseline,variant,thinking]=JSON.parse(JSON.stringify(profiles));
  assert.equal(resolvePlannedProfile("analysis",base,variant).options.temperature,.1);
  assert.equal(resolvePlannedProfile("analysis",base,thinking).think,true);
  assert.equal(resolvePlannedProfile("analysis",base,baseline).options.seed,77);
  assert.equal(base.temperature,.02);
  assert.throws(()=>resolvePlannedProfile("analysis",{...base,num_predict:2000},variant),/seit der Planung geändert/);
  assert.throws(()=>resolvePlannedProfile("chat",base,variant),/Parameterprofil/);
  const tampered={...variant,options:{...variant.options,seed:88}};
  assert.throws(()=>resolvePlannedProfile("analysis",base,tampered),/Parameterprofil/);
  tampered.id=profileFingerprint("analysis",tampered.options,tampered.think);
  assert.throws(()=>resolvePlannedProfile("analysis",base,tampered),/mehr als eine Dimension/);
  const other={...baseline,options:{...baseline.options,seed:88}};
  other.id=profileFingerprint("analysis",other.options,other.think);
  assert.throws(()=>resolvePlannedProfile("analysis",base,other),/Unzulässige Änderung/);
  const invalid={...baseline,options:{...baseline.options,num_ctx:-1}};
  invalid.id=profileFingerprint("analysis",invalid.options,invalid.think);
  assert.throws(()=>resolvePlannedProfile("analysis",base,invalid),/Unzulässige Änderung/);
});

test("Ollama model descriptions and inventory require actual advertised capabilities",async()=>{
  const requests=[];
  const adapter=createOllamaAdapter({baseUrl:"http://localhost:11434",fetchImpl:async(url,options)=>{
    requests.push([url.pathname,options.method,options.body,options.redirect]);
    const response=url.pathname==="/api/show"?{capabilities:["completion","vision","thinking"],thinking:{values:[true,false]}}:
      url.pathname==="/api/version"?{version:"test"}:{models:[{name:"model",digest:"sha"}]};
    return {ok:true,json:async()=>response};
  }});
  assert.deepEqual(await adapter.describeModel("model"),{capabilities:["completion","vision","thinking"],thinkingValues:[true,false]});
  const detailed=createOllamaAdapter({baseUrl:"http://localhost:11434",fetchImpl:async()=>({ok:true,json:async()=>({capabilities:["completion"],
    parameters:'presence_penalty               1.5\nstop                           "<|im_end|>"\nstop                           "ENDE"\ntop_k                          20',details:{family:"qwen35",parameter_size:"9B"}})})});
  assert.deepEqual(await detailed.describeModel("model"),{capabilities:["completion"],thinkingValues:null,
    modelDefaults:{presence_penalty:1.5,stop:["<|im_end|>","ENDE"],top_k:20},details:{family:"qwen35",parameterSize:"9B"}});
  assert.equal((await adapter.inventory()).version,"test");
  assert.deepEqual(requests[0],["/api/show","POST",JSON.stringify({model:"model"}),"error"]);
  assert.match(adapter.serverFingerprint,/^[a-f0-9]{64}$/);
  const old=createOllamaAdapter({baseUrl:"http://localhost:11434",fetchImpl:async()=>({ok:true,json:async()=>({})})});
  await assert.rejects(old.describeModel("model"),/Modellfähigkeiten nicht bestätigt/);
  await assert.rejects(old.inventory(),/Modellinventar/);
});

test("local benchmark rejects Ollama Cloud endpoints, cloud tags and remote aliases",async()=>{
  assert.throws(()=>createOllamaAdapter({baseUrl:"https://ollama.com"}),/Cloud/);
  const calls=[];
  const adapter=createOllamaAdapter({baseUrl:"http://localhost:11434",fetchImpl:async(url,options)=>{
    calls.push(url.pathname);
    const data=url.pathname==="/api/version"?{version:"test"}:url.pathname==="/api/tags"?{models:[
      {name:"local:latest",digest:"one"},{name:"model:cloud",digest:"two"},
      {name:"alias",digest:"three",remote_host:"https://ollama.com"}
    ]}:{capabilities:["completion"],remote_model:"external"};
    return {ok:true,json:async()=>data};
  }});
  assert.deepEqual((await adapter.inventory()).models.map(model=>model.name),["local:latest"]);
  await assert.rejects(adapter.describeModel("alias"),/Remote-Ollama/);
  await assert.rejects(adapter.generate({model:"model:cloud",messages:[]}),/Remote-Ollama/);
  assert.equal(calls.includes("/api/chat"),false);
});

test("production thinking toggles only the code fence and rejects forged stop sequences",()=>{
  const options={temperature:.1,stop:["```","end"]};
  for(const baselineThink of [false,true]){
    const [base,other]=candidateProfiles("chat",options,{temperature:[],contexts:[],baselineThink,thinking:[!baselineThink]});
    for(const profile of [base,other]){
      const prepared=resolvePlannedProfile("chat",options,profile);
      assert.deepEqual(prepared.options.stop,profile.think?["end"]:["```","end"]);
    }
    const altered=structuredClone(other);
    altered.options.stop=[];
    altered.id=profileFingerprint("chat",altered.options,altered.think);
    assert.throws(()=>resolvePlannedProfile("chat",options,altered),/Dimension/);
    assert.deepEqual(options.stop,["```","end"]);
  }
});
test("thinking-only output is never a successful benchmark answer",async()=>{
  const adapter=createOllamaAdapter({baseUrl:"http://localhost:11434",fetchImpl:async()=>({
    ok:true,json:async()=>({message:{content:" ",thinking:"internal"},done:true})})});
  await assert.rejects(adapter.generate({model:"ci",messages:[],think:true}),/keine Antwort/);
});

function streaming(chunks){
  const adapter=createOllamaAdapter({baseUrl:"http://localhost:11434",fetchImpl:async(_url,options)=>{
    assert.equal(JSON.parse(options.body).stream,true);
    return new Response(new ReadableStream({start(controller){
      for(const chunk of chunks)controller.enqueue(Buffer.from(chunk));
      controller.close();
    }}),{headers:{"Content-Type":"application/x-ndjson; charset=utf-8"}});
  }});
  return adapter.generate({model:"test",messages:[]});
}
test("TTFT uses the first nonempty answer fragment, preserves split UTF-8 and terminal metrics",async()=>{
  const bytes=Buffer.from('{"message":{"content":"Brücke"},"done":false}\r\n');
  const split=bytes.indexOf("ü")+1;
  const r=await streaming(['{"message":{"thinking":"PRIVATE","content":""},"done":false}\n',
    bytes.subarray(0,split),bytes.subarray(split),'{"message":{"content":" Nord"},"done":true,"eval_count":3,"eval_duration":1000000000}']);
  assert.equal(r.raw,"Brücke Nord");assert.equal(r.tokensPerSecond,3);
  assert.ok(Number.isFinite(r.ttftMs)&&r.ttftMs>=0&&r.ttftMs<=r.wallMs);
  assert.ok(!JSON.stringify(r).includes("PRIVATE"));
});
test("no TTFT without an intermediate content event and no completion from partial streams",async()=>{
  const end='{"message":{"content":"{}"},"done":true}\n';
  assert.equal((await streaming([end])).ttftMs,null);
  for(const body of ['{"message":{"content":"{}"},"done":false}\n',end+end,'{"error":"PRIVATE"}\n',
    '{"message":{"content":73},"done":true}',"invalid",Buffer.from([255]),'{"message":{"thinking":"x"},"done":false}\n{"message":{"content":""},"done":true}'])
    await assert.rejects(streaming([body]),/Ollama|Denkmodus/);
  const cut=await streaming(['{"message":{"content":"{}"},"done":false}\n{"done":true,"done_reason":"length"}']);
  assert.equal(cut.doneReason,"length");
});
test("a repetition stopped by Ollama is an incomplete answer, every other stream error stays a failure",async()=>{
  const part='{"message":{"content":"{\\"a\\": 1        "},"done":false}\n',stop='{"error":"prediction aborted, token repeat limit reached"}\n';
  const r=await streaming([part,stop]);
  assert.equal(r.raw,'{"a": 1        ');assert.equal(r.doneReason,"repeat-limit");
  assert.equal(r.outputTokens,null);assert.equal(r.tokensPerSecond,null);
  assert.equal(evaluateCase({task:"analysis"},r).completed,false);
  assert.equal(evaluateCase({task:"analysis"},{...r,doneReason:"stop"}).completed,true);
  for(const [lines,kind] of [[[stop],"Wiederholung"],[[part,'{"error":"llama runner process has terminated: PRIVATE"}\n'],"Modellprozess"],
    [[part,'{"error":"expected call: prefix in tool call"}\n'],"Antwortformat"],[[part,'{"error":"PRIVATE"}\n'],"sonstiger"]])
    await assert.rejects(streaming(lines),error=>error.failureCode==="MODEL_LOAD_FAILED"&&error.streamError===kind&&!/PRIVATE/.test(error.message));
});

test("GPU-Automatik lässt die Layerzahl aus und bleibt genau eine Profiländerung",()=>{
  const base={num_gpu:20,temperature:.02,num_ctx:12288};
  const choices={temperature:[],contexts:[],gpuLayers:[null,10,20,null],baselineThink:false};
  const profiles=candidateProfiles("analysis",base,choices);
  assert.equal(profiles.length,3);
  const automatic=JSON.parse(JSON.stringify(profiles[1]));
  const result=resolvePlannedProfile("analysis",base,automatic);
  assert.equal(Object.hasOwn(result.options,"num_gpu"),false);
  assert.equal(base.num_gpu,20);
  assert.equal(candidateProfiles("analysis",result.options,choices).length,3);
  assert.throws(()=>candidateProfiles("analysis",base,{temperature:[null]}));
  const other={...automatic,options:{...automatic.options,temperature:0}};
  other.id=profileFingerprint("analysis",other.options,other.think);
  assert.throws(()=>resolvePlannedProfile("analysis",base,other),/mehr als eine Dimension/);
});

test("unloadAll entlädt jedes geladene Modell (auch Embedding) mit keep_alive 0 und bestätigt den leeren Speicher",async()=>{
  let models=[{name:"gemma4:26b",digest:"a"},{name:"bge-m3",digest:"b"}];
  const unloaded=[];
  const adapter=createOllamaAdapter({baseUrl:"http://localhost:11434",fetchImpl:async(url,opts)=>{
    if(url.pathname==="/api/ps")return {ok:true,json:async()=>({models})};
    assert.equal(url.pathname,"/api/generate");
    const body=JSON.parse(opts.body);
    assert.equal(body.keep_alive,0);assert.equal(body.prompt,undefined);
    unloaded.push(body.model);models=models.filter(m=>m.name!==body.model);
    return {ok:true,json:async()=>({done:true,done_reason:"unload"})};
  }});
  assert.equal(await adapter.unloadAll(),2);
  assert.deepEqual(unloaded,["gemma4:26b","bge-m3"]);
  assert.equal(await adapter.unloadAll(),0);
});
