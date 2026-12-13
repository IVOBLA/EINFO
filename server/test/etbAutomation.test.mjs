import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {DEFAULT_ETB_RULES,validateRules,eventInActiveWindow} from "../utils/etbAutomation.mjs";
import {projectCoreEtbEvents} from "../services/operationalEtbSources.mjs";
import {sqlEtbFixture} from "./fixtures/etbSql.mjs";

test("ETB-Regelwerk ist vollständig, strikt und standardmäßig bestätigungspflichtig",()=>{
  assert.deepEqual(validateRules(DEFAULT_ETB_RULES),DEFAULT_ETB_RULES);
  assert.ok(Object.values(DEFAULT_ETB_RULES).every(v=>v==="proposal"));
  assert.throws(()=>validateRules({...DEFAULT_ETB_RULES,unknown:"auto"}),{status:400});
  assert.throws(()=>validateRules({...DEFAULT_ETB_RULES,"message.in":"anything"}),{status:400});
  const {["message.in"]:removed,...partial}=DEFAULT_ETB_RULES;
  assert.throws(()=>validateRules(partial),{status:400});
  // Regelwerk vor der Trennung nach Kachelart: Abschnitt/Freier Bereich übernehmen die Einsatzregel.
  const legacy=Object.fromEntries(Object.entries({...DEFAULT_ETB_RULES,"incident.created":"auto","incident.unit":"off"}).filter(([k])=>!/^(section|area)\./.test(k)));
  const upgraded=validateRules(legacy);
  assert.equal(upgraded["section.created"],"auto");assert.equal(upgraded["area.created"],"auto");
  assert.equal(upgraded["section.unit"],"off");assert.equal(upgraded["area.status"],"proposal");
  assert.deepEqual(Object.keys(upgraded),Object.keys(DEFAULT_ETB_RULES));
});
test("SQL-ETB übernimmt exakt ab Stabsbeginn, auch in der ersten aktiven Sekunde",()=>{
  const start=Date.parse("2026-12-03T10:00:00.350Z");
  const eventTime=offset=>new Date(start+offset).toISOString();
  assert.equal(eventInActiveWindow({key:"core:before",eventTime:eventTime(-1)},start,start+500),false);
  assert.equal(eventInActiveWindow({key:"core:start",eventTime:eventTime(0)},start,start+500),true);
  assert.equal(eventInActiveWindow({key:"core:after",eventTime:eventTime(1)},start,start+500),true);
  assert.equal(eventInActiveWindow({key:"core:future",eventTime:eventTime(501)},start,start+500),false);
});

test("Ursprüngliche interne und externe Empfänger aus SQL-Revisionshistorie",()=>{
  const scope={id:"opaque-id",generation:randomUUID()},entity_id=randomUUID();
  const s={scenario_id:scope.id,direction:"aus",sender:"MS",message_type:"Auftrag",content:"Pumpe",gz:7,
    recipients:[{label:"S2"},{label:"S3"}],details:{ergehtAnText:"Gemeinde",meta:{createdByRole:"MS"}}};
  const before={family:"protocol",entity_id,revision:0,action:"create",recorded_at:new Date(),actor_label:"Anna",actor_id:"1",snapshot:s};
  const changed={...before,revision:1,action:"edit",previous:s,snapshot:{...s,recipients:[{label:"S4"}]}};
  const [first,second]=projectCoreEtbEvents([before,{...changed,recorded_at:new Date(Date.now()+1)}],scope);
  assert.equal(first.address,"S2, S3, Gemeinde");assert.equal(first.sender,"MS – Anna");assert.equal(first.gzId,entity_id);
  assert.equal(second.address,"S4, Gemeinde");assert.equal(second.rule,"message.changed");
  assert.deepEqual(projectCoreEtbEvents([before],{...scope,id:"foreign"}),[]);
});

