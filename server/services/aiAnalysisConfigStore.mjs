import {createConfigModuleStore} from "./configModuleStore.mjs";
import {cleanAiAnalysisConfig} from "../utils/aiAnalysisConfig.mjs";
export function createAiAnalysisConfigStore(store=createConfigModuleStore("aiAnalysis")){
  return Object.freeze({
    async get(){return cleanAiAnalysisConfig(await store.get());},
    async save(patch,actor){
      if(!patch||typeof patch!=="object"||Array.isArray(patch))throw Object.assign(Error("Ungültige KI-Analyse-Konfiguration"),{status:400});
      return store.update(current=>cleanAiAnalysisConfig({...current,...patch,
        llmSummarization:{...current.llmSummarization,...patch.llmSummarization}}),actor);
    },
  });
}
export const aiAnalysisConfigStore=createAiAnalysisConfigStore();
