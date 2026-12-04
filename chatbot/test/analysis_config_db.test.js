import {describe,expect,it} from "vitest";
import {readAnalysisModule,readAiAnalysisConfig} from "../server/analysis_config_db.js";
import {loadFilteringRules} from "../server/filtering_engine.js";
describe("Chatbot analysis config uses only the scoped DB reader",()=>{
  it("rejects missing settings instead of inventing defaults",async()=>{
    const unavailable=async()=>({rows:[]});
    await expect(readAiAnalysisConfig(unavailable)).rejects.toThrow("nicht verfügbar");
    await expect(loadFilteringRules(unavailable)).rejects.toThrow("nicht verfügbar");
    await expect(readAnalysisModule("worker",unavailable)).rejects.toThrow("Unbekanntes");
  });
  it("reads explicitly disabled AI and filtering settings",async()=>{
    const config={enabled:false,intervalMinutes:0,useRagContext:false,contextMode:"rules",llmSummarization:{enabled:false,model:"local",maxTokens:1500,temperature:0,timeout:60000}};
    expect(await readAiAnalysisConfig(async module=>{expect(module).toBe("aiAnalysis");return {rows:[{settings:config}]};})).toEqual(config);
    const rules={version:"1",rules:{R5:{enabled:false}},limits:{}};
    expect(await loadFilteringRules(async module=>{expect(module).toBe("filteringRules");return {rows:[{settings:rules}]};})).toEqual(rules);
  });
});
