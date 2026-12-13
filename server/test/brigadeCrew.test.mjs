import test from "node:test";
import assert from "node:assert/strict";
import {planBrigadeCrew} from "../utils/brigadeCrew.mjs";
const v=(id,crew,standard=null)=>({unit_id:id,unit_label:id,crew,crew_standard:standard,origin:"template"});
const m=crew=>({...v("m",crew),unit_label:"Mannschaft",origin:"extra"});
test("Zusatzmannschaft anlegen, erhöhen und bis zum Standard reduzieren",()=>{
 const units=[v("a",5),v("b",9),v("c",7)];
 assert.deepEqual(planBrigadeCrew(units,31,21),{changes:[],create:10});
 assert.deepEqual(planBrigadeCrew([...units,m(10)],34,31),{changes:[{unit_id:"m",crew:13,crew_standard:null}],create:0});
 assert.deepEqual(planBrigadeCrew([...units,m(10)],21,31),{changes:[{unit_id:"m",crew:0,crew_standard:null}],create:0});
});
test("Gleichmäßiger Abzug, keine negativen Stärken, Wiederherstellung des Standards",()=>{
 assert.deepEqual(planBrigadeCrew([v("a",1),v("b",9),v("c",7),m(4)],10,21),{changes:[{unit_id:"a",crew:0,crew_standard:1},{unit_id:"b",crew:6,crew_standard:9},{unit_id:"c",crew:4,crew_standard:7},{unit_id:"m",crew:0,crew_standard:null}],create:0});
 assert.deepEqual(planBrigadeCrew([v("a",0,1),v("b",6,9),v("c",4,7)],17,10),{changes:[{unit_id:"a",crew:1,crew_standard:null},{unit_id:"b",crew:9,crew_standard:null},{unit_id:"c",crew:7,crew_standard:null}],create:0});
});
test("Zuordnung, Klonzuordnung, unbekannte Stärken, konkurrierende Änderung und ungültige Werte blockieren",()=>{
 for(const units of [[{...v("a",9),incident_id:"card"}],[v("a",9),{...v("clone",9),origin:"clone",incident_id:"card"}],[v("a",null)]])
  assert.throws(()=>planBrigadeCrew(units,10,9),{status:409});
 assert.throws(()=>planBrigadeCrew([v("a",9)],10,8),{status:409});
 for(const n of [-1,1.5,NaN])assert.throws(()=>planBrigadeCrew([v("a",9)],n,9),{status:400});
});

test("Crew command authorizes lock before read; batch update and creation audited",async()=>{
 const {createOperationalResourceState}=await import("../services/operationalResourceState.mjs");
 const scope={id:"test",generation:null},actor={id:"s1",label:"S1"};
 let units=[v("a",5),v("b",9)],calls=[];
 const client={async query(sql,args){
   calls.push({sql,args});
   if(sql.includes("pg_advisory_xact_lock"))return {rows:[]};
   if(sql.includes("LEFT JOIN public.unit_assignments"))return {rows:units};
   if(sql.startsWith("UPDATE public.unit_status"))return {rows:JSON.parse(args[1])};
   if(sql.startsWith("INSERT INTO public.unit_status"))return {rows:[{unit_id:args[1],crew:args[3],crew_standard:null}]};
   if(sql.startsWith("INSERT INTO public.operational_audit"))return {rows:[]};
   throw Error(sql);
 }};
 const service=createOperationalResourceState({scenarios:{withBoard:async(_scope,fn)=>fn({client})},transaction:fn=>fn(client)});
 await service.setBrigadeCrew({scope,actor,organization:"FF",total:17,expectedTotal:14});
 assert.match(calls[0].sql,/pg_advisory_xact_lock/);
 assert.equal(calls.filter(c=>c.sql.startsWith("INSERT INTO public.unit_status")).length,1);
 assert.equal(JSON.parse(calls.at(-1).args[4])[0].action,"crew-adjustment");
 calls=[];units=[{...v("a",5),incident_id:"card"},v("b",9)];
 await assert.rejects(service.setBrigadeCrew({scope,actor,organization:"FF",total:1,expectedTotal:14}),{status:409});
 assert.equal(calls.length,2);
});
