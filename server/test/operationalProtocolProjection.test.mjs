import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {projectOperationalProtocol,projectOperationalProtocolRow} from "../services/operationalProtocolProjection.mjs";
import {businessCsv} from "../utils/geschaeftsbuch.mjs";
const context={scenario_id:"active",title:"Unwetter",stab:"Bezirk"};
const initial={id:randomUUID(),scenario_id:context.scenario_id,gz:8,revision:0,event_at:"2026-12-04T10:00:00Z",direction:"ein",channel:"Funk",
  sender:"Von: FF Poitschach",message_type:"Lage",content:"Straße gesperrt",created_by_label:"MS",completed_at:null,
  details:{nr:999,createdBy:"wrong",id:"wrong",businessContext:{scenarioId:"foreign"},betreff:"Straße",meta:{createdByRole:"MS"}},
  recipients:[{id:"S2",label:"S2"}],actions:[{action:"Erheben",responsibility:"S2",status:"open"}]};
const updated={...initial,revision:1,content:"Straße offen",actions:[{...initial.actions[0],status:"done"}],completed_at:"2026-12-04T10:05:00Z",print_count:3};
const history=[{revision:0,action:"create",recorded_at:"2026-12-04T10:01:00Z",actor_label:"MS",snapshot:initial},
  {revision:1,action:"update",recorded_at:"2026-12-04T10:05:00Z",actor_label:"S2",snapshot:updated}];
const prints=[{entry_id:initial.id,printed_revision:0,printed_at:"2026-12-04T10:04:00Z",success:true,page_count:3,print_mode:"bundle",recipients:["S2","Archiv","MS"],actor_label:"MS"},
  {entry_id:initial.id,printed_revision:0,printed_at:"2026-12-04T10:03:00Z",success:true,page_count:1,print_mode:"single",recipients:["S3"],actor_label:"S3"},
  {entry_id:initial.id,printed_revision:1,printed_at:"2026-12-04T10:06:00Z",success:false,page_count:0,print_mode:"bundle",recipients:[],actor_label:"MS"}];
test("Meldestelle projection preserves canonical data, Vienna dates, task references and immutable print revisions",()=>{
  const [item]=projectOperationalProtocol([updated],history,prints,context);
  assert.equal(item.nr,8);assert.equal(item.id,initial.id);assert.equal(item.createdBy,"MS");
  assert.equal(item.datum,"2026-12-04");assert.equal(item.zeit,"11:00");
  assert.deepEqual(item.uebermittlungsart,{kanalNr:"Funk",ein:true,aus:false});
  assert.deepEqual(item.ergehtAn,["S2"]);assert.deepEqual(item.massnahmen,[{massnahme:"Erheben",verantwortlich:"S2",done:true}]);
  assert.equal(item.DuMeBest,true);assert.equal(item.printCount,3);
  assert.deepEqual(item.businessContext,{scenarioId:"active",einsatztitel:"Unwetter",stab:"Bezirk"});
  assert.deepEqual(item.history.map(x=>x.action),["create","print_single_non_ms","print","update"]);
  assert.equal(item.history[2].after.information,"Straße gesperrt");
  assert.equal(item.history[3].after.information,"Straße offen");
  assert.ok(item.history[3].changes.some(x=>x.path==="information"));
  assert.match(businessCsv([item]),/FF Poitschach/);
  assert.throws(()=>projectOperationalProtocolRow(updated,{...context,scenario_id:"foreign"}),/Meldungskennung/);
  assert.throws(()=>projectOperationalProtocol([updated],history,[{...prints[0],printed_revision:2}],context),/Drucknachweis/);
});
