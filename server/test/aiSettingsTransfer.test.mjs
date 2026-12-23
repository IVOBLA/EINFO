import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import {readFile} from "node:fs/promises";
import {createAiSettingsTransfer} from "../services/aiSettingsTransfer.mjs";
import {createAiSettingsTransferRoutes} from "../routes/aiSettingsTransferRoutes.mjs";
import {defaultChatbotBehavior} from "../utils/chatbotBehaviorConfig.mjs";
import {applyLlmServers} from "../utils/llmTaskConfig.mjs";

const seed=async name=>JSON.parse(await readFile(new URL("../db/seeds/"+name+".json",import.meta.url),"utf8"));
const seeds={llmTasks:await seed("task-config"),promptTemplates:await seed("prompt-templates"),worker:await seed("worker_config"),
  aiAnalysis:{...await seed("ai-analysis"),contextMode:"rules",llmSummarization:{enabled:false,model:"local",maxTokens:1500,temperature:0.3,timeout:60000}},filteringRules:await seed("filtering_rules"),webSearch:await seed("web-search"),
  experimentalScenarioConfig:await seed("experimental-config"),scenarioPacks:await seed("scenario-packs"),
  chatbotBehavior:{...defaultChatbotBehavior},aiActions:{enabled:false,roles:{}},aiMemoryLearning:{enabled:false}};
const roles=[{id:"Admin"},{id:"S2"},{id:"S3"}];

// Ersetzt nur die SQL-Schicht; Rücknahme bei Fehlern wie in PostgreSQL.
function fixture(){
  const db={modules:structuredClone(seeds),keywords:{geoKeywords:["straße","wo ist"],criticalInfraCategoryNorms:["amenity:hospital"]},templates:new Map([["uebung",{template:{id:"uebung",title:"Übung"},revision:1}]]),audit:[]};
  const client={async query(input,values){
    const sql=typeof input==="string"?input:input.text,args=values??input.values??[];
    if(sql.includes("FROM public.module_defaults d")&&sql.includes("ANY("))
      return {rows:args[0].map(module=>({module,settings:structuredClone(db.modules[module])}))};
    if(sql.startsWith("INSERT INTO public.module_settings")){db.modules[args[0]]=JSON.parse(args[1]);return {rows:[{settings:db.modules[args[0]],revision:2}]};}
    if(sql.startsWith("SELECT key,value FROM public.einfo_chatbot_config"))return {rows:Object.entries(structuredClone(db.keywords)).map(([key,value])=>({key,value}))};
    if(sql.startsWith("UPDATE public.einfo_chatbot_config")){db.keywords[args[0]]=JSON.parse(args[1]);return {rows:[],rowCount:1};}
    if(sql.startsWith("INSERT INTO public.system_audit")){db.audit.push(args);return {rows:[]};}
    if(sql.startsWith("SELECT template,revision"))return {rows:[...db.templates.values()]};
    if(sql.includes("AS present"))return {rows:[{present:Object.hasOwn(db.modules.scenarioPacks,args[0])}]};
    if(sql.startsWith("SELECT revision,exercise")){const row=db.templates.get(args[0]);return {rows:row?[{revision:row.revision,exercise:true}]:[]};}
    if(sql.includes(" public.scenario_templates")){const template=JSON.parse(args.at(-1)),row={template,revision:1};db.templates.set(template.id,row);return {rows:[row]};}
    return {rows:[{}]};
  }};
  const transaction=async fn=>{
    const before={modules:structuredClone(db.modules),keywords:structuredClone(db.keywords),templates:new Map(db.templates),audit:[...db.audit]};
    try{return await fn(client);}catch(err){Object.assign(db,before);throw err;}
  };
  return {db,service:createAiSettingsTransfer({read:fn=>fn(client),transaction,loadRoles:async()=>roles})};
}
const copy=value=>JSON.parse(JSON.stringify(value));
const section=(preview,id)=>preview.sections.find(entry=>entry.id===id);

test("Export enthält alle Abschnitte und ergibt unverändert keine Unterschiede",async()=>{
  const {service,db}=fixture(),file=copy(await service.exportSettings({source:"einsatz.example"}));
  assert.deepEqual(Object.keys(file.sections),["llmServers","llm","chatbotBehavior","promptTemplates","worker","aiAnalysis","aiActions","aiMemoryLearning","filteringRules","webSearch","geoKeywords","experimentalScenarioConfig","scenarioPacks","scenarioTemplates"]);
  assert.equal(Object.hasOwn(file.sections.llm.tasks.chat,"server"),false);
  const preview=await service.preview(file);
  assert.equal(preview.source,"einsatz.example");
  assert.deepEqual(preview.sections.map(s=>[s.changeCount,s.error]),preview.sections.map(()=>[0,null]));
  await service.importSettings({file,sections:Object.keys(file.sections),token:preview.token},42);
  assert.deepEqual(db.audit.map(row=>row.length),[3]);
});

