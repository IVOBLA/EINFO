// KI-Profile des Installers: Modelle und Einstellungen je Aufgabe, Ollama-Einstellungen, Embedding-Modell
import {readFile} from "node:fs/promises";
import {spawnSync} from "node:child_process";
import {test} from "node:test";
import assert from "node:assert/strict";
import {applyLlmProfile} from "../utils/llmProfiles.mjs";
import {applyLlmServers,applyTaskUpdates,normalizeTaskConfig} from "../utils/llmTaskConfig.mjs";

const seed=JSON.parse(await readFile(new URL("../db/seeds/task-config.json",import.meta.url),"utf8"));
const defaults=normalizeTaskConfig(seed).tasks;
const TEXT_TASKS=["start","operations","chat","analysis","situation-question","summarization","default"];
const gpu={seed,profile:"gpu",chatModel:"gemma4:26b",simModel:"gemma4:26b",summaryModel:"gemma4:26b",scanModel:"qwen3-vl:8b"};

test("Profil gpu: ein Modell mit gleichen Ladeoptionen für alle Textaufgaben (kein Neuladen beim Wechsel)",()=>{
  const {config,skipped}=applyLlmProfile(seed,gpu);
  assert.deepEqual(skipped,[]);
  for(const key of TEXT_TASKS){
    const {model,numGpu,numCtx,topP,topK,repeatPenalty}=config.tasks[key];
    assert.deepEqual({model,numGpu,numCtx,topP,topK,repeatPenalty},
      {model:"gemma4:26b",numGpu:null,numCtx:16384,topP:0.95,topK:64,repeatPenalty:1},key);
  }
  assert.equal(config.tasks.operations.temperature,0.05);
  assert.equal(config.tasks.chat.temperature,0.4);
  assert.equal(config.tasks.scan.model,"qwen3-vl:8b");
  assert.equal(config.tasks.scan.numCtx,defaults.scan.numCtx);
});

test("RAG, Geo und Denkmodus bleiben wie im Adminpanel eingestellt; ohne Scan-Modell bleibt auch der Scan",()=>{
  const custom=applyTaskUpdates(applyTaskUpdates(seed,"chat",{think:true,rag:{knowledgeTopK:3},geo:{geoScope:"GLOBAL"}}),"scan",{model:"eigenes-vision"});
  const {tasks}=applyLlmProfile(custom,{...gpu,scanModel:""}).config;
  assert.equal(tasks.chat.think,true);
  assert.equal(tasks.chat.rag.knowledgeTopK,3);
  assert.equal(tasks.chat.geo.geoScope,"GLOBAL");
  assert.equal(tasks.analysis.think,false);
  assert.equal(tasks.scan.model,"eigenes-vision");
});

test("Aufgaben auf einem anderen Ollama-Server bleiben unverändert",()=>{
  const remote=applyLlmServers(seed,{servers:[{id:"ki-2",label:"KI 2",baseUrl:"http://10.0.0.2:11434"}],taskServers:{analysis:"ki-2"}});
  const {config,skipped}=applyLlmProfile(remote,gpu);
  assert.deepEqual(skipped,["analysis"]);
  assert.deepEqual(config.tasks.analysis,remote.tasks.analysis);
  assert.equal(config.tasks.chat.model,"gemma4:26b");
});

test("Eigenes Simulationsmodell und andere Profile: bisherige Modelle und Werte, auch beim Zurückwechseln von gpu",()=>{
  const separate=applyLlmProfile(seed,{...gpu,simModel:"qwen2.5:14b"}).config.tasks;
  for(const key of ["start","operations","analysis","default"])
    assert.deepEqual(separate[key],defaults[key],key);
  assert.equal(separate.chat.numCtx,16384);

  const small=applyLlmProfile(applyLlmProfile(seed,gpu).config,
    {seed,profile:"cpu-klein",chatModel:"gemma4:e4b",simModel:"qwen2.5:7b",summaryModel:"gemma4:e4b"}).config.tasks;
  assert.equal(small.chat.model,"gemma4:e4b");
  assert.equal(small.chat.numCtx,defaults.chat.numCtx);
  assert.equal(small.analysis.model,"einfo-analysis");
  assert.equal(small.operations.numCtx,defaults.operations.numCtx);
  for(const key of TEXT_TASKS)assert.equal(small[key].numGpu,null,key);
  assert.equal(small.chat.timeout,720000,"Zeitlimit ohne GPU verdreifacht");
  assert.equal(small.operations.timeout,1800000,"höchstens 30 min");
  assert.equal(small.scan.model,"qwen3-vl:8b","Scan-Modell bleibt beim Profilwechsel");
});

// Funktionen aus dem Installer ohne Installation ausführen
const installer=await readFile(new URL("../../script/fullinstall.sh",import.meta.url),"utf8");
const bashAvailable=process.platform==="linux"&&spawnSync("bash",["--version"]).status===0;
function bash(functions,script,env={}){
  const source=functions.map(name=>installer.match(new RegExp(`^${name}\\(\\) \\{\\n[\\s\\S]*?^\\}`,"m"))?.[0]);
  assert.ok(source.every(Boolean),functions.join(", "));
  const result=spawnSync("bash",["-c",`set -euo pipefail\n${source.join("\n")}\n${script}`],{encoding:"utf8",env:{PATH:process.env.PATH,...env}});
  return {status:result.status,out:result.stdout.trim(),err:result.stderr};
}

