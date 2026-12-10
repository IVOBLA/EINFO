import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {createOperationalProtocolIntake,viennaEventAt} from "../services/operationalProtocolIntake.mjs";
const scope={id:"active",generation:randomUUID()},actor={id:1,label:"MS"};
const payload={datum:"2026-12-04",zeit:"11:00",uebermittlungsart:{ein:true,kanalNr:"Funk"},
  anvon:"Von: FF Poitschach",infoTyp:"Lage",information:"Überflutung",massnahmen:[{massnahme:"Prüfen",verantwortlich:"S3",done:false}],
  ergehtAn:["S2","S3","S2"],meta:{clientRequestUserId:"fake",createdVia:"task-board",originTaskId:"false"}};
test("Vienna wall time conversion preserves winter and summer times and rejects nonexistent times",()=>{
  assert.equal(viennaEventAt("2026-12-04","11:00"),"2026-12-04T10:00:00.000Z");
  assert.equal(viennaEventAt("2026-07-01","11:00"),"2026-07-01T09:00:00.000Z");
  assert.equal(viennaEventAt("2026-10-25","02:30"),"2026-10-25T00:30:00.000Z");
  assert.throws(()=>viennaEventAt("2026-03-29","02:30"),{status:400});
  assert.throws(()=>viennaEventAt("2026-02-30","02:30"),{status:400});
});
test("Meldestelle intake creates all responsible roles and S2 safety net in one atomic domain command",async()=>{
  const calls=[],id=randomUUID(),requestKey=randomUUID();
  const domain={atomic:async(options,fn)=>{
    assert.deepEqual(options,{scope,roleIds:["S3","S2"]});
    return fn({protocol:{findIntakeReplay:async()=>null,async createIntake(command){
      calls.push(command);
      assert.equal(command.input.eventAt,"2026-12-04T10:00:00.000Z");
      assert.equal(command.input.details.meta.clientRequestUserId,"1");
      assert.equal(command.input.details.meta.createdVia,undefined);
      assert.deepEqual(command.input.recipients.map(r=>r.id),["S2","S3"]);
      assert.deepEqual(command.input.actions.map(a=>a.responsibility),["S3","S2"]);
      return {entry:{id,gz:2,details:{zu:""}},replayed:false};
    }},tasks:{async ensureFromProtocolBatch(command){calls.push(command);}}});
  }};
  const intake=createOperationalProtocolIntake({domain,getDefaultDueMinutes:async()=>30});
  assert.deepEqual(await intake.create({scope,payload,actor,actorRole:"MS",requestKey}),{ok:true,nr:2,id,zu:""});
  assert.deepEqual(calls[1].tasks.map(c=>[c.roleId,c.input.originProtocolId]),[["S3",id],["S2",id]]);
  assert.equal(calls.length,2);
  assert.equal(payload.massnahmen.length,1);
});
test("task-origin intake links only the verified origin task and does not create duplicate role tasks",async()=>{
  const id=randomUUID(),taskId=randomUUID(),calls=[];
  const domain={atomic:async(options,fn)=>{
    assert.deepEqual(options,{scope,roleIds:["S4"]});
    return fn({protocol:{findIntakeReplay:async()=>null,async createIntake(command){
      assert.equal(command.input.details.meta.originTaskId,taskId);
      assert.equal(command.input.details.meta.originTaskRole,"S4");
      assert.ok(command.input.actions.some(a=>a.responsibility==="S4"));
      return {entry:{id,gz:3},replayed:false};
    }},tasks:{get:async()=>({responsible_id:"S4"}),linkFromProtocol:async command=>calls.push(command)}});
  }};
  const intake=createOperationalProtocolIntake({domain,getDefaultDueMinutes:async()=>assert.fail("No auto tasks")});
  await intake.create({scope,payload,actor,actorRole:"S4",requestKey:randomUUID(),originTask:{taskId,roleId:"S4"}});
  assert.deepEqual(calls,[{roleId:"S4",taskId,protocolId:id,actor}]);
});

test("task-origin replay does not consult changed or deleted origin task",async()=>{
  const id=randomUUID(),taskId=randomUUID(),requestKey=randomUUID();
  const domain={atomic:async(_options,fn)=>fn({protocol:{
    findIntakeReplay:async command=>{
      assert.equal(command.requestInput.details.meta.originTaskId,taskId);
      assert.equal(command.requestInput.actions.some(a=>a.responsibility==="S4"),false);
      return {entry:{id,gz:3,details:{zu:""}},replayed:true};
    },
    createIntake:async()=>assert.fail("Replay must not create")
  },tasks:{get:async()=>assert.fail("Replay must not read mutable task")}})};
  const intake=createOperationalProtocolIntake({domain,getDefaultDueMinutes:async()=>assert.fail("No task defaults")});
  assert.deepEqual(await intake.create({scope,payload,actor,actorRole:"S4",requestKey,originTask:{taskId,roleId:"S4"}}),{ok:true,nr:3,id,zu:"",duplicate:"request"});
});
test("Eingang einer Stabsstelle erhält directCommunication erst nach der Wiederholungsprüfung",async()=>{
  const seen=[];
  const domain={atomic:async(_o,fn)=>fn({protocol:{findIntakeReplay:async({requestInput})=>{seen.push(requestInput);return null;},
    async createIntake(command){
      assert.equal(command.requestInput.details.directCommunication,undefined);
      assert.equal(command.input.details.directCommunication.role,"S4");
      assert.equal(command.input.details.directCommunication.via,"eingang");
      return {entry:{id:"x",gz:7,details:{zu:""}},replayed:false};
    }},tasks:{async ensureFromProtocolBatch(){}}})};
  const intake=createOperationalProtocolIntake({domain,getDefaultDueMinutes:async()=>30});
  const p={...payload,massnahmen:[],ergehtAn:[],infoTyp:"Info",meta:{}};
  const r=await intake.create({scope,payload:p,actor:{id:2,label:"S4"},actorRole:"S4",requestKey:randomUUID(),
    staffDirectCommunication:()=>({role:"S4",at:1,via:"eingang",text:"Durch S4 direkt kommuniziert"})});
  assert.equal(r.nr,7);
  assert.equal(seen[0].details.directCommunication,undefined);
});
