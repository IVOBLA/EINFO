import {readFile} from "node:fs/promises";
import {test} from "node:test";
import assert from "node:assert/strict";
import {normalizeTaskConfig,applyGlobalModelOverride,applyTaskUpdates,selectTaskConfig,updateTaskConfig} from "../../chatbot/server/config.js";
const seed=JSON.parse(await readFile(new URL("../db/seeds/task-config.json",import.meta.url),"utf8"));

test("LLM admin task overrides preserve unrelated tasks, defaults and partial RAG edits",()=>{
  const defaults=normalizeTaskConfig(seed);
  const changed=applyTaskUpdates(seed,"chat",{...defaults.tasks.chat,model:"new:latest",numGpu:null,rag:{enabled:false}});
  assert.equal(changed.tasks.chat.model,"new:latest");
  assert.equal(changed.tasks.chat.rag.enabled,false);
  assert.deepEqual(changed.tasks.analysis,defaults.tasks.analysis);
  assert.equal(selectTaskConfig(applyGlobalModelOverride(changed,"global:latest"),"chat").model,"global:latest");
  assert.equal(selectTaskConfig(applyGlobalModelOverride(changed,null),"chat").model,"new:latest");
});
test("Denkmodus: Standard aus, je Aufgabe einstellbar, nur true/false",()=>{
  for(const task of Object.values(normalizeTaskConfig(seed).tasks))assert.equal(task.think,false);
  const changed=applyTaskUpdates(seed,"chat",{think:true});
  assert.equal(selectTaskConfig(changed,"chat").think,true);
  assert.equal(selectTaskConfig(changed,"analysis").think,false);
  assert.equal(applyTaskUpdates(changed,"chat",{temperature:0.2}).tasks.chat.think,true);
  for(const think of ["true",1,null])assert.throws(()=>applyTaskUpdates(seed,"chat",{think}),{status:400});
  // händisch geänderte DB-Werte schalten ihn nicht versehentlich ein
  assert.equal(normalizeTaskConfig({tasks:{chat:{think:"ja"}}}).tasks.chat.think,false);
});
test("LLM task validation rejects invalid inputs and direct chatbot writes",async()=>{
  for(const updates of [{timeout:-1},{numCtx:0},{model:""},{foo:1}])
    assert.throws(()=>applyTaskUpdates(seed,"chat",updates),{status:400});
  assert.throws(()=>applyTaskUpdates(seed,"unknown",{temperature:0.1}),{status:400});
  await assert.rejects(updateTaskConfig("chat",{model:"changed"}),{status:403});
});

// ---------------------------------------------------------------- Ollama-Server je Aufgabe
import {applyEmbeddingModel,applyLlmServers,normalizeLlmServerUrl,resolveLlmServerUrl,LOCAL_LLM_SERVER_ID} from "../utils/llmTaskConfig.mjs";
const KI2={id:"ki-2",label:"KI-Rechner 2",baseUrl:"http://192.168.10.20:11434/"};

test("Ohne zusätzliche Server laufen alle Aufgaben und Embeddings lokal (Bestand unverändert)",()=>{
  const config=normalizeTaskConfig(seed);
  assert.deepEqual(config.servers,[]);
  assert.equal(config.embedding.server,LOCAL_LLM_SERVER_ID);
  for(const task of Object.values(config.tasks))assert.equal(task.server,LOCAL_LLM_SERVER_ID);
  assert.equal(selectTaskConfig(config,"chat").baseUrl,null);
});

test("Server anlegen und Aufgaben/Embeddings in einem Schritt zuordnen",()=>{
  const config=applyLlmServers(seed,{servers:[KI2],embeddingServer:"ki-2",taskServers:{analysis:"ki-2"}});
  assert.deepEqual(config.servers,[{id:"ki-2",label:"KI-Rechner 2",baseUrl:"http://192.168.10.20:11434"}]);
  assert.equal(config.embedding.server,"ki-2");
  assert.equal(selectTaskConfig(config,"analysis").baseUrl,"http://192.168.10.20:11434");
  assert.equal(selectTaskConfig(config,"chat").baseUrl,null);
  // Unbekannte Aufgabe fällt auf "default" zurück – und damit auf dessen Server
  assert.equal(selectTaskConfig(config,"gibt-es-nicht").baseUrl,null);
  // Normalisieren (Lesen aus der DB) behält die Zuordnung
  const reread=normalizeTaskConfig(JSON.parse(JSON.stringify(config)));
  assert.equal(reread.tasks.analysis.server,"ki-2");
  // Task-Speichern aus dem Adminpanel lässt die Server-Zuordnung unberührt bzw. akzeptiert gültige Server
  const {server:_s,...analysisWithoutServer}=reread.tasks.analysis;
  assert.equal(applyTaskUpdates(config,"analysis",{...analysisWithoutServer,temperature:0.3}).tasks.analysis.server,"ki-2");
  assert.equal(applyTaskUpdates(config,"chat",{server:"ki-2"}).tasks.chat.server,"ki-2");
  assert.throws(()=>applyTaskUpdates(config,"chat",{server:"unbekannt"}),{status:400});
});