test("Installer: Profil gpu lädt ein gemeinsames Modell dauerhaft, --chat-model gilt auch für die Simulation",{skip:!bashAvailable},()=>{
  const choose=(env)=>{
    const run=bash(["ki_profile_models","choose_ki_profile","ollama_service_config"],`
      detect_hardware(){ GPU_NAME=x; VRAM_KNOWN=true; VRAM_GB=8; RAM_GB=32; CPU_CORES=16; DISK_FREE_GB=500; }
      recommend_profile(){ echo gpu; }; info(){ :; }; ok(){ :; }; warn(){ echo "WARN $*"; }; die(){ echo "$*" >&2; exit 1; }
      ASSUME_YES=true; CHAT_MODEL="\${CHAT_MODEL:-}"; SIM_MODEL="\${SIM_MODEL:-}"
      choose_ki_profile; echo "$CHAT_MODEL|$SIM_MODEL|$SUMMARY_MODEL|$SCAN_MODEL"; ollama_service_config`,env);
    assert.equal(run.status,0,run.err);
    const [models,...config]=run.out.split("\n").filter(line=>line.includes("|")||line.startsWith("Environment="));
    return {models,config:config.map(line=>line.replace("Environment=",""))};
  };
  const standard=choose({KI_PROFIL:"gpu"});
  assert.equal(standard.models,"gemma4:26b|gemma4:26b||qwen3-vl:8b");
  for(const setting of ["OLLAMA_HOST=127.0.0.1:11434","OLLAMA_MAX_LOADED_MODELS=2","OLLAMA_KEEP_ALIVE=-1","OLLAMA_FLASH_ATTENTION=1","OLLAMA_KV_CACHE_TYPE=q8_0"])
    assert.ok(standard.config.includes(setting),setting);
  assert.match(choose({KI_PROFIL:"gpu",CHAT_MODEL:"qwen3.6:35b"}).models,/^qwen3\.6:35b\|qwen3\.6:35b\|/);
  const separate=choose({KI_PROFIL:"gpu",SIM_MODEL:"qwen2.5:14b"});
  assert.match(separate.models,/^gemma4:26b\|qwen2\.5:14b\|/);
  assert.ok(separate.config.includes("OLLAMA_KEEP_ALIVE=30m"));
  const small=choose({KI_PROFIL:"gpu-klein"});
  assert.equal(small.models,"gemma4:12b|qwen2.5:7b|llama3.1:8b|");
  assert.equal(small.config.some(line=>line.startsWith("OLLAMA_KV_CACHE_TYPE")),false);
});

test("Installer: nur ältere Ollama-Versionen werden aktualisiert",{skip:!bashAvailable},()=>{
  const minimum=installer.match(/^OLLAMA_MIN_VERSION="(.+)"/m)?.[1];
  assert.match(minimum,/^\d+\.\d+\.\d+$/);
  const outdated=(output)=>bash(["ollama_outdated"],`ollama(){ printf '%s\\n' "$OUTPUT"; }
    if ollama_outdated; then echo ja; else echo nein; fi`,{OUTPUT:output,OLLAMA_MIN_VERSION:minimum}).out;
  assert.equal(outdated("ollama version is 0.9.6"),"ja");
  assert.equal(outdated("ollama version is 0.30.10"),"ja");
  assert.equal(outdated(`ollama version is ${minimum}`),"nein");
  assert.equal(outdated("Warning: could not connect to a running Ollama instance\nWarning: client version is 1.2.0"),"nein");
  assert.equal(outdated("unbekannt"),"nein","ohne erkennbare Version nichts verändern");
});

test("Adminpanel erkennt einen Index, der nicht zum eingestellten Embedding-Modell passt",async()=>{
  const {knowledgeIndexStatus}=await import("../chatbotRunner.js");
  const previous=process.env.LLM_EMBED_MODEL;
  try{
    process.env.LLM_EMBED_MODEL="anderes-modell";
    const {builtWith,...status}=await knowledgeIndexStatus();
    assert.deepEqual([status.embedModel,status.fits],["anderes-modell",false]);
    assert.ok(status.files>0&&status.chunks>=status.files);
    process.env.LLM_EMBED_MODEL=builtWith+":latest";
    assert.equal((await knowledgeIndexStatus()).fits,true);
  }finally{
    if(previous===undefined)delete process.env.LLM_EMBED_MODEL;else process.env.LLM_EMBED_MODEL=previous;
  }
});

test("Installer: Embedding-Modell und Index-Aufbau gehören zusammen, Einstellungen aus der Config-Datenbank",()=>{
  const setup=installer.match(/^setup_ai\(\) \{\n[\s\S]*?^\}/m)?.[0];
  const order=['ollama pull "$EMBED_MODEL"','set_env LLM_EMBED_MODEL "$EMBED_MODEL"',"app_db_script buildKnowledgeIndex.mjs"].map(text=>setup.indexOf(text));
  assert.ok(order.every(index=>index>0)&&order[0]<order[1]&&order[1]<order[2],String(order));
});

test("KI-Profil des Installers setzt die Auswahl des Embedding-Modells auf server/.env zurück",()=>{
  const chosen={...seed,embedding:{server:"local",model:"qwen3-embedding:4b"}};
  assert.deepEqual(applyLlmProfile(chosen,gpu).config.embedding,{server:"local",model:null});
});
