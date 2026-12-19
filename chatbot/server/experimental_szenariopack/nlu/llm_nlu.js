import { callLLMForChat } from "../../llm_client.js";
import { extractJsonObject } from "../../json_sanitizer.js";
import { normalizeNluResult, buildDefaultResult } from "./nlu_schema.js";
export async function parseWithLlm(text,config) {
  const llmConfig=config?.nlu?.llm||{};
  try {
    if (!llmConfig.system_prompt || !llmConfig.options) {
      return buildDefaultResult();
    }
    const response = await callLLMForChat(
      llmConfig.system_prompt,
      String(text || ""),
      { ...llmConfig.options, think: false }
    );
    const parsed = extractJsonObject(response);
    return normalizeNluResult(parsed);
  } catch {
    return buildDefaultResult();
  }
}
