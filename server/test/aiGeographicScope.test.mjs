import test from "node:test";
import assert from "node:assert/strict";
import {resolveAiBbox,inAiBbox,geometryIntersectsAiBbox} from "../services/aiGeographicScope.mjs";
import {scopeWeatherState} from "../services/weather/weatherAiScope.js";
import {buildSummary} from "../services/weather/weatherSummary.js";
const bbox=[13,46,14,47],fallback=[12,45,15,48];
test("Einsatz-BBox hat Vorrang, ungültige BBox fällt zurück, beide ungültig sperrt",()=>{
  assert.deepEqual(resolveAiBbox(bbox,fallback),bbox);
  for(const invalid of [null,[],[14,46,13,47],[13,46,14,91],["13",46,14,47]]) assert.deepEqual(resolveAiBbox(invalid,fallback),fallback);
  assert.equal(resolveAiBbox(null,null),null);
  assert.equal(inAiBbox({lat:null,lon:13.4},bbox),false);
  assert.equal(inAiBbox({lat:46,lon:13},bbox),true);
});
test("Wetter-Raster, Stationsalter, Warnungen und Einzugsgebiete werden vor Aggregation gefiltert",()=>{
  const inner={lat:46.5,lon:13.5},outer={lat:48,lon:15};
  const now=new Date("2026-12-10T12:00Z");
  const w={id:"warn",typeName:"Regen",level:1,levelName:"gelb",start:"2026-12-10T11:00Z",end:"2026-12-10T15:00Z"};
  const state={grid:{points:[outer,inner],dLat:0.1,dLon:0.1,spacingKm:1},
    warnings:{byGemeinde:{a:{...outer,name:"EXTERN",warnings:[{...w,id:"outside"}]},b:{...inner,name:"INTERN",warnings:[w]},c:{name:"UNBEKANNT",warnings:[w]}}},
    measured:{values:[{precip24h:999,temp:99},{precip24h:10,temp:5}]},
    forecast:{values:[{precip48h:999},{precip48h:20}],blocks:[{precipMax:999}],pointBlocks:[{from:now.toISOString(),to:"2026-12-10T18:00Z",points:[{precip:999,gust:999},{precip:20,gust:30}]}]},
    nowcast:{values:[{precip3h:999},{precip3h:3}]},waters:[{name:"Wasser",areaKm2:2,indices:[0,1]}],
    stations:{items:[{...outer,name:"EXTERN",time:"2026-12-10T12:00Z"},{...inner,name:"INTERN",time:"2026-12-10T11:45Z"}]},
    incidents:[{...outer,title:"EXTERN"},{...inner,title:"INTERN"}]};
  const scoped=scopeWeatherState(state,bbox);
  const result=buildSummary(scoped,{area:{bbox},thresholds:{precip24hMm:50,precip3hMm:20,precip48hMm:50,gustKmh:80},ai:{},stations:{enabled:true}},now);
  assert.equal(result.area.precip24h.mean,10);
  assert.equal(result.area.precip24h.max,10);
  assert.equal(result.waters[0].precip24h,10);
  assert.equal(result.blocks[0].precipMax,20);
  assert.equal(result.sources.stations.ageMinutes,15);
  assert.equal(result.warnings.length,1);
  assert.equal(result.incidents.length,1);
  assert.doesNotMatch(result.text,/EXTERN|UNBEKANNT|999/);
  assert.equal(state.grid.points.length,2);
  assert.equal(state.forecast.blocks[0].precipMax,999);
});
test("gemeinsamer Kontext verwendet genau einen Bereich und invalidiert erweiterte, ersetzte sowie entfernte BBox",async()=>{
  const {readAiRegionalContext}=await import("../services/aiRegionalContext.mjs");
  const {default:defaults}=await import("../db/seeds/weather.defaults.json",{with:{type:"json"}});
  const calls=[];
  const opts={readSettings:async()=>({custom:{area:{bbox:fallback}},defaults}),
    weatherSummary:box=>{calls.push(box);return {box};},
    pegelSummary:async box=>{calls.push(box);return {box};}};
  const state={scenario_id:"ci",generation:"g",details:{bbox}};
  const first=await readAiRegionalContext(state,opts);
  assert.deepEqual(calls,[bbox,bbox]);
  assert.deepEqual(first.weather.box,first.pegel.box);
  const second=await readAiRegionalContext({...state,details:{}},opts);
  assert.deepEqual(second.bbox,fallback);
  assert.notEqual(first.key,second.key);
  const none=await readAiRegionalContext({...state,details:{}},{...opts,readSettings:async()=>({custom:{area:{bbox:null}},defaults})});
  assert.equal(none.weather,null);assert.equal(none.pegel,null);assert.equal(none.bbox,null);
  assert.notEqual(second.key,none.key);
});

test("Warnregionen mit außerhalb liegendem Schwerpunkt werden bei Überschneidung berücksichtigt",()=>{
  const region={type:"Polygon",coordinates:[[[13.7,46.3],[15,46.3],[15,48],[13.7,48],[13.7,46.3]]]};
  const outer={type:"Polygon",coordinates:[[[15,46],[16,46],[16,48],[15,48],[15,46]]]};
  const hole={type:"Polygon",coordinates:[[[10,40],[20,40],[20,50],[10,50],[10,40]],[[12,45],[15,45],[15,48],[12,48],[12,45]]]};
  assert.equal(geometryIntersectsAiBbox(region,bbox),true);
  assert.equal(geometryIntersectsAiBbox(outer,bbox),false);
  assert.equal(geometryIntersectsAiBbox(hole,bbox),false);
  const scoped=scopeWeatherState({warnings:{byGemeinde:{a:{name:"Rand",lat:48,lon:15,geometry:region,warnings:[{}]},b:{name:"Außen",lat:48,lon:15,geometry:outer,warnings:[{}]}}}},bbox);
  assert.deepEqual(Object.keys(scoped.warnings.byGemeinde),["a"]);
  assert.equal(scoped.warnings.byGemeinde.a.measurementScoped,false);
});
