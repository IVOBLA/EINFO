import test from "node:test";
import assert from "node:assert/strict";
import {createOperationalChecklistCommands,checklistClientId} from "../services/operationalChecklistCommands.mjs";
const scope={id:"scenario_test",generation:"123"};
const state={active:true,scenario_id:scope.id,generation:scope.generation,event_type:"Hochwasser",started_at:"2026-12-14T09:00:00Z"};
const entries=[{id:"1",role_id:"S4",incident_type:"Hochwasser",title:"Pegel",description:"prüfen",task_type:"Auftrag",due_minutes:30,repeat_minutes:60},{id:"2",role_id:"S6",incident_type:"__stabsbeginn__",title:"Kontakte",description:"",task_type:"Auftrag",due_minutes:null,repeat_minutes:null}];
test("issues one task per role, deadline from start, stable keys, active scope only",async()=>{
  let current={...state},seen=new Set(),created=[];
  const domain={lifecycle:{read:async()=>current},atomic:async(options,fn)=>{
    assert.deepEqual(options.roleIds,["S4","S6"]);
    return fn({tasks:{createChecklistBatch:async({tasks,actor})=>{
      assert.equal(actor.label,"Checkliste");let count=0;for(const t of tasks)if(!seen.has(t.input.details.clientId)){seen.add(t.input.details.clientId);created.push(t);count++;}return count;
    }}},current);
  }};
  const service=createOperationalChecklistCommands({domain,repository:{activeFor:async()=>entries},getDefaultDueMinutes:async()=>15});
  assert.deepEqual(await service.issue({scope}),{issued:2});
  assert.deepEqual(await service.issue({scope}),{issued:0});
  assert.equal(created[0].input.dueAt,"2026-12-14T09:30:00.000Z");
  assert.equal(created[1].input.dueAt,"2026-12-14T09:15:00.000Z");
  assert.equal(created[0].input.details.meta.checklist.repeatMinutes,60);
  assert.ok(checklistClientId({id:"x".repeat(200),generation:"y"},"9223372036854775807",999999999).length<=80);
  current={...state,active:false};
  await assert.rejects(service.issue({scope}),{status:409});
});

test("completion creates one future occurrence using the latest active template",async()=>{
  let template={...entries[0],repeat_minutes:120},calls=[];
  const now=Date.now(),dueAt=new Date(now+60000).toISOString();
  const service=createOperationalChecklistCommands({domain:{},repository:{activeItem:async()=>template},getDefaultDueMinutes:async()=>15});
  const tx={tasks:{createChecklistBatch:async ({tasks})=>{calls.push(tasks[0]);return 1;}}};
  const row={title:"old",due_at:dueAt,details:{meta:{checklist:{itemId:"1",repeatMinutes:60,series:1,stopped:false}}}};
  await service.complete({tx,state,scope,roleId:"S4",row});
  assert.equal(calls[0].input.dueAt,new Date(Date.parse(dueAt)+120*60000).toISOString());
  assert.equal(calls[0].input.details.meta.checklist.series,2);
  assert.equal(calls[0].input.details.meta.checklist.repeatMinutes,120);
  await service.complete({tx,state:{active:false},scope,roleId:"S4",row});
  template=null;await service.complete({tx,state,scope,roleId:"S4",row});
  assert.equal(calls.length,1);
});

test("overdue repeats use current time and stopped or nonrepeating rows do not continue",async()=>{
  const dueAt="2000-01-01T00:00:00.000Z",made=[];
  let activeReads=0;
  const service=createOperationalChecklistCommands({domain:{},repository:{activeItem:async()=>{activeReads++;return entries[0];}},getDefaultDueMinutes:async()=>15});
  const tx={tasks:{createChecklistBatch:async ({tasks})=>{made.push(tasks[0]);return 1;}}};
  const row={due_at:dueAt,details:{meta:{checklist:{itemId:"1",repeatMinutes:60,series:1,stopped:false}}}};
  const before=Date.now();
  await service.complete({tx,state,scope,roleId:"S4",row});
  const after=Date.now();
  assert.ok(Date.parse(made[0].input.dueAt)>=before+3600000);
  assert.ok(Date.parse(made[0].input.dueAt)<=after+3600000);
  for(const meta of [{...row.details.meta.checklist,stopped:true},{...row.details.meta.checklist,repeatMinutes:null}]){
    assert.equal(await service.complete({tx,state,scope,roleId:"S4",row:{...row,details:{meta:{checklist:meta}}}}),0);
  }
  assert.equal(activeReads,1);
  assert.equal(made.length,1);
});
