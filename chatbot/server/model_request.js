// Shared production model options and simulation envelope.
import {simulationFormat} from "./simulation_contract.js";
export function buildModelRequestOptions(taskConfig, overrides = {}, numBatch = 512) {
  return {
    temperature: overrides.temperature ?? taskConfig.temperature,
    seed: overrides.seed ?? Math.floor(Math.random() * 1000000),
    num_ctx: overrides.numCtx ?? taskConfig.numCtx,
    num_batch: numBatch,
    // null/leer = Ollama entscheidet selbst, wie viele Layer auf die GPU passen (wichtig für große MoE-Modelle)
    num_gpu: Number.isFinite(overrides.numGpu ?? taskConfig.numGpu) ? (overrides.numGpu ?? taskConfig.numGpu) : undefined,
    num_predict: overrides.maxTokens ?? taskConfig.maxTokens,
    top_p: overrides.topP ?? taskConfig.topP,
    top_k: overrides.topK ?? taskConfig.topK,
    repeat_penalty: overrides.repeatPenalty ?? taskConfig.repeatPenalty,
    stop: overrides.stop ?? ["```", "<|eot_id|>", "</s>"]
  };
}

export function buildSimulationRequest(systemPrompt,userPrompt,phase,activeRoles=[]){
  const format=simulationFormat(phase,{activeRoles});
  const content=systemPrompt+"\nVERBINDLICHER AUSGABEVERTRAG (hat Vorrang vor abweichenden Formatbeispielen): "+JSON.stringify(format)
    +"\nAufgaben sind ausschließlich Lesekontext. Keine Aufgabenoperationen. Nur vollständiges JSON.";
  return {format,messages:[{role:"system",content},{role:"user",content:userPrompt}]};
}
