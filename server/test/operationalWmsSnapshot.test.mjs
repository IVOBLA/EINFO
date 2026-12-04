import test from "node:test";
import assert from "node:assert/strict";
import {readOperationalWmsSnapshot} from "../services/operationalWmsSnapshot.mjs";
import {loadWmsBoardFeatures} from "../utils/wmsBoardFeatures.mjs";
import {readWmsSnapshot} from "../utils/wmsCatalogClient.mjs";

test("WMS and WMS-lite SQL provider reads a single scoped snapshot, no JSON fallback",async()=>{
  const board={columns:{neu:{items:[{id:"i",content:"Brand",humanId:"M-1",latitude:46.7,longitude:14.3,assignedVehicles:["a","b"]}]},
    "in-bearbeitung":{items:[]},erledigt:{items:[]}}};
  const unit={organization_label:"FF",crew:6,effective_available:true};
  const calls=[];
  const domain={snapshot:async fn=>{
    calls.push("snapshot");
    return fn({},{
      board:async()=>{calls.push("board");return board;},
      resources:{list:async()=>{calls.push("units");return [
        {...unit,unit_id:"a",unit_label:"TLF",latitude:46.8,longitude:14.4,position_channel:"gps",position_source:"fetcher"},
        {...unit,unit_id:"b",unit_label:"KLF",latitude:46.9,longitude:14.5,position_channel:"override",position_source:"manual"},
        {...unit,unit_id:"c",unit_label:"MTF"}
      ];}}
    });
  }};
  const markers=await loadWmsBoardFeatures("/does-not-exist",{readSnapshot:()=>readOperationalWmsSnapshot(domain)});
  assert.deepEqual(calls,["snapshot","board","units"]);
  assert.deepEqual(markers.filter(m=>m.kind==="vehicle").map(m=>[m.id,m.lat,m.lng,m.source]),[
    ["a",46.8,14.4,"gps"],["b",46.9,14.5,"manual"]]);
  await assert.rejects(readOperationalWmsSnapshot({snapshot:fn=>fn({},null)}),{status:503});
});
test("WMS local snapshot client validates response and never falls back to disk",async()=>{
  const env={EINFO_WMS_CATALOG_TOKEN:"token",PORT:"4041"};
  const value={board:{columns:{}},vehicles:[],gpsList:[],overrides:{}};
  assert.deepEqual(await readWmsSnapshot({env,fetchImpl:async(url,opts)=>{
    assert.equal(url,"http://127.0.0.1:4041/api/internal/wms-board-snapshot");
    assert.equal(opts.headers["x-einfo-wms-token"],"token");assert.equal(opts.redirect,"error");
    return {ok:true,json:async()=>value};
  }}),value);
  await assert.rejects(readWmsSnapshot({env,fetchImpl:async()=>({ok:false})}),/nicht verfügbar/);
  await assert.rejects(readWmsSnapshot({env,fetchImpl:async()=>({ok:true,json:async()=>({})})}),/ungültig/);
});
