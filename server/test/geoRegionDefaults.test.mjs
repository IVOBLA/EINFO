import test from "node:test";
import assert from "node:assert/strict";
import {configureRegion} from "../scripts/geoRegionDefaults.mjs";
function store(value){return {get:async()=>value,update:async fn=>value=fn(value)};}
function fixture(region="AT-6",existing={}){
  const regionStore=store(existing),weatherStore=store({}),pegelStore=store({source:["ktn-abfluss","ktn-see"]});
  return {region,name:"Steiermark",bbox:[13.4,46.5,16.3,48],regionStore,weatherStore,pegelStore};
}
test("fresh non-Kärnten installation seeds matching weather and nationwide gauge source",async()=>{
  const f=fixture();await configureRegion(f);
  assert.deepEqual((await f.weatherStore.get()).area,{name:f.name,bbox:f.bbox,gridSpacingKm:10});
  assert.deepEqual((await f.weatherStore.get()).providers.stations,["geosphere"]);
  assert.deepEqual((await f.pegelStore.get()).source,["ehyd-wfs"]);
  assert.equal((await f.regionStore.get()).region,"AT-6");
});
test("Kärnten retains existing operational defaults; repeated setup preserves admin configuration",async()=>{
  const k=fixture("AT-2");await configureRegion(k);assert.deepEqual(await k.weatherStore.get(),{});
  assert.deepEqual((await k.pegelStore.get()).source,["ktn-abfluss","ktn-see"]);
  const f=fixture("AT-6",{region:"AT-6"});await f.weatherStore.update(()=>({area:{name:"Custom"}}));await configureRegion(f);
  assert.equal((await f.weatherStore.get()).area.name,"Custom");
});
test("invalid bounds fail before any configuration changes",async()=>{
  const f=fixture();f.bbox=[13,48,12,46];await assert.rejects(configureRegion(f));assert.deepEqual(await f.regionStore.get(),{});
});
