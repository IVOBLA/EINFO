import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {projectOperationalTaskBoards} from "../services/operationalTaskProjection.mjs";
const row={id:randomUUID(),scenario_id:"active",role_id:"S3",revision:1,title:"Pumpe",description:"Pumpen",status:"Neu",
  responsible_label:"S3",created_at:"2026-12-04T10:00:00Z",changed_at:"2026-12-04T10:01:00Z",due_at:null,creator_label:"MS",
  origin_gz:"2",incident_id:randomUUID(),incident_title:"Keller",
  details:{nr:99,createdBy:"fake",status:"Erledigt",clientId:"test",type:"Lage",meta:{note:"keep"}},
  linked_protocols:[{id:randomUUID(),gz:3,information:"Test",title:"Lage",infoTyp:"Lage",eventAt:"2026-12-04T10:05:00Z",anvon:"FF"}]};
test("task projection keeps ordered authorized boards, GZs and creator from canonical SQL data",()=>{
  const result=projectOperationalTaskBoards([row],["S3","S2"],"active");
  assert.deepEqual(result.S2.items,[]);
  const task=result.S3.items[0];
  assert.equal(task.id,row.id);assert.equal(task.createdBy,"MS");assert.equal(task.status,"Neu");
  assert.equal(task.originProtocolNr,2);assert.equal(task.incidentTitle,"Keller");
  assert.deepEqual(task.linkedProtocolNrs,["3"]);
  assert.equal(task.linkedProtocols[0].zeit,"11:05");
  assert.equal(task.createdAt,Date.parse(row.created_at));
  assert.throws(()=>projectOperationalTaskBoards([row],["S2"],"active"),/Fremdes Aufgabenboard/);
  assert.throws(()=>projectOperationalTaskBoards([row],["S3"],"other"),/Fremdes Aufgabenboard/);
});