test("SQL-Quellvorschlag nach Ausfall erneut verarbeitet und nur einmal bestätigt",async()=>{
  const candidates=new Map();let unavailable=true,inserts=0;const sourceId=randomUUID();
  const {service,scope,start}=sqlEtbFixture({withConfigClient:fn=>fn({query:async()=>({rows:[{rules:DEFAULT_ETB_RULES,version:1}]})}),
    query(sql,args){
      if(sql.includes("WITH histories AS")){
        if(unavailable)throw Error("DB offline");
        return {rows:[{family:"protocol",entity_id:sourceId,revision:0,recorded_at:new Date(Date.parse(start.request_payload.lifecycleStartedAt)+1),action:"create",actor_id:"1",actor_label:"MS",
          snapshot:{scenario_id:scope.id,direction:"ein",sender:"FF",message_type:"Lage",content:"Fluss steigt",gz:3}}]};
      }
      if(sql.includes("source_key=ANY"))return {rows:[...candidates.keys()].map(source_key=>({source_key}))};
      if(sql.includes("INSERT INTO public.einfo_etb_candidates")){
        const rows=JSON.parse(args[1]);for(const row of rows)candidates.set(row.source_key,row);
        return {rows:rows.map(({source_key})=>({source_key}))};
      }
      if(sql.includes("status='pending'"))return {rows:[...candidates.values()].filter(r=>r.status==="pending")};
      if(sql.includes("SELECT status,payload"))return {rows:[candidates.get(args[1])].filter(Boolean)};
      if(sql.includes("INSERT INTO public.einfo_etb")){inserts++;return {rows:[{nr:args[2],sender:args[21],information:args[6],gz_id:args[9]}]};}
      if(sql.includes("UPDATE public.einfo_etb_candidates")){candidates.get(args[1]).status=args[2];return {rowCount:1};}
    }});
  await assert.rejects(service.sync(),/DB offline/);assert.equal(candidates.size,0);
  unavailable=false;
  assert.equal((await service.sync()).processed,1);assert.equal((await service.sync()).processed,0);
  const [candidate]=(await service.proposals()).proposals;
  const decision={scenarioId:scope.id,sourceKey:candidate.source_key,decision:"accept",information:"Lage bestätigt",notes:"Fachlich geprüft"};
  const user={id:"s3",role:"S3"};
  const {entry}=await service.decide(decision,user,scope);
  assert.equal(entry.sender,"FF");assert.equal(entry.gz_id,sourceId);assert.equal(entry.information,"Lage bestätigt");
  await assert.rejects(service.decide(decision,user,scope),{status:409});assert.equal(inserts,1);
  assert.equal((await service.proposals()).proposals.length,0);
});

test("ETB-Sammelverwerfen validiert sämtliche Vorschläge vor der gemeinsamen Änderung",async()=>{
  let candidates=[],updates=0;
  const {service,scope,start}=sqlEtbFixture({query(sql,args){
    if(sql.includes("SELECT source_key,status,payload"))return {rows:candidates.filter(row=>args[1].includes(row.source_key))};
    if(sql.includes("UPDATE public.einfo_etb_candidates")){
      assert.deepEqual(args,[scope.id,["a","b"],"s3","Nicht relevant"]);
      updates++;return {rowCount:2};
    }
  }});
  candidates=["a","b"].map(source_key=>({source_key,status:"pending",payload:{generation:scope.generation,eventTime:new Date(Date.parse(start.request_payload.lifecycleStartedAt)+1).toISOString()}}));
  const body={scenarioId:scope.id,sourceKeys:["a","b"],decision:"reject",notes:"Nicht relevant"},user={id:"s3"};
  candidates[1].status="accepted";
  await assert.rejects(service.decideBatch(body,user,scope),{status:409});
  assert.equal(updates,0);
  candidates[1].status="pending";
  await assert.rejects(service.decideBatch({...body,sourceKeys:["a","a"]},user,scope));
  await assert.rejects(service.decideBatch({...body,sourceKeys:["a","missing"]},user,scope),{status:404});
  assert.equal(updates,0);
  assert.deepEqual(await service.decideBatch(body,user,scope),{ok:true,count:2});
  assert.equal(updates,1);
});
