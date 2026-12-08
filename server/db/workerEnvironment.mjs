import {normalizeTaskConfig,resolveLlmServerUrl} from "../utils/llmTaskConfig.mjs";

// Do not pass server, owner/restore, or legacy DB credentials to AI subprocesses.
export function chatbotDatabaseEnvironment(source = process.env, { geoAccess = true } = {}) {
  const result = Object.fromEntries(Object.entries(source).filter(([key]) =>
    !/^(?:EINFO_DB_|EINFO_PG_|PG(?:HOST|PORT|DATABASE|USER|PASSWORD|PASSFILE|SERVICE|OPTIONS|SSLMODE|SSLROOTCERT|SSLCERT|SSLKEY)$)/.test(key)
  ));
  if (!geoAccess) return result;
  for (const suffix of ["INSTALLATION_ID", "HOST", "PORT", "SSL_MODE"]) {
    const key = "EINFO_DB_" + suffix;
    if (source[key] !== undefined) result[key] = source[key];
  }
  for (const role of ["GEO", "CONFIG"]) {
    for (const suffix of ["USER", "PASSWORD", "POOL_MAX", "STATEMENT_TIMEOUT_MS"]) {
      const value = source[`EINFO_DB_CHATBOT_${role}_${suffix}`];
      if (value !== undefined) result[`EINFO_DB_${role}_${suffix}`] = value;
    }
  }
  return result;
}

/** Index builder receives the resolved endpoint, never Config/Geo credentials. */
export function chatbotIngestEnvironment(settings,source=process.env){
  const config=normalizeTaskConfig(settings);
  const target=resolveLlmServerUrl(config,config.embedding.server);
  return {...chatbotDatabaseEnvironment(source,{geoAccess:false}),
    EINFO_INGEST_EMBED_BASE_URL:target||source.LLM_BASE_URL||"http://127.0.0.1:11434"};
}
