import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {createConfiguredRunPlanner} from "../runPlanning.mjs";
import {createBenchmarkManager} from "../manager.mjs";
import {createProductionPromptPreparer} from "../promptAdapter.mjs";
import {normalizeTaskConfig,selectTaskConfig} from "../../../server/utils/llmTaskConfig.mjs";
import {standardCases,CATALOG_VERSION} from "../catalog.mjs";
const hash=value=>createHash("sha256").update(value).digest("hex");
const local="http://127.0.0.1:11434",remote="http://ollama.example:11434";
function setup(options={}){
  const configuration={tasks:{
    chat:{model:"base",server:"local",timeout:12000},analysis:{model:"base",server:"local"},
    operations:{model:"base",server:"local"},scan:{model:"vision",server:"local"},
    summarization:{model:"base",server:"local"}
  },servers:[{id:"remote",label:"Remote",baseUrl:remote}]};
  const calls=[],created=[];
  let enabled=true,admin=true,descriptions=options.descriptions??{};
  const catalog={local:[{name:"base:latest",digest:hash("base")},{name:"vision:latest",digest:hash("vision")}],
    remote:[{name:"candidate:latest",digest:hash("candidate")}]};
  const repository={settings:async()=>({enabled}),listCustomCases:async()=>options.customCases??[],
    create:async data=>created.push(structuredClone(data))};
  const authorize=async actor=>actor==="admin"&&admin;
  const createClient=url=>{
    calls.push(["client",url]);
    assert.ok([local,remote].includes(url));
    const key=url===local?"local":"remote";
    return {serverFingerprint:hash(url),inventory:async()=>{
      calls.push(["inventory",key]);
      return options.inventory?options.inventory(key,catalog[key],calls):{version:"test-version",models:structuredClone(catalog[key])};
    },describeModel:async name=>{
      calls.push(["describe",key,name]);
      return descriptions[name]??{capabilities:["completion","vision","thinking"],thinkingValues:[true,false]};
    }};
  };
  const planner=createConfiguredRunPlanner({repository,authorize,loadConfiguration:async()=>configuration,
    localBaseUrl:local,executionTasks:["chat","analysis","operations","scan","summarization"],
    loadSummaryOverrides:async()=>({model:"base",temperature:0,maxTokens:400,timeout:5000}),
    createClient,...options.dependencies});
  return {planner,repository,authorize,configuration,calls,created,catalog,setEnabled:v=>enabled=v,setAdmin:v=>admin=v};
}
const quick={tasks:["chat"],mode:"quick",candidates:[{task:"chat",serverId:"remote",name:"candidate"}]};
const prepare=(f,request=quick,actor="admin")=>f.planner.prepare({actor,request});
test("planner always includes actual baseline and installed candidate using server-local identities",async()=>{
  const f=setup(),result=await prepare(f);
  assert.equal(result.status,"queued");assert.equal(result.total,20);
  assert.equal(result.catalogVersion,CATALOG_VERSION);
  const {plan,actor,id}=f.created[0];
  assert.equal(result.runId,id);assert.equal(actor,"admin");
  assert.equal(plan[0].model.name,"base:latest");assert.equal(plan[0].model.digest,hash("base"));
  assert.equal(plan[10].model.name,"candidate:latest");assert.equal(plan[10].model.serverFingerprint,hash(remote));
  assert.equal(plan[0].model.baseline,true);assert.equal(plan[10].model.baseline,false);
  assert.equal(plan[0].model.ollamaVersion,"test-version");assert.equal(plan[0].model.timeoutMs,12000);
  assert.equal(plan[0].model.profile.id,plan[10].model.profile.id);
  assert.equal(plan[0].model.taskConfigId,plan[10].model.taskConfigId);
  assert.deepEqual(plan.slice(0,10).map(p=>p.fixture.id),plan.slice(10).map(p=>p.fixture.id));
  assert.ok(plan.every(p=>!Object.hasOwn(p.model,"baseUrl")&&!Object.hasOwn(p.fixture,"image")));
  assert.deepEqual(f.calls.filter(c=>c[0]==="inventory"),[["inventory","local"],["inventory","remote"],["inventory","local"],["inventory","remote"]]);
  assert.equal(f.configuration.tasks.chat.model,"base");
});
test("permissions, disabled module, unsupported paths and caller-supplied identity rejected before model access",async()=>{
  const f=setup();
  await assert.rejects(prepare(f,quick,"user"),{status:403});
  f.setEnabled(false);await assert.rejects(prepare(f),/nicht aktiviert/);f.setEnabled(true);
  await assert.rejects(prepare(f,{...quick,tasks:["rag"],candidates:[]}),/Ausführungspfad/);
  await assert.rejects(prepare(f,{...quick,candidates:[{...quick.candidates[0],digest:"fake"}]}),/Modellauswahl/);
  await assert.rejects(prepare(f,{...quick,candidates:[{...quick.candidates[0],baseUrl:"http://untrusted"}]}),/Modellauswahl/);
  await assert.rejects(prepare(f,{tasks:["scan"],mode:"quick"}),/Standard-Scanbestand fehlt/);
  await assert.rejects(prepare(setup({dependencies:{loadLongCases:null}}),{tasks:["operations"],mode:"long"}),/zusammenhängende/);
  assert.deepEqual(f.calls,[]);assert.deepEqual(f.created,[]);
});
test("missing baseline, unknown configured server, duplicate model tag and capability rejection never persist a run",async()=>{
  const absent=setup();absent.catalog.local=[];
  await assert.rejects(prepare(absent),/nicht eindeutig/);assert.equal(absent.created.length,0);
  const unknown=setup();
  await assert.rejects(prepare(unknown,{...quick,candidates:[{task:"chat",serverId:"unknown",name:"candidate"}]}),/Unbekannter/);
  assert.equal(unknown.created.length,0);
  const duplicate=setup();duplicate.catalog.local.push({name:"base",digest:hash("other")});
  await assert.rejects(prepare(duplicate),/nicht eindeutig/);assert.equal(duplicate.created.length,0);
  const incompatible=setup({descriptions:{"candidate:latest":{capabilities:["embedding"],thinkingValues:null}}});
  await assert.rejects(prepare(incompatible),/Modellfähigkeit/);assert.equal(incompatible.created.length,0);
});
test("replaced installed digest or version after capability inspection is not accepted",async()=>{
  for(const field of ["digest","version"]){
    const f=setup({inventory:(key,models,calls)=>{
      const second=calls.filter(c=>c[0]==="inventory"&&c[1]===key).length>1;
      return {version:second&&field==="version"?"changed":"test-version",
        models:structuredClone(models).map(v=>({...v,digest:second&&field==="digest"?hash("changed"):v.digest}))};
    }});
    await assert.rejects(prepare(f),/während Planung geändert/);assert.equal(f.created.length,0);
  }
});
test("same model across tasks is planned separately, and parameter variants are verified on actual model descriptions",async()=>{
  const f=setup();
  const result=await prepare(f,{tasks:["chat","analysis"],mode:"quick"});
  assert.equal(result.total,20);
  assert.equal(new Set(f.created[0].plan.map(p=>p.model.profile.id)).size,2);
  assert.equal(f.calls.filter(c=>c[0]==="describe").length,1);
  const g=setup();
  const profiled=await prepare(g,{tasks:["operations"],mode:"quick",profileChoices:{temperature:[.02],contexts:[],baselineThink:false,thinking:[true]}});
  assert.equal(profiled.total,30);
  assert.equal(new Set(g.created[0].plan.map(p=>p.model.profile.id)).size,3);
  const old=setup({descriptions:{"base:latest":{capabilities:["completion","thinking"],thinkingValues:null}}});
  await assert.rejects(prepare(old,{tasks:["operations"],profileChoices:{temperature:[],contexts:[],baselineThink:true}}),/Thinking-Modus/);
  assert.equal(old.created.length,0);
});
test("custom cases use enabled immutable revision and batch metadata, without pretending to be standard coverage",async()=>{
  const id="00000000-0000-4000-8000-000000000001";
  const fixture={id,task:"chat",version:"custom-"+hash("definition"),prompt:"Eigene Frage",expectedFacts:[]};
  const f=setup({customCases:[{id,enabled:true,definition:fixture}]});
  const result=await prepare(f,{tasks:["chat"],includeStandard:false,customCaseIds:[id]});
  assert.equal(result.total,1);assert.deepEqual(f.created[0].plan[0].fixture,fixture);
  await assert.rejects(prepare(f,{tasks:["chat"],mode:"quick",includeStandard:false,customCaseIds:[id]}),/Zu wenige/);
  const disabled=setup({customCases:[{id,enabled:false,definition:fixture}]});
  await assert.rejects(prepare(disabled,{tasks:["chat"],includeStandard:false,customCaseIds:[id]}),/deaktiviert/);
  assert.equal(disabled.created.length,0);
});
test("prepared run uses actual shared prompt options and rejects later Geo/RAG configuration drift",async()=>{
  const f=setup();await prepare(f,{tasks:["chat"],mode:"quick"});
  const item=f.created[0].plan[0];
  const preparer=createProductionPromptPreparer({
    promptBuilders:{buildStartPrompts(){},buildSystemPrompt(){},buildUserPrompt(){},
      buildSystemPromptChat:async()=>"system",buildUserPromptChat:async()=>"question"},
    loadTemplates:async()=>({a:"b"}),loadTaskConfig:async task=>selectTaskConfig(normalizeTaskConfig(f.configuration),task),
    resolveContext:async()=>({question:"Lage?",knowledgeContext:"K",disasterContext:"D",learnedResponses:"L"})
  });
  const lease={assertExclusive:async()=>{}};
  const prepared=await preparer({fixture:item.fixture,model:item.model,lease});
  assert.deepEqual(JSON.parse(JSON.stringify(prepared.options)),JSON.parse(JSON.stringify(item.model.profile.options)));
  f.configuration.tasks.chat.rag={knowledgeTopK:50};
  await assert.rejects(preparer({fixture:item.fixture,model:item.model,lease}),/Aufgaben-Konfiguration wurde seit der Planung geändert/);
});
test("rechecking admin/module state before persistence prevents queued write after authorization change",async()=>{
  const f=setup({inventory:(key,models,calls)=>{
    if(calls.filter(c=>c[0]==="inventory").length===2)f.setAdmin(false);
    return {version:"test-version",models};
  }});
  await assert.rejects(prepare(f,{tasks:["chat"],mode:"quick"}),{status:403});
  assert.equal(f.created.length,0);
});
test("manager prepares a persisted run without acquiring maintenance and rejects a concurrent start",async()=>{
  const f=setup();
  let planningReady,release,acquired=0;
  const ready=new Promise(resolve=>planningReady=resolve),pending=new Promise(resolve=>release=resolve);
  const planner={prepare:async args=>{planningReady();await pending;return f.planner.prepare(args);}};
  const manager=createBenchmarkManager({repository:f.repository,authorize:f.authorize,planner,
    maintenance:{acquire:async()=>{acquired++;throw Error("unexpected");},status:()=>null},createAdapter:async()=>({})});
  const preparing=manager.prepare({actor:"admin",request:{tasks:["chat"],mode:"quick"}});
  await ready;
  await assert.rejects(manager.start({actor:"admin",runId:"00000000-0000-4000-8000-000000000001"}),/Laufplanung bereits aktiv/);
  await assert.rejects(manager.prepare({actor:"admin",request:quick}),/Laufplanung bereits aktiv/);
  release();assert.equal((await preparing).status,"queued");
  assert.equal(acquired,0);assert.equal(f.created.length,1);
});

