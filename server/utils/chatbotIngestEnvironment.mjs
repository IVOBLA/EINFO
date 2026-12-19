import {normalizeTaskConfig,resolveLlmServerUrl} from "./llmTaskConfig.mjs";
import {chatbotDatabaseEnvironment} from "../db/workerEnvironment.mjs";

/**
 * Index builder receives the resolved endpoint, never Config/Geo credentials. Adressen, POI und Gebäude gehören nur
 * in den Index, wenn mindestens eine Aufgabe Geodaten aus dem RAG statt aus PostGIS liest.
 */
export function chatbotIngestEnvironment(settings,source=process.env){
  const config=normalizeTaskConfig(settings);
  const target=resolveLlmServerUrl(config,config.embedding.server);
  return {...chatbotDatabaseEnvironment(source,{geoAccess:false}),
    ...(Object.values(config.tasks).some(task=>task.geo.geoSource!=="db")?{EINFO_INGEST_GEO:"1"}:{}),
    EINFO_INGEST_EMBED_BASE_URL:target||source.LLM_BASE_URL||"http://127.0.0.1:11434"};
}
