import {areaBlocks,statsOver} from "./weatherGrid.js";

const hour = 3600000;
const thresholdKeys = Object.freeze({
  "measured.precip24h":"precip24hMm","nowcast.precip3h":"precip3hMm",
  "forecast.precip48h":"precip48hMm","nowcast.gustMax":"gustKmh","forecast.gustMax":"gustKmh",
});
export function weatherEtbThreshold(cfg,source,metric){
  const value=cfg.thresholds?.[thresholdKeys[source+"."+metric]];
  return Number.isFinite(value)?value:null;
}
export function weatherEtbRuleOptions(cfg){
  return Object.fromEntries(Object.keys(thresholdKeys).map(key=>{
    const [source,metric]=key.split(".");
    return [key,{threshold:weatherEtbThreshold(cfg,source,metric),
      enabled:!!cfg.enabled&&!!cfg.datasets?.[source]?.enabled&&cfg.providers?.[source]!=="none"}];
  }));
}
const units = {temp:"°C",wind:"km/h",precip1h:"mm",precip24h:"mm",precipMax:"mm",precip3h:"mm",precip48h:"mm",gustMax:"km/h"};
const labels = {temp:"Temperatur",wind:"Wind",precip1h:"Niederschlag 1 h",precip24h:"Niederschlag 24 h",
  precipMax:"Maximaler Niederschlag im Zeitfenster",precip3h:"Niederschlag 3 h",precip48h:"Niederschlag 48 h",gustMax:"Maximale Böe im Zeitfenster"};

// Fixed UTC windows allow comparisons between successive runs for the same
// period. Keep only complete windows and compact area aggregates.
export function regionalForecastWindows(ts,ds,source,now) {
  const blockHours = source==="nowcast" ? 1 : 6;
  const duration = blockHours*hour;
  const start = Math.ceil(Number(now)/duration)*duration;
  const times = ts.timestamps.map(Date.parse);
  const step = times[1]-times[0];
  if (!(step>0 && step<=duration) || !times.every((t,i)=>Number.isFinite(t) && (!i || t-times[i-1]===step))) return [];
  const availableUntil=times.at(-1);
  const windows=areaBlocks(ts,ds,{now:new Date(start),hours:source==="nowcast"?3:ds.hours||48,blockHours,precipIntervalEnd:true})
    .filter(block=>Date.parse(block.from)>=times[0] && Date.parse(block.to)<=availableUntil);
  const extended=source==="nowcast"?3:48;
  const extendedStart=Math.max(times[0],Math.ceil(Number(now)/step)*step);
  if(extendedStart+extended*hour<=availableUntil){
    windows.push(...areaBlocks(ts,ds,{now:new Date(extendedStart),hours:extended,blockHours:extended,precipIntervalEnd:true})
      .map(block=>({...block,extended})));
  }
  return windows.map(block=>{
    const indices=times.flatMap((time,index)=>time>=Date.parse(block.from)&&time<Date.parse(block.to)?[index]:[]);
    const precipIndices=times.flatMap((time,index)=>time>Date.parse(block.from)&&time<=Date.parse(block.to)?[index]:[]);
    const complete=(param,selected)=>selected.length>0&&ts.series.every(series=>selected.every(index=>Number.isFinite(series?.[param]?.[index])));
    return {...block,precipMax:complete(ds.params.precip,precipIndices)?block.precipMax:null,
      gustMax:complete(ds.params.gust,indices)?block.gustMax:null};
  });
}

export function projectWeatherEtb(state,cfg) {
  if (!cfg.enabled || state.disabled || !state.grid) return {warnings:null,metrics:[],places:[],bbox:null,region:null};
  const places = Object.values(state.places);
  const groups = Object.values(state.warnings.byGemeinde);
  const valid = groups.every(g=>!g.stale && Array.isArray(g.warnings) && g.warnings.every(w=>
    typeof w.id==="string" && w.id.length>0 && Number.isFinite(w.level) &&
    (!w.start || Number.isFinite(Date.parse(w.start))) && (!w.end || Number.isFinite(Date.parse(w.end)))));
  const warnings = cfg.warnings.enabled && cfg.providers.warnings!=="none" && !state.warnings.error && valid &&
    groups.length>0 ? {provider:cfg.providers.warnings,updatedAt:state.warnings.updatedAt,groups} : null;
  const metrics = [];
  function add(source,metric,value,threshold,extra={}) {
    const data=state[source];
    if (!Number.isFinite(value)) return;
    metrics.push({source,metric,value,key:"gebiet",name:labels[metric],unit:units[metric],provider:data.provider,
      observedAt:data.observedAt || data.updatedAt,area:[],regionName:cfg.area.name,thresholds:Number.isFinite(threshold)?[threshold]:[],...extra});
  }
  for (const source of ["measured","nowcast","forecast"]) {
    const data=state[source];
    if (!cfg.datasets[source].enabled || cfg.providers[source]==="none" || data.provider!==cfg.providers[source] || data.error ||
        (data.maxRunAgeMinutes>0 && data.referenceTime && Date.now()-Date.parse(data.referenceTime)>data.maxRunAgeMinutes*60000)) continue;
    if (source==="measured") {
      const indices=data.values.map((_,i)=>i);
      for (const metric of ["precip1h","precip24h","temp","wind"]) {
        const {max,mean,n}=statsOver(data.values,metric,indices) || {};
        add(source,metric,metric==="temp"?mean:max,weatherEtbThreshold(cfg,source,metric),
          {partial:n!==indices.length});
      }
    } else for (const block of data.etbWindows || []) {
      const period={start:block.from,end:block.to};
      if(block.extended===3)add(source,"precip3h",block.precipMax,weatherEtbThreshold(cfg,source,"precip3h"),period);
      else if(block.extended===48)add(source,"precip48h",block.precipMax,weatherEtbThreshold(cfg,source,"precip48h"),period);
      else {
        add(source,"precipMax",block.precipMax,undefined,period);
        add(source,"gustMax",block.gustMax,weatherEtbThreshold(cfg,source,"gustMax"),period);
      }
    }
  }
  return {warnings,metrics,places,bbox:cfg.area.bbox,region:state.geoKey};
}
