import {normalizeTaskConfig,resolveLlmServerUrl} from "./llmTaskConfig.mjs";
import {chatbotDatabaseEnvironment} from "../db/workerEnvironment.mjs";

/** Index builder receives the resolved endpoint, never Config/Geo credentials. */
export function chatbotIngestEnvironment(settings,source=process.env){
  const config=normalizeTaskConfig(settings);
  const target=resolveLlmServerUrl(config,config.embedding.server);
  return {...chatbotDatabaseEnvironment(source,{geoAccess:false}),
    EINFO_INGEST_EMBED_BASE_URL:target||source.LLM_BASE_URL||"http://127.0.0.1:11434"};
}
