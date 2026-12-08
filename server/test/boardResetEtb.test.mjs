import test from "node:test";
import assert from "node:assert/strict";
import {createOperationalIncidents} from "../services/operationalIncidents.mjs";
import {DEFAULT_ETB_RULES} from "../utils/etbAutomation.mjs";

const scope={id:"scenario-1",generation:"generation-1"};
const scenario={active:true,scenario_id:scope.id,generation:scope.generation,started_at:"2026-12-07T10:00:00Z"};
const history={family:"incident",entity_id:"00000000-0000-4000-8000-000000000001",revision:0,
  recorded_at:"2026-12-07T10:00:01Z",action:"create",actor_id:"1",snapshot:{scenario_id:scope.id,
    card_kind:"incident",human_id:1,title:"Hochwasser"}};
const etbPolicy={rules:DEFAULT_ETB_RULES,version:1};
function fixture({active=true,failSync=false}={}){
  const events=[];
  const result=rows=>({rows,rowCount:rows.length});
  const client={async query(query,args){
    const sql=typeof query==="string"?query:query.text,values=typeof query==="string"?args:query.values;
    if(sql.includes("pg_advisory_xact_lock"))return result([]);
    if(sql.includes("WITH histories AS")){events.push("read-history");return result([history]);}
    if(sql.includes("SELECT source_key FROM public.einfo_etb_candidates"))return result([]);
    if(sql.includes("INSERT INTO public.einfo_etb_candidates")){
      events.push("publish");if(failSync)throw Error("ETB nicht verfügbar");
      const rows=JSON.parse(values[1]);
      assert.equal(rows[0].payload.rule,"incident.created");
      assert.equal(rows[0].payload.information,"Einsatz erstellt – Hochwasser");
      return result(rows.map(row=>({source_key:row.source_key})));
    }
    if(sql.includes("purge_operational_board")){events.push("purge");return result([{counts:{incidents:1}}]);}
    throw Error("Unerwartete SQL-Abfrage: "+sql);
  }};
  const withBoard=(_scope,fn)=>fn({client,scenario:{...scenario,active}});
  return {events,service:createOperationalIncidents({scenarios:{withBoard,withOperational:withBoard},transaction:fn=>fn(client)})};
}
test("Board-Reset synchronisiert ausstehende ETB-Kandidaten vor Löschen",async()=>{
  const {events,service}=fixture();
  assert.deepEqual(await service.purge({scope,etbPolicy}),{counts:{incidents:1}});
  assert.deepEqual(events,["read-history","publish","purge"]);
});
test("Board-Reset löscht bei fehlerhafter oder fehlender ETB-Synchronisierung nicht",async()=>{
  const {events,service}=fixture({failSync:true});
  await assert.rejects(service.purge({scope,etbPolicy}),/ETB nicht verfügbar/);
  assert.deepEqual(events,["read-history","publish"]);
  const missing=fixture();
  await assert.rejects(missing.service.purge({scope}),{status:503});
  assert.deepEqual(missing.events,[]);
});
test("Board-Reset ohne aktiven Stab benötigt keine ETB-Synchronisierung",async()=>{
  const {events,service}=fixture({active:false});
  await service.purge({scope});
  assert.deepEqual(events,["purge"]);
});
