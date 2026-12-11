import {resolveAiBbox,validAiBbox} from "./aiGeographicScope.mjs";
import {readWeatherSettings,normalizeWeatherConfig} from "./weather/weatherConfig.js";
import {getScopedWeatherSummary} from "./weather/weatherService.js";
import {getScopedPegelSummary} from "./pegel/pegelService.js";

// Both summaries are produced with one authoritative area, even if an
// independently configured hydro acquisition area is larger.
export async function readAiRegionalContext(state,{scopeOnly=false,readSettings=readWeatherSettings,
  weatherSummary=getScopedWeatherSummary,pegelSummary=getScopedPegelSummary}={}) {
  const incident=state.details?.bbox;
  const hasIncident=validAiBbox(incident);
  // A known incident area does not depend on Config availability. If no
  // incident area exists, missing Config is fail-closed, never global data.
  const settings=scopeOnly&&hasIncident?null:await readSettings().catch(()=>null);
  const configured=Object.hasOwn(settings?.custom?.area || {}, "bbox") ? settings.custom.area.bbox : settings?.defaults?.area?.bbox;
  const bbox=resolveAiBbox(incident,configured);
  const key=JSON.stringify([state.scenario_id,state.generation,hasIncident?"incident":"weather",bbox]);
  if(scopeOnly || !bbox) return {key,bbox,weather:null,pegel:null};
  const [weather,pegel]=await Promise.all([
    Promise.resolve().then(()=>settings?weatherSummary(bbox,normalizeWeatherConfig(settings.custom,settings.defaults)):null).catch(()=>null),
    Promise.resolve().then(()=>pegelSummary(bbox)).catch(()=>null)
  ]);
  return {key,bbox,weather,pegel};
}
