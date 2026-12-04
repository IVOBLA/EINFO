import {readFile} from "node:fs/promises";
import {createConfigModuleStore} from "../services/configModuleStore.mjs";
import {databaseRegistry} from "../db/runtime.mjs";
import {normalizeTaskConfig,applyTaskUpdates} from "../../chatbot/server/config.js";

const [profile,chatModel,summaryModel]=process.argv.slice(2);
try {
  if(!profile||!chatModel||!summaryModel)throw new Error("KI-Profil und Modelle fehlen");
  const defaults=normalizeTaskConfig(JSON.parse(await readFile(new URL("../db/seeds/task-config.json",import.meta.url),"utf8")));
  const store=createConfigModuleStore("llmTasks");
  await store.update(raw=>{
    let next=normalizeTaskConfig(raw);
    const cpu=profile.startsWith("cpu")||profile==="minimal";
    for(const [key,task] of Object.entries(defaults.tasks)){
      const updates={
        timeout:cpu?Math.min(Math.max(task.timeout*3,600000),1800000):task.timeout,
        numGpu:profile==="gpu"&&!["chat","situation-question"].includes(key)?task.numGpu:null
      };
      if(["chat","situation-question"].includes(key))updates.model=chatModel;
      if(key==="summarization")updates.model=summaryModel;
      next=applyTaskUpdates(next,key,updates);
    }
    return next;
  },"installer");
}finally{
  await databaseRegistry.pauseAndDrain();
}