test("Modelle ohne Serverzuordnung übernehmen lässt die Server dieser Anlage unverändert",async()=>{
  const source=fixture(),target=fixture();
  source.db.modules.llmTasks=applyLlmServers(source.db.modules.llmTasks,{servers:[{id:"ki2",label:"KI 2",baseUrl:"http://10.0.0.2:11434"}],taskServers:{chat:"ki2"},embeddingServer:"ki2"});
  source.db.modules.llmTasks.tasks.chat.model="qwen3:8b";
  source.db.modules.llmTasks.embedding.model="bge-m3";
  const file=copy(await source.service.exportSettings()),preview=await target.service.preview(file);
  assert.equal(section(preview,"llmServers").manual,true);
  assert.deepEqual(section(preview,"llm").changes.find(c=>c.path==="tasks › chat › model"),{path:"tasks › chat › model",before:"gemma4:26b",after:"qwen3:8b"});
  assert.match(section(preview,"llm").warnings.join(),/Indexierung starten/);
  await target.service.importSettings({file,sections:["llm"],token:preview.token},42);
  const {tasks,servers}=target.db.modules.llmTasks;
  assert.deepEqual([tasks.chat.model,tasks.chat.server,servers],["qwen3:8b","local",[]]);
  const second=await target.service.preview(file);
  await target.service.importSettings({file,sections:["llmServers"],token:second.token},42);
  assert.deepEqual([target.db.modules.llmTasks.tasks.chat.server,target.db.modules.llmTasks.embedding.server],["ki2","ki2"]);
  assert.equal((await target.service.preview(file)).sections.every(s=>s.changeCount===0),true);
});

test("Eine Serverzuordnung im Abschnitt der Modelle wird gemeldet und nicht übernommen",async()=>{
  const {service,db}=fixture();
  db.modules.llmTasks=applyLlmServers(db.modules.llmTasks,{servers:[{id:"ki2",label:"KI 2",baseUrl:"http://10.0.0.2:11434"}]});
  const file=copy(await service.exportSettings());
  Object.assign(file.sections.llm.tasks.chat,{model:"qwen3:8b",server:"ki2"});
  const preview=await service.preview(file);
  assert.deepEqual(section(preview,"llm").changes.map(c=>c.path),["tasks › chat › model"]);
  assert.match(section(preview,"llm").warnings.join(),/chat: .*server/);
  await service.importSettings({file,sections:["llm"],token:preview.token},42);
  assert.deepEqual([db.modules.llmTasks.tasks.chat.model,db.modules.llmTasks.tasks.chat.server],["qwen3:8b","local"]);
  file.sections.llm.tasks.chat=null;
  assert.ok(section(await service.preview(file),"llm").error);
});

test("Unbekannte Rollen, Aktionen, Aufgaben und Vorlagen werden gemeldet und ausgelassen",async()=>{
  const {service,db}=fixture(),file=copy(await service.exportSettings());
  file.sections.aiActions={enabled:true,roles:{S2:["board.create","gibt.es.nicht"],S9:["board.create"]}};
  file.sections.llm.tasks.neu={model:"x"};
  file.sections.promptTemplates["neu.txt"]="Text";
  file.sections.zukunft={};
  delete file.sections.worker;
  const preview=await service.preview(file);
  assert.deepEqual([preview.unknown,preview.missing],[["zukunft"],["Worker-Intervall"]]);
  assert.match(section(preview,"aiActions").warnings.join(),/gibt\.es\.nicht.*S9/);
  assert.match(section(preview,"llm").warnings.join(),/„neu“/);
  assert.match(section(preview,"promptTemplates").warnings.join(),/neu\.txt/);
  await service.importSettings({file,sections:["aiActions","promptTemplates"],token:preview.token},42);
  assert.deepEqual(db.modules.aiActions,{enabled:true,roles:{S2:["board.create"]}});
  assert.equal(Object.hasOwn(db.modules.promptTemplates,"neu.txt"),false);
});

test("Ein ungültiger Abschnitt sperrt nur sich selbst; beim Import wird nichts teilweise übernommen",async()=>{
  const {service,db}=fixture(),file=copy(await service.exportSettings());
  file.sections.llm.tasks.chat.temperature=9;
  file.sections.chatbotBehavior.ragTopK=7;
  const preview=await service.preview(file);
  assert.match(section(preview,"llm").error,/chat: .*temperature/);
  assert.equal(section(preview,"chatbotBehavior").changeCount,1);
  const before=copy(db.modules);
  await assert.rejects(service.importSettings({file,sections:["chatbotBehavior","llm"],token:preview.token},42),{status:400});
  assert.deepEqual(db.modules,before);
  assert.equal(db.audit.length,0);
});

