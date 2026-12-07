import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {collectCoreEtbEvents,projectCoreEtbEvents} from "../services/operationalEtbSources.mjs";
const scope={id:"active",generation:randomUUID()};
const time=new Date();
const protocolId=randomUUID(),incidentId=randomUUID(),taskId=randomUUID();
const row=(family,entity_id,revision,action,snapshot,previous=null)=>({family,entity_id,revision,action,recorded_at:time,actor_label:"MS",actor_id:"1",snapshot:{...snapshot,scenario_id:scope.id},previous});
test("SQL histories produce only meaningful ETB events with stable keys and original identities",()=>{
  const message={direction:"ein",sender:"FF Himmelberg",message_type:"Lage",content:"Fluss steigt",gz:7,recipients:[]};
  const card={card_kind:"incident",human_id:3,origin:"import",title:"Hochwasser",column_id:"neu",assigned_unit_ids:[]};
  const assigned={...card,column_id:"in-bearbeitung",assigned_unit_ids:["RLFA"],ever_unit_labels:{RLFA:{label:"RLFA",ort:"FF Poitschach"}}};
  const task={title:"Pumpe",status:"Neu",responsible_label:"S3"};
  const rows=[
    row("protocol",protocolId,0,"create",message),
    row("protocol",protocolId,1,"task-completed",{...message,actions:[{status:"done"}]},message),
    row("protocol",protocolId,2,"edit",{...message,content:"Straße gesperrt"},message),
    row("incident",incidentId,0,"create",card),
    row("incident",incidentId,1,"unit-transfer",assigned,card),
    row("task",taskId,0,"create",task),
    row("task",taskId,1,"reorder",{...task,sort_order:2},task),
    row("task",taskId,2,"reorder",{...task,status:"Erledigt"},task),
  ];
  const events=projectCoreEtbEvents(rows,scope);
  assert.deepEqual(events.map(e=>e.rule).sort(),["message.in","message.changed","incident.created","incident.status","incident.unit","task.created","task.completed"].sort());
  assert.equal(events.find(e=>e.rule==="message.in").gzId,protocolId);
  assert.equal(events.find(e=>e.rule==="message.in").sender,"FF Himmelberg");
  const unit=events.find(e=>e.rule==="incident.unit");
  assert.match(unit.information,/RLFA \/ FF Poitschach/);
  assert.equal(unit.incidentLabel,"E-3");
  assert.equal(new Set(events.map(e=>e.key)).size,events.length);
  assert.ok(events.every(e=>e.scenarioId===scope.id&&e.generation===scope.generation));
  assert.deepEqual(projectCoreEtbEvents(rows,scope),events);
  assert.deepEqual(projectCoreEtbEvents(rows,{...scope,id:"foreign"}),[]);
});
test("Einsatzstellen-Ereignisse werden nach Kachelart getrennt (Einsatz, Abschnitt, Freier Bereich)",()=>{
  const ids={incident:randomUUID(),section:randomUUID(),area:randomUUID()};
  const rows=Object.entries(ids).flatMap(([kind,id])=>{
    const card={card_kind:kind,human_id:1,origin:"manual",title:"Kachel "+kind,column_id:"neu",assigned_unit_ids:[]};
    return [row("incident",id,0,"create",card),row("incident",id,1,"edit",{...card,column_id:"in-bearbeitung",assigned_unit_ids:["KDO"]},card)];
  });
  const events=projectCoreEtbEvents(rows,scope);
  for(const kind of ["incident","section","area"])
    assert.deepEqual(events.filter(e=>e.incidentId===ids[kind]).map(e=>e.rule).sort(),[kind+".created",kind+".status",kind+".unit"].sort());
  assert.match(events.find(e=>e.rule==="section.created").information,/^Abschnitt erstellt – /);
  assert.match(events.find(e=>e.rule==="area.status").information,/Freier Bereich/);
  assert.match(events.find(e=>e.rule==="incident.created").information,/^Einsatz erstellt – /);
});
test("history source loader scopes and batches all journal families in one query",async()=>{
  const calls=[];
  const client={async query(query){calls.push(query);return {rows:[]};}};
  assert.deepEqual(await collectCoreEtbEvents(client,scope,time.toISOString()),[]);
  assert.equal(calls.length,1);assert.deepEqual(calls[0].values,[scope.id,time.toISOString()]);
  for(const table of ["protocol_history","incident_history","task_history"])assert.match(calls[0].text,new RegExp(table));
});