test("Ein verwendeter Server kann nicht entfernt werden – gleichzeitiges Umhängen ist erlaubt",()=>{
  const config=applyLlmServers(seed,{servers:[KI2],taskServers:{analysis:"ki-2"}});
  assert.throws(()=>applyLlmServers(config,{servers:[]}),err=>err.status===400&&/analysis/.test(err.message));
  const withEmbed=applyLlmServers(seed,{servers:[KI2],embeddingServer:"ki-2"});
  assert.throws(()=>applyLlmServers(withEmbed,{servers:[]}),{status:400});
  const moved=applyLlmServers(config,{servers:[],taskServers:{analysis:"local"}});
  assert.equal(moved.tasks.analysis.server,"local");
  assert.deepEqual(moved.servers,[]);
});

test("Serverliste wird streng geprüft",()=>{
  const invalid=[
    {servers:"x"},
    {servers:[{...KI2,id:"local"}]},
    {servers:[{...KI2,id:"Mit Leerzeichen"}]},
    {servers:[KI2,{...KI2,label:"doppelt"}]},
    {servers:[{...KI2,label:""}]},
    {servers:[{...KI2,baseUrl:"ftp://host:11434"}]},
    {servers:[{...KI2,baseUrl:"http://user:pw@host:11434"}]},
    {servers:[{...KI2,baseUrl:"http://host:11434/?x=1"}]},
    {servers:[{...KI2,baseUrl:"kein-url"}]},
    {servers:[KI2],embeddingServer:"fehlt"},
    {servers:[KI2],taskServers:{chat:"fehlt"}},
    {servers:[KI2],taskServers:{unbekannt:"ki-2"}},
    {servers:Array.from({length:21},(_,i)=>({id:"s"+i,label:"S"+i,baseUrl:"http://h:1"}))},
  ];
  for(const input of invalid)assert.throws(()=>applyLlmServers(seed,input),{status:400},JSON.stringify(input).slice(0,80));
  assert.equal(normalizeLlmServerUrl(" https://ki.local:8443/ollama/ "),"https://ki.local:8443/ollama");
});

test("Lesen ist tolerant: ungültige oder verwaiste Einträge fallen auf den lokalen Server zurück",()=>{
  const raw={...seed,servers:[KI2,{id:"kaputt",label:"x",baseUrl:"nope"}],embedding:{server:"kaputt"},
    tasks:{...seed.tasks,chat:{...seed.tasks.chat,server:"kaputt"},analysis:{...seed.tasks.analysis,server:"ki-2"}}};
  const config=normalizeTaskConfig(raw);
  assert.deepEqual(config.servers.map(s=>s.id),["ki-2"]);
  assert.equal(config.embedding.server,"local");
  assert.equal(config.tasks.chat.server,"local");
  assert.equal(config.tasks.analysis.server,"ki-2");
  assert.equal(resolveLlmServerUrl(config,"kaputt"),null);
});

test("Embedding-Modell: Auswahl speichern, unverändert lassen und auf die Vorgabe zurücksetzen",()=>{
  assert.equal(normalizeTaskConfig(seed).embedding.model,null,"Bestand: Vorgabe aus server/.env");
  const remote=applyLlmServers(seed,{servers:[KI2],embeddingServer:"ki-2"});
  const chosen=applyEmbeddingModel(remote,{model:" qwen3-embedding:4b "});
  assert.deepEqual(chosen.embedding,{server:"ki-2",model:"qwen3-embedding:4b"});
  assert.equal(applyLlmServers(chosen,{servers:[KI2],embeddingServer:"local"}).embedding.model,"qwen3-embedding:4b","Serverwechsel lässt das Modell unverändert");
  assert.equal(applyTaskUpdates(chosen,"chat",{temperature:0.2}).embedding.model,"qwen3-embedding:4b");
  for(const model of [null,""])assert.deepEqual(applyEmbeddingModel(chosen,{model}).embedding,{server:"ki-2",model:null});
  for(const input of [undefined,{},{model:5},{model:{}},{model:"a\nb"},{model:"x".repeat(201)}])
    assert.throws(()=>applyEmbeddingModel(chosen,input),{status:400});
  assert.equal(normalizeTaskConfig({...seed,embedding:{model:7}}).embedding.model,null);
});