test("the configured thinking mode and stop words follow each actual model, including a non-thinking candidate",async()=>{
  const f=setup({descriptions:{
    "base:latest":{capabilities:["completion","thinking"],thinkingValues:null},
    "candidate:latest":{capabilities:["completion"],thinkingValues:null}
  }});
  f.configuration.tasks.chat.think=true;
  await prepare(f);
  const {plan}=f.created[0];
  const base=plan[0].model.profile,other=plan[10].model.profile;
  assert.equal(base.think,true);
  assert.equal(base.options.stop.includes("```"),false);
  assert.equal(other.think,false);
  assert.equal(other.options.stop.includes("```"),true);
  assert.notEqual(base.id,other.id);
  assert.equal(f.configuration.tasks.chat.think,true);
  const off=setup();
  await prepare(off,{tasks:["chat"],mode:"quick"});
  assert.equal(off.created[0].plan[0].model.profile.think,false);
  await assert.rejects(prepare(f,{tasks:["chat"],profileChoices:{baselineThink:false}}),/produktiven Basis/);
  const unsupported=setup({descriptions:{"base:latest":{capabilities:["completion"]}}});
  await assert.rejects(prepare(unsupported,{tasks:["chat"],profileChoices:{thinking:[true]}}),/Thinking-Modus/);
  assert.equal(unsupported.created.length,0);
});

