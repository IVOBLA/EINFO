import assert from "node:assert/strict";
import test from "node:test";
import {createOperationalChatbot} from "../services/operationalChatbot.mjs";
const scope={id:"workspace",generation:null};
const context={scope,stepId:"step_1",capturedAt:"2026-12-04T11:30:00Z",incidents:{},protocol:{}};
test("chatbot snapshot batches operational data and uses authoritative online roles",async()=>{
  let roles;
  const service=createOperationalChatbot({domain:{},getOnlineRoles:async()=>["S2"]});
  const state={scenario_id:scope.id,generation:null,title:"Test"};
  const result=await service.read({board:async()=>({columns:{}}),taskBoards:async({roleIds})=>{roles=roleIds;return {};},protocolEntries:async()=>[]},state);
  assert.deepEqual(result.scope,scope);
  assert.deepEqual(result.roles.active,["S2"]);
  assert.equal(roles.length,8);
  assert.equal(result.scenario.einsatztitel,"Test");
});
test("chatbot rejects missing or substituted scope before entering a transaction",async()=>{
  const service=createOperationalChatbot({domain:{atomic:()=>assert.fail("unexpected write")},getOnlineRoles:async()=>[]});
  await assert.rejects(service.apply({scope,context:{...context,scope:{id:"obsolete",generation:null}},operations:{}}),{status:400});
  await assert.rejects(service.apply({scope,context:null,operations:{}}),{status:400});
});
test("chatbot rejects stale board revisions and honors current S2 presence",async()=>{
  const row={id:"incident",revision:4};
  const domain={atomic:async(options,fn)=>{
    assert.deepEqual(options,{scope,board:true});return fn({incidents:{list:async()=>[row],get:()=>assert.fail("unexpected write")},protocol:{list:async()=>[]}},{});}};
  for(const [active,revision] of [[["S2"],4],[[],3]]){
    const service=createOperationalChatbot({domain,getOnlineRoles:async()=>active});
    const result=await service.apply({scope,context:{...context,incidents:{incident:revision}},operations:{board:{updateIncidentSites:[{incidentId:"incident"}]}}});
    assert.equal(result.board.appliedCount,0);
  }
});

test("completed follow-up is marked answered without reopening it; stale or answered rows are not revised",async()=>{
  const completed="2026-12-04T11:25:00Z";
  const original={id:"follow-up",gz:17,revision:8,scenario_id:scope.id,event_at:"2026-12-04T11:10:00Z",
    sender:"S3",message_type:"Rückfrage",direction:"aus",channel:"Funk",content:"Lage?",
    details:{rueckmeldung1:""},recipients:[{id:"S2",label:"S2"}],actions:[],completed_at:completed,status:"completed"};
  for(const [revision,answered,lockedRevision,shouldRevise] of [[8,false,8,true],[7,false,8,false],[8,true,8,false],[8,false,9,false]]){
    const row={...original,details:{rueckmeldung1:answered?"answered":""}};
    const revisions=[];
    const domain={atomic:async(options,fn)=>fn({incidents:{list:async()=>[]},protocol:{
      list:async()=>[row],create:async()=>({replayed:false}),getLocked:async()=>({...row,revision:lockedRevision}),
      revise:async args=>revisions.push(args)}},{scenario_id:scope.id})};
    const service=createOperationalChatbot({domain,getOnlineRoles:async()=>[]});
    const result=await service.apply({scope,context:{...context,protocol:{[row.id]:revision}},
      operations:{protokoll:{create:[{anvon:"S2",bezugNr:17,infoTyp:"Rückmeldung",information:"Antwort",ergehtAn:["S3"]}]}}});
    assert.equal(result.protokoll.appliedCount,1);
    assert.equal(revisions.length,shouldRevise?1:0);
    if(shouldRevise){
      assert.equal(revisions[0].expectedRevision,8);
      assert.equal(revisions[0].input.completedAt,completed);
      assert.equal(revisions[0].input.status,"completed");
      assert.equal(revisions[0].input.details.rueckmeldung1,"answered");
    }
  }
});

