import {resolveAiBbox,validAiBbox} from "./aiGeographicScope.mjs";
import {readWeatherSettings,normalizeWeatherConfig} from "./weather/weatherConfig.js";
import {getScopedWeatherSummary} from "./weather/weatherService.js";
import {getScopedPegelSummary} from "./pegel/pegelService.js";

// Both summaries are produced with one authoritative area, even if an
// independently configured hydro acquisition area is larger.
export async function readAiRegionalContext(state,{scopeOnly=false}={}) {
  const {custom,defaults}=await readWeatherSettings();
  const configured=Object.hasOwn(custom?.area || {}, "bbox") ? custom.area.bbox : defaults?.area?.bbox;
  const incident=state.details?.bbox;
  const bbox=resolveAiBbox(incident,configured);
  const key=JSON.stringify([state.scenario_id,state.generation,validAiBbox(incident)? "incident":"weather",bbox]);
  if(scopeOnly || !bbox) return {key,bbox,weather:null,pegel:null};
  const cfg=normalizeWeatherConfig(custom,defaults);
  const [weather,pegel]=await Promise.all([getScopedWeatherSummary(bbox,cfg),getScopedPegelSummary(bbox)]);
  return {key,bbox,weather,pegel};
}