test("Hochwasserübung plant dieselben 100 Schritte je Modell und Wiederholung",async()=>{
  const f=setup();
  const result=await prepare(f,{tasks:["operations"],mode:"long",repetitions:2,
    candidates:[{task:"operations",serverId:"remote",name:"candidate"}]});
  assert.equal(result.total,400);
  const {plan}=f.created[0];
  const cases=plan.slice(0,100).map(row=>row.fixture);
  assert.equal(new Set(cases.map(row=>row.prompt)).size,100);
  for(const [index,row] of plan.entries()){
    assert.deepEqual(row.sequence,{step:index%100,startIndex:index-index%100,total:100});
    assert.deepEqual(row.fixture,cases[index%100]);
  }
});
test("experimental group rejects mixed tasks, partial blocks, altered limits or reassigned fixtures",async()=>{
  const {validateExperimentalPlan}=await import("../experimentalProvider.mjs");
  const f=setup({dependencies:{experimentalOnly:true}});
  const request={mode:"full",tasks:["operations"],repetitions:2};
  for(const partial of [{mode:"quick"},{tasks:["chat"]},{tasks:["operations","chat"]},{includeStandard:false},{max:2}])
    await assert.rejects(prepare(f,{...request,...partial}));
  assert.equal((await prepare(f,request)).total,42);
  const plan=JSON.parse(JSON.stringify(f.created[0].plan)).map(item=>({...item,textMode:"experimental",templateDigest:hash("templates")}));
  validateExperimentalPlan(plan);
  assert.throws(()=>validateExperimentalPlan(plan.slice(1)));
  for(const mutate of [i=>i.fixture.context.phase="operations",i=>i.fixture.context.max=2,i=>i.textMode="full",
    i=>i.fixture.prompt="replacement",i=>i.templateDigest=hash("changed"),i=>i.repetition=0]){
    const copy=structuredClone(plan);
    mutate(copy.at(-1));
    assert.throws(()=>validateExperimentalPlan(copy));
  }
});
test("configured inventory exposes only suitable installed models and binds selection to the observed version",async()=>{
  const {inspectModels}=await import("../modelInventory.mjs");
  const f=setup(),seen=[];
  const data={loadConfiguration:async()=>f.configuration,localBaseUrl:local,
    loadSummaryOverrides:async()=>({model:"summary",timeout:45000}),
    createClient:url=>{
      assert.equal(url,remote);
      return {serverFingerprint:hash(url),inventory:async()=>({version:"test-version",models:[
        ...f.catalog.remote,...["remote-cloud","embedding","unknown","bad","same","same:latest"].map(name=>({name,digest:name==="bad"?"":hash(name)}))]}),
        describeModel:async name=>{
          seen.push(name);
          if(name==="unknown")throw Error("private");
          return {capabilities:[name==="embedding"?"embedding":"completion"]};
        }};
    }};
  const servers=await inspectModels({...data,request:{task:"summarization"}});
  assert.equal(servers.baseline.name,"summary");assert.equal(servers.baseline.timeoutMs,45000);
  assert.doesNotMatch(JSON.stringify(servers),/http/);
  const request={task:"chat",serverId:"remote"};
  for(const extra of [{url:local},{serverId:"missing"},{task:"unknown"},{offset:-1},{offset:1}])
    await assert.rejects(inspectModels({...data,request:{...request,...extra}}),{status:400});
  const inventory=await inspectModels({...data,request});
  assert.deepEqual(seen,["candidate:latest","embedding","unknown"]);
  assert.equal(inventory.excluded,6);assert.equal(inventory.models.length,1);
  const {name,inventoryId}=inventory.models[0];
  const selection={...quick,candidates:[{...request,name,inventoryId}]};
  await prepare(f,selection);
  f.catalog.remote[0].digest=hash("replaced");
  await assert.rejects(prepare(f,selection),/Modellliste aktualisieren/);
  assert.equal(f.created.length,1);
});
test("inventory checks only the requested page, without reading inference data",async()=>{
  const {inspectModels}=await import("../modelInventory.mjs");
  const f=setup(),seen=[];
  const page=await inspectModels({request:{task:"operations",serverId:"local",offset:20},
    loadConfiguration:async()=>f.configuration,localBaseUrl:local,createClient:()=>({
      serverFingerprint:hash(local),inventory:async()=>({version:"v",models:Array.from({length:42},(_,i)=>({name:"m"+i,digest:hash(""+i)}))}),
      describeModel:async name=>{seen.push(name);return {capabilities:["completion"]};}})});
  assert.equal(page.nextOffset,40);assert.equal(seen.length,20);
  assert.equal(seen[0],"m20");assert.equal(seen.at(-1),"m39");
});
