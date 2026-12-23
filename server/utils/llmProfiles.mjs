// Modelle und Einstellungen je KI-Profil. Der Installer (script/fullinstall.sh) wendet sie über
// server/scripts/applyLlmProfile.mjs auf die Config-Datenbank an – bei der Neuinstallation und mit --nur-modelle.
import {applyTaskUpdates,normalizeTaskConfig,LOCAL_LLM_SERVER_ID} from "./llmTaskConfig.mjs";

const CHAT_TASKS=new Set(["chat","situation-question"]);
// Werte, die zum Modell gehören. RAG, Geo, Server und Denkmodus bleiben wie im Adminpanel eingestellt.
const MODEL_VALUES=["temperature","maxTokens","timeout","numCtx","topP","topK","repeatPenalty"];

// Referenz-NUC (RTX 4070 mit 8 GB VRAM, 32 GB RAM): ein Modell für alle Textaufgaben. Kontextgröße und GPU-Schichten
// müssen überall gleich sein – bei jeder Abweichung lädt Ollama das Modell (18 GB) beim Aufgabenwechsel neu.
// numGpu null = Ollama verteilt das MoE-Modell selbst auf GPU und RAM. Top P/Top K/Repeat Penalty laut Gemma-Vorgabe.
const GPU={numGpu:null,numCtx:16384,topP:0.95,topK:64,repeatPenalty:1};
const GPU_TASKS={
  start:{...GPU,temperature:0.05,maxTokens:4000,timeout:600000},
  operations:{...GPU,temperature:0.05,maxTokens:4000,timeout:600000},
  chat:{...GPU,temperature:0.4,maxTokens:2048,timeout:240000},
  analysis:{...GPU,temperature:0.2,maxTokens:4000,timeout:400000},
  "situation-question":{...GPU,temperature:0.3,maxTokens:2048,timeout:240000},
  summarization:{...GPU,temperature:0.3,maxTokens:1500,timeout:240000},
  default:{...GPU,temperature:0.1,maxTokens:2048,timeout:240000}
};

/**
 * Setzt Modelle und modellabhängige Werte aller lokalen Aufgaben auf das gewählte KI-Profil.
 * @param {object} raw - gespeicherte Task-Konfiguration
 * @param {object} options
 * @param {object} options.seed - Auslieferungswerte (server/db/seeds/task-config.json)
 * @param {string} options.profile - gpu | gpu-klein | cpu | cpu-klein | minimal
 * @param {string} options.chatModel
 * @param {string} [options.simModel] - Basis von einfo-balanced/einfo-analysis. Gleich chatModel: Simulation und
 *   Lageanalyse laufen direkt auf dem Chat-Modell.
 * @param {string} [options.summaryModel] - leer = Chat-Modell
 * @param {string} [options.scanModel] - leer = Scan-Modell nicht ändern
 * @returns {{config:object, skipped:string[]}} skipped: Aufgaben auf einem anderen Ollama-Server. Dort sind eigene
 *   Modelle installiert, deshalb bleiben sie unverändert.
 */
export function applyLlmProfile(raw,{seed,profile,chatModel,simModel,summaryModel,scanModel}){
  const cpu=profile.startsWith("cpu")||profile==="minimal";
  const skipped=[];
  let config=normalizeTaskConfig(raw);
  // Der Installer trägt das Embedding-Modell in server/.env ein und baut damit den Index auf
  config={...config,embedding:{...config.embedding,model:null}};
  for(const [key,base] of Object.entries(normalizeTaskConfig(seed).tasks)){
    if(config.tasks[key].server!==LOCAL_LLM_SERVER_ID){skipped.push(key);continue;}
    const simulation=!CHAT_TASKS.has(key)&&!["summarization","scan"].includes(key);
    let model=base.model;                                        // einfo-balanced / einfo-analysis
    if(CHAT_TASKS.has(key)||(simulation&&simModel===chatModel))model=chatModel;
    else if(key==="summarization")model=summaryModel||chatModel;
    else if(key==="scan")model=scanModel||config.tasks.scan.model;

    let values=Object.fromEntries(MODEL_VALUES.map(name=>[name,base[name]]));
    values.numGpu=profile==="gpu"&&simulation?base.numGpu:null;
    if(cpu)values.timeout=Math.min(Math.max(base.timeout*3,600000),1800000);
    if(profile==="gpu"&&model===chatModel&&GPU_TASKS[key])values=GPU_TASKS[key];
    config=applyTaskUpdates(config,key,{model,...values});
  }
  return {config,skipped};
}
