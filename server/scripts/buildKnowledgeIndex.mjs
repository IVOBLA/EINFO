// RAG-Index mit den Einstellungen der Config-Datenbank aufbauen (script/fullinstall.sh): Embedding-Server und
// Geo-Quelle wie bei „Ingest starten“ im Adminpanel. Der Aufbau selbst läuft als eigener Prozess ohne
// Datenbank-Zugangsdaten; Modell und Zeitlimits liest er aus server/.env (chatbot/scripts/build_index.mjs).
import "../utils/loadEnv.mjs";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {createConfigModuleStore} from "../services/configModuleStore.mjs";
import {databaseRegistry} from "../db/runtime.mjs";
import {chatbotIngestEnvironment} from "../utils/chatbotIngestEnvironment.mjs";

let env;
try{
  env=chatbotIngestEnvironment(await createConfigModuleStore("llmTasks").get());
}finally{
  await databaseRegistry.pauseAndDrain();
}
const builder=fileURLToPath(new URL("../../chatbot/scripts/build_index.mjs",import.meta.url));
process.exitCode=spawnSync(process.execPath,[builder],{env,stdio:"inherit"}).status??1;