test("Szenariovorlagen und -pakete werden ergänzt, nicht gelöscht",async()=>{
  const {service,db}=fixture(),file=copy(await service.exportSettings()),[key,pack]=Object.entries(file.sections.scenarioPacks)[0];
  file.sections.scenarioPacks={"szenariopakete/neu.json":pack};
  file.sections.scenarioTemplates={neu:{id:"neu",title:"Neu",experimental_szenariopack:{packFile:"szenariopakete/neu.json"}}};
  const preview=await service.preview(file);
  assert.match(section(preview,"scenarioTemplates").warnings.join(),/Szenariopakete/);
  await service.importSettings({file,sections:["scenarioTemplates","scenarioPacks"],token:preview.token},42);
  assert.ok(db.modules.scenarioPacks[key]&&db.modules.scenarioPacks["szenariopakete/neu.json"]);
  assert.deepEqual([...db.templates.keys()],["uebung","neu"]);
});

test("Geo-Schlüsselwörter: vereinheitlicht übernommen, bei Fehler zurückgenommen, ältere Dateien ohne den Abschnitt gültig",async()=>{
  const {service,db}=fixture(),file=copy(await service.exportSettings()),before=copy(db.keywords);
  file.sections.geoKeywords={geoKeywords:[" Hydrant ","wo ist",""],criticalInfraCategoryNorms:["amenity:hospital","amenity:hospital","amenity:police"]};
  const preview=await service.preview(file);
  assert.deepEqual([section(preview,"geoKeywords").changeCount,section(preview,"geoKeywords").manual],[2,false]);
  file.sections.scenarioTemplates.uebung={id:"falsch"};
  await assert.rejects(service.importSettings({file,sections:["geoKeywords","scenarioTemplates"],token:preview.token},42),{status:400});
  assert.deepEqual(db.keywords,before);
  await service.importSettings({file,sections:["geoKeywords"],token:preview.token},42);
  assert.deepEqual(db.keywords,{geoKeywords:["hydrant","wo ist"],criticalInfraCategoryNorms:["amenity:hospital","amenity:police"]});
  await assert.rejects(service.importSettings({file,sections:["geoKeywords"],token:preview.token},42),{status:409});
  for(const bad of [null,{},{geoKeywords:["a"]},{geoKeywords:[1],criticalInfraCategoryNorms:[]},{geoKeywords:["x".repeat(70000)],criticalInfraCategoryNorms:[]}]){
    file.sections.geoKeywords=bad;
    assert.ok(section(await service.preview(file),"geoKeywords").error);
  }
  delete file.sections.geoKeywords;
  const old=await service.preview(file);
  assert.deepEqual(old.missing,["Geo-Schlüsselwörter und kritische Infrastruktur"]);
  await service.importSettings({file,sections:["worker"],token:old.token},42);
  assert.deepEqual(db.keywords.geoKeywords,["hydrant","wo ist"]);
});

test("Zwischenzeitliche Änderung, fremde Dateien und ungültige Auswahl werden abgelehnt",async()=>{
  const {service,db}=fixture(),file=copy(await service.exportSettings()),{token}=await service.preview(file);
  for(const bad of [null,[],{},{...file,format:"x"},{...file,formatVersion:2},{...file,formatVersion:"1"},{...file,sections:[]}])
    await assert.rejects(service.preview(bad),{status:400});
  for(const sections of [undefined,[],["gibtesnicht"],["worker","worker"]])
    await assert.rejects(service.importSettings({file,sections,token},42),{status:400});
  await assert.rejects(service.importSettings({file,sections:["worker"]},42),{status:400});
  db.modules.worker.intervalMs=61000;
  await assert.rejects(service.importSettings({file,sections:["worker"],token},42),{status:409});
});

test("Routen: Import nur mit entsperrtem Master-Key, interne Fehler ohne Einzelheiten",async t=>{
  let unlocked=false,admin=true;const imported=[],log=t.mock.method(console,"error",()=>{});
  const {service}=fixture();
  const app=express();app.use(express.json());
  app.use("/x",createAiSettingsTransferRoutes({requireAdmin:(req,res,next)=>{if(!admin)return res.sendStatus(403);req.user={id:42};next();},
    isUnlocked:()=>unlocked,onImported:async r=>{imported.push(r.modules);},
    service:{...service,preview:async file=>{if(file==="kaputt")throw Error("geheim");return service.preview(file);}}}));
  const server=app.listen(0);t.after(()=>server.close());
  const call=async(path,body)=>{
    const r=await fetch(`http://127.0.0.1:${server.address().port}/x${path}`,body?{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}:{});
    return {status:r.status,data:await r.json().catch(()=>null)};
  };
  const {file}=(await call("/export")).data;
  file.sections.worker.intervalMs=62000;
  const {token}=(await call("/preview",{file})).data,body={file,token,sections:["worker"]};
  assert.equal((await call("/import",body)).status,423);
  unlocked=true;
  assert.equal((await call("/import",body)).status,200);
  assert.deepEqual(imported,[["worker"]]);
  const failed=await call("/preview",{file:"kaputt"});
  assert.deepEqual([failed.status,failed.data.error],[503,"KI-Einstellungen nicht verfügbar"]);
  assert.equal(log.mock.callCount(),1);
  admin=false;
  assert.equal((await call("/export")).status,403);
});
