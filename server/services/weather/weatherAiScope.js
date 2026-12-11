import { geometryIntersectsAiBbox, inAiBbox } from "../aiGeographicScope.mjs";
import { subsetGrid, round } from "./weatherGrid.js";

// Remap every raster-indexed collection together; never reuse an area aggregate.
export function scopeWeatherState(state, bbox) {
  const indices = (state.grid?.points || []).flatMap((p, i) => inAiBbox(p, bbox) ? [i] : []);
  const remap = new Map(indices.map((old, i) => [old, i]));
  const take = a => indices.map(i => a?.[i] ?? null);
  const dataset = s => ({...s, values: take(s?.values)});
  const forecast = dataset(state.forecast);
  if (forecast.short) forecast.short = {...forecast.short, precip: take(forecast.short.precip), gust: take(forecast.short.gust)};
  // Old cache has no per-point blocks; omit instead of leaking whole-area values.
  forecast.blocks = (forecast.pointBlocks || []).map(({from,to,points}) => {
    const rows = take(points).filter(Boolean);
    const precip = rows.map(r => r.precip).filter(Number.isFinite);
    const gust = rows.map(r => r.gust).filter(Number.isFinite);
    return {from,to,precipMean:precip.length ? round(precip.reduce((a,b)=>a+b,0)/precip.length) : null,
      precipMax:precip.length ? round(Math.max(...precip)) : null, gustMax:gust.length ? round(Math.max(...gust),0) : null};
  });
  const byGemeinde = Object.fromEntries(Object.entries(state.warnings?.byGemeinde || {}).flatMap(([id,g])=>{
    const centreInside=inAiBbox(g,bbox);
    const regionInside=g.geometry?geometryIntersectsAiBbox(g.geometry,bbox):centreInside;
    // An intersecting polygon can have its representative point outside the
    // rectangle. Include its warning, not approximate centre measurements.
    return regionInside?[[id,{...g,measurementScoped:centreInside}]]:[];
  }));
  const items = (state.stations?.items || []).filter(p => inAiBbox(p,bbox));
  const measuredAt = items.map(s=>s.time).filter(t=>Number.isFinite(Date.parse(t))).sort().at(-1) || null;
  return {...state,
    grid: state.grid ? subsetGrid(state.grid, indices) : null,
    warnings: {...state.warnings, byGemeinde},
    measured: dataset(state.measured), nowcast: dataset(state.nowcast), forecast,
    stations: {...state.stations, items, measuredAt},
    incidents: (state.incidents || []).filter(p=>inAiBbox(p,bbox)),
    waters: (state.waters || []).map(w=>({...w,indices:w.indices.filter(i=>remap.has(i)).map(i=>remap.get(i))})).filter(w=>w.indices.length)
  };
}
