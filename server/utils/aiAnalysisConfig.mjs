const invalid=()=>Object.assign(Error("Ungültige KI-Analyse-Konfiguration"),{status:400});
export function cleanAiAnalysisConfig(config){
  const llm=config?.llmSummarization;
  if(!config||typeof config!=="object"||Array.isArray(config)||
    typeof config.enabled!=="boolean"||typeof config.useRagContext!=="boolean"||
    !Number.isSafeInteger(config.intervalMinutes)||config.intervalMinutes<0||config.intervalMinutes>35791||
    !["rules","llm"].includes(config.contextMode)||!llm||typeof llm!=="object"||Array.isArray(llm)||
    typeof llm.enabled!=="boolean"||typeof llm.model!=="string"||!llm.model.trim()||llm.model.length>200||
    !Number.isSafeInteger(llm.maxTokens)||llm.maxTokens<1||llm.maxTokens>32768||
    typeof llm.temperature!=="number"||!Number.isFinite(llm.temperature)||llm.temperature<0||llm.temperature>2||
    !Number.isSafeInteger(llm.timeout)||llm.timeout<1||llm.timeout>600000)throw invalid();
  return {enabled:config.enabled,intervalMinutes:config.intervalMinutes,useRagContext:config.useRagContext,
    contextMode:config.contextMode,llmSummarization:{enabled:llm.enabled,model:llm.model.trim(),maxTokens:llm.maxTokens,
      temperature:llm.temperature,timeout:llm.timeout}};
}