const lease={assertExclusive:async()=>{}};
const rawResponse=(create=[],update=[],messages=[])=>JSON.stringify({operations:{board:{createIncidentSites:create,updateIncidentSites:update},protokoll:{create:messages}}});
const newIncident={content:"Überflutung",ort:"Testort",typ:"T1",status:"open"};
test("strict application rejects the entire raw response before writes on stale incident or invalid schema",async()=>{
  const domain={atomic:async(options,fn)=>fn({incidents:{list:async()=>[{id:"incident",revision:4}],create:()=>assert.fail("partial write")},protocol:{list:async()=>[]}}, {})};
  const service=createOperationalChatbot({domain,getOnlineRoles:async()=>[]});
  const args={scope,context:{...context,incidents:{incident:3}},phase:"operations",lease};
  await assert.rejects(service.applyValidated({...args,raw:rawResponse([newIncident],[{incidentId:"incident",changes:{status:"erledigt"}}])}),/veraltet/);
  await assert.rejects(service.applyValidated({...args,raw:"{}"}),/Ungültige KI-Antwort/);
  await assert.rejects(service.applyValidated({...args,raw:rawResponse([{...newIncident,assignedVehicles:["invented"]}])}),/nicht sicher anwendbar/);
});
test("strict application rechecks lease and rolls back a later runtime conflict",async()=>{
  let committed=[],attempted=0;
  const domain={atomic:async(options,fn)=>{
    const staged=[];
    const result=await fn({incidents:{
      list:async()=>[{id:"incident",revision:4}],
      create:async args=>{attempted++;staged.push(args.input);return {replayed:false}},
      get:async()=>({id:"incident",revision:5})
    },protocol:{list:async()=>[]}}, {});
    committed=staged;return result;
  }};
  const service=createOperationalChatbot({domain,getOnlineRoles:async()=>[]});
  const args={scope,context:{...context,incidents:{incident:4}},phase:"operations",lease};
  await assert.rejects(service.applyValidated({...args,raw:rawResponse([newIncident],[{incidentId:"incident",changes:{status:"erledigt"}}])}),/veraltet/);
  assert.equal(attempted,1);assert.deepEqual(committed,[]);
});
test("strict valid creation retains supported fields and requires an exclusive lease",async()=>{
  const writes=[];
  const domain={atomic:async(options,fn)=>fn({incidents:{list:async()=>[],create:async args=>{writes.push(args.input);return {replayed:false}}},protocol:{list:async()=>[]}}, {})};
  const service=createOperationalChatbot({domain,getOnlineRoles:async()=>[]});
  const raw=rawResponse([{...newIncident,status:"active",latitude:46.7,longitude:14.1}]);
  await assert.rejects(service.applyValidated({scope,context,phase:"operations",raw}),/Wartungsverriegelung/);
  assert.equal((await service.applyValidated({scope,context,phase:"operations",raw,lease})).board.appliedCount,1);
  assert.equal(writes[0].incidentType,"T1");assert.equal(writes[0].columnId,"in-bearbeitung");assert.equal(writes[0].latitude,46.7);
});

test("strict application rejects unknown recipient before any writes",async()=>{
  const domain={atomic:async(options,fn)=>fn({incidents:{list:async()=>[],create:()=>assert.fail("partial write")},protocol:{list:async()=>[]}}, {})};
  const service=createOperationalChatbot({domain,getOnlineRoles:async()=>[]});
  const raw=rawResponse([newIncident],[],[{information:"Sperre",infoTyp:"Info",anvon:"POL",richtung:"ein",ergehtAn:["nicht-vorhanden"]}]);
  await assert.rejects(service.applyValidated({scope,context,phase:"operations",raw,lease}),/Empfängerrolle/);
});
test("strict application does not commit staged changes if lease is lost",async()=>{
  let commits=0,checks=0,writes=0;
  const domain={atomic:async(options,fn)=>{const result=await fn({incidents:{list:async()=>[],create:async()=>{writes++;return {replayed:false}}},protocol:{list:async()=>[]}},{});commits++;return result;}};
  const service=createOperationalChatbot({domain,getOnlineRoles:async()=>[]});
  await assert.rejects(service.applyValidated({scope,context,phase:"operations",raw:rawResponse([newIncident]),
    lease:{assertExclusive:async()=>{if(++checks===3)throw Error("lease lost");}}}),/lease lost/);
  assert.equal(writes,1);assert.equal(commits,0);
});
