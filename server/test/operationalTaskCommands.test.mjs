import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {createOperationalTaskCommands} from "../services/operationalTaskCommands.mjs";
const scope={id:"workspace",generation:null},actor={id:1,label:"CI"};
const roleId="S3",taskId=randomUUID(),protocolId=randomUUID();
function fixture({existing=null,status="Neu",message={details:{}}}={}){
  const calls=[],row={id:taskId,role_label:"S3",title:"Old",description:"Description",status,revision:2,details:{meta:{safe:true}},protocol_ids:[protocolId]};
  const tx={tasks:{
    findByClientId:async cmd=>{calls.push(["find",cmd]);return existing;},
    item:async cmd=>({id:cmd.taskId}),
    create:async cmd=>calls.push(["create",cmd]),
    revise:async cmd=>calls.push(["revise",cmd]),
    remove:async cmd=>calls.push(["remove",cmd]),
    get:async()=>row,
    ensureFromProtocol:async cmd=>{calls.push(["ensure",cmd]);return {task:{id:taskId},replayed:!!existing};},
  },protocol:{getLocked:async()=>message,resolveGz:async cmd=>{calls.push(["resolve",cmd]);return cmd.numbers.filter(n=>n!==999).map(gz=>({id:protocolId,gz}));}}};
  const domain={atomic:async(options,fn)=>{calls.push(["atomic",options]);return fn(tx);}};
  return {calls,commands:createOperationalTaskCommands({domain,getDefaultDueMinutes:async()=>60})};
}
test("manual task creation resolves GZs in a single scope-bound batch and ignores forged payload metadata",async()=>{
  const {commands,calls}=fixture();
  await commands.create({scope,roleId,actor,payload:{clientId:"test",title:"Test",responsible:"S3 Lage",linkedProtocolNrs:["002","2"],linkedProtocols:[{nr:3,title:"Forged"}],meta:{fixedProtocolNrs:[2]},createdBy:"Spoof"}});
  assert.deepEqual(calls.map(c=>c[0]),["atomic","find","resolve","create"]);
  assert.deepEqual(calls[0][1],{scope,roleIds:[roleId]});
  assert.deepEqual(calls[2][1].numbers,[2,3]);
  const input=calls[3][1].input;
  assert.equal(input.responsibleId,"S3");assert.deepEqual(input.details.meta,{});
  assert.ok(!Object.hasOwn(input,"createdBy"));
});
test("client replay returns the persisted item without new task or GZ resolution",async()=>{
  const {commands,calls}=fixture({existing:taskId});
  assert.deepEqual(await commands.create({scope,roleId,actor,payload:{clientId:"test",useDefaultDueAt:true}}),{ok:true,item:{id:taskId},dedup:true});
  assert.deepEqual(calls.map(c=>c[0]),["atomic","find"]);
});
test("edit preserves unmentioned fields, rejects stale revision and nonexistent reference",async()=>{
  const {commands,calls}=fixture();
  await assert.rejects(commands.edit({scope,roleId,taskId,actor,expectedRevision:1,payload:{title:"New"}}),{status:409});
  await assert.rejects(commands.edit({scope,roleId,taskId,actor,payload:{linkedProtocolNrs:[999]}}),{status:404});
  assert.ok(!calls.some(c=>c[0]==="revise"));
  await commands.edit({scope,roleId,taskId,actor,expectedRevision:2,payload:{title:"New",meta:{safe:false}}});
  const edit=calls.at(-1)[1];
  assert.equal(edit.expectedRevision,2);assert.equal(edit.input.title,"New");
  assert.deepEqual(edit.input.details,{meta:{safe:true}});
  assert.deepEqual(edit.input.protocolIds,[protocolId]);
});
test("ensure returns null on replay and uses the resolved origin on the initial command",async()=>{
  const {commands,calls}=fixture();
  const command={scope,roleId,actor,payload:{protoNr:2,text:"Maßnahme"}};
  assert.equal((await commands.ensure(command)).created,true);
  assert.equal(calls.at(-1)[1].input.originProtocolId,protocolId);
  const replay=fixture({existing:taskId});
  assert.deepEqual(await replay.commands.ensure(command),{ok:true,created:false,item:null});
  // Aus einer verworfenen Meldung entsteht keine Aufgabe
  const discarded=fixture({message:{details:{discarded:{by:"Huber"}}}});
  await assert.rejects(discarded.commands.ensure(command),{status:409});
  assert.ok(!discarded.calls.some(c=>c[0]==="ensure"));
});

test("task deletion requires current revision and Neu status",async()=>{
  const command={scope,roleId,taskId,actor,expectedRevision:2};
  const {commands,calls}=fixture();
  await assert.rejects(commands.remove({...command,expectedRevision:1}),{status:409});
  await commands.remove(command);
  assert.equal(calls.at(-1)[0],"remove");
  const running=fixture({status:"In Bearbeitung"});
  await assert.rejects(running.commands.remove(command),{status:409,taskStatus:"In Bearbeitung"});
  assert.ok(!running.calls.some(c=>c[0]==="remove"));
});
