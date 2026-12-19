// KI-Profil des Installers auf die Config-Datenbank anwenden (script/fullinstall.sh, Modelle: ki_profile_models).
// Aufruf: applyLlmProfile.mjs <profil> <chat> <zusammenfassung> [simulation] [scan]
import {readFile} from "node:fs/promises";
import {createConfigModuleStore} from "../services/configModuleStore.mjs";
import {databaseRegistry} from "../db/runtime.mjs";
import {applyLlmProfile} from "../utils/llmProfiles.mjs";
import {LOCAL_LLM_SERVER_ID} from "../utils/llmTaskConfig.mjs";

const [profile,chatModel,summaryModel,simModel,scanModel]=process.argv.slice(2);
try {
  if(!profile||!chatModel||!summaryModel)throw new Error("KI-Profil und Modelle fehlen");
  const seed=JSON.parse(await readFile(new URL("../db/seeds/task-config.json",import.meta.url),"utf8"));
  const store=createConfigModuleStore("llmTasks");
  let applied;
  await store.update(raw=>{
    applied=applyLlmProfile(raw,{seed,profile,chatModel,simModel,summaryModel,scanModel});
    return applied.config;
  },"installer");
  const {config,skipped}=applied;
  const label=id=>config.servers.find(server=>server.id===id)?.label||id;
  if(skipped.length)
    console.log(`[HINWEIS] Unverändert, weil auf einem anderen Ollama-Server: ${skipped.map(key=>`${key} (${label(config.tasks[key].server)})`).join(", ")}`);
  if(config.embedding.server!==LOCAL_LLM_SERVER_ID)
    console.log(`[HINWEIS] Embeddings laufen auf „${label(config.embedding.server)}“: dort muss das Embedding-Modell aus server/.env (LLM_EMBED_MODEL) installiert sein.`);
  if(config.globalModelOverride)
    console.log(`[HINWEIS] Das globale Modell „${config.globalModelOverride}“ übersteuert alle Aufgaben (Adminpanel → KI-Modell-Verwaltung).`);
}finally{
  await databaseRegistry.pauseAndDrain();
}
