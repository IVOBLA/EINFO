import {test} from "node:test";
import assert from "node:assert/strict";
import {createConfigCatalogAdmin,validateCatalogItems} from "../services/configCatalogAdmin.mjs";

test("catalog validation normalizes names and rejects invalid, duplicate or unknown data",()=>{
  assert.deepEqual(validateCatalogItems("incidentTypes",[" Brand ","Hilfe"]),["Brand","Hilfe"]);
  assert.deepEqual(validateCatalogItems("disasterCategories",[" Hochwasser ","Blackout"]),["Hochwasser","Blackout"]);
  assert.throws(()=>validateCatalogItems("disasterCategories",["__stabsbeginn__"]),{status:400});
  assert.deepEqual(validateCatalogItems("groupLocations",[{name:" FF ",lat:46.7,lon:14.1}]),[{name:"FF",lat:46.7,lon:14.1}]);
  for(const [key,items] of [["incidentTypes",["Brand"," brand "]],["weatherCategories",[""]],["groupLocations",[{name:"FF",lat:91,lon:14}]],["groupLocations",[{name:"FF",lat:"46",lon:14}]]])
    assert.throws(()=>validateCatalogItems(key,items),{status:400});
  assert.throws(()=>validateCatalogItems("notAllowed",[]),{status:404});
});
test("catalog writes reject a stale editor and use the same lock as learned types",async()=>{
  let items=["Brand"];const calls=[];
  const c={async query(sql,args){
    calls.push({sql,args});
    if(sql.includes("pg_advisory_xact_lock"))return {rows:[]};
    if(sql.startsWith("SELECT name FROM public.incident_types"))return {rows:items.map(name=>({name}))};
    if(sql.startsWith("DELETE FROM public.incident_types")){items=[];return {rows:[]};}
    if(sql.startsWith("INSERT INTO public.incident_types")){items.push(...args[0]);return {rows:[]};}
    if(sql.startsWith("INSERT INTO public.system_audit"))return {rows:[]};
    throw Error("unexpected query "+sql);
  }};
  const service=createConfigCatalogAdmin({read:fn=>fn(c),transaction:fn=>fn(c)});
  const original=await service.get("incidentTypes");
  const saved=await service.update("incidentTypes",{...original,items:["Brand","Unwetter"]},42);
  assert.deepEqual(saved.items,["Brand","Unwetter"]);
  assert.equal(calls.find(x=>x.sql.includes("pg_advisory_xact_lock")).sql,"SELECT pg_advisory_xact_lock(71362,1)");
  assert.equal(calls.find(x=>x.sql.startsWith("INSERT INTO public.system_audit")).args[0],"42");
  await assert.rejects(service.update("incidentTypes",original,42),{status:409});
  assert.deepEqual((await service.get("incidentTypes")).items,saved.items);
});

test("vehicle catalog validates seeded IDs, explicit crew values and duplicates",()=>{
  const seed={id:"DLK 32",label:"DLK 32",ort:"FF Feldkirchen",mannschaft:3};
  assert.deepEqual(validateCatalogItems("unitTemplates",[seed]),[seed]);
  for(const items of [[{...seed,mannschaft:-1}],[{...seed,mannschaft:"3"}],[{...seed,id:"../id"}],[seed,{...seed,id:"dlk 32"}]]){
    assert.throws(()=>validateCatalogItems("unitTemplates",items),{status:400});
  }
});
