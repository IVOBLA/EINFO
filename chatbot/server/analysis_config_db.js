import {chatbotDatabaseRegistry as registry} from "./database_registry.js";
import {cleanAiAnalysisConfig} from "../../server/utils/aiAnalysisConfig.mjs";
const allowed=new Set(["aiAnalysis","filteringRules"]);
export async function readAnalysisModule(module,read=(name)=>registry.configPool.query(
  "SELECT settings FROM public.chatbot_analysis_config WHERE module=$1",[name])){
  if(!allowed.has(module))throw Error("Unbekanntes Analyse-Modul");
  const row=(await read(module)).rows[0];
  if(!row?.settings||typeof row.settings!=="object"||Array.isArray(row.settings))throw Error("Analyse-Konfiguration nicht verfügbar");
  return row.settings;
}
export async function readAiAnalysisConfig(read){
  return cleanAiAnalysisConfig(await readAnalysisModule("aiAnalysis",read));
}
