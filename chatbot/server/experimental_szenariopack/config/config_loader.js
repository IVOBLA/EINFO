import {chatbotDatabaseRegistry} from "../../database_registry.js";
export async function readExperimentalModule(module){
  const row=(await chatbotDatabaseRegistry.configPool.query(
    "SELECT settings FROM public.chatbot_experimental_scenarios WHERE module=$1",[module]
  )).rows[0];
  if(!row?.settings||typeof row.settings!=="object")throw Error("ScenarioPack-Konfiguration nicht verfügbar");
  return row.settings;
}
export const getExperimentalConfig=()=>readExperimentalModule("experimentalScenarioConfig");

// Execution selection is held only for the running exercise; settings remain in Config.
let experimentalExecution=false;
export const isExperimentalExecution=()=>experimentalExecution;
export const setExperimentalExecution=enabled=>{experimentalExecution=enabled===true;};
