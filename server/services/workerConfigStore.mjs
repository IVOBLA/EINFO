import {createConfigModuleStore} from "./configModuleStore.mjs";
import {cleanWorkerConfig} from "../utils/workerConfig.mjs";
export function createWorkerConfigStore(store=createConfigModuleStore("worker")){
  return Object.freeze({
    async get(){return cleanWorkerConfig(await store.get());},
    async save(patch,actor){
      if(!patch||typeof patch!=="object"||Array.isArray(patch))throw Object.assign(Error("Ungültige Worker-Konfiguration"),{status:400});
      return store.update(current=>cleanWorkerConfig({...current,...patch}),actor);
    },
  });
}
export const workerConfigStore=createWorkerConfigStore();
