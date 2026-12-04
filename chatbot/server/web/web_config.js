// Runtime web policy comes only from its narrow read-only Config projection.
// The Ollama provider token is supplied by the protected service environment;
// it is never included in Config settings or API responses.
import {chatbotDatabaseRegistry as registry} from "../database_registry.js";
import {WEB_SEARCH_DEFAULTS,cleanWebSearchConfig} from "../../../server/utils/webSearchConfig.mjs";
import {logError} from "../logger.js";
export const DEFAULT_WEB_CONFIG=WEB_SEARCH_DEFAULTS;
const unavailable=()=>({...structuredClone(WEB_SEARCH_DEFAULTS),enabled:false,
  geocoding:{...WEB_SEARCH_DEFAULTS.geocoding,nominatimEnabled:false},ollamaApiKey:""});
export async function getWebConfig(read=()=>registry.configPool.query("SELECT settings FROM public.chatbot_web_config")){
  try{
    const result=await read();
    if(result.rows?.length!==1)throw Error("Websuch-Konfiguration fehlt");
    const cfg=cleanWebSearchConfig(result.rows[0].settings);
    const envSwitch=process.env.WEB_SEARCH_ENABLED;
    return {...cfg,enabled:cfg.enabled&&envSwitch!=="0"&&envSwitch!=="false",
      ollamaApiKey:process.env.OLLAMA_API_KEY||""};
  }catch{
    logError("Web-Konfiguration nicht verfügbar – Websuche und Online-Geocoding deaktiviert");
    return unavailable();
  }
}
export function isZeitgebunden(text,cfg=DEFAULT_WEB_CONFIG){
  const t=String(text||"").toLowerCase();
  return cfg.zeitgebundenKeywords.some(kw=>t.includes(String(kw).toLowerCase()));
}
