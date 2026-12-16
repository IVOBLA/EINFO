import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {createOperationalLifecycleCommands} from "../services/operationalLifecycleCommands.mjs";
const actor={id:1,label:"CI",roles:["S3"]},scope={id:"normal",generation:null};
function fixture({incidentTypes=["Hochwasser","Sturm"],checklist,eventType=null}={}){
  const calls=[],state={scenario_id:scope.id,generation:null,active:false,title:"Normalbetrieb",event_type:eventType,details:{bbox:[14,46,15,47]}};
  const templates=[{id:"lf",label:"LF",ort:"CI",mannschaft:4}],etbPolicy={rules:{},version:1};
  const domain={lifecycle:{read:async()=>state,updateSettings:async cmd=>{calls.push(cmd);return state;},end:async cmd=>{calls.push(cmd);return state;}},
    initialSetup:{resetAndStart:async cmd=>{calls.push(cmd);return {active:true,new_generation:cmd.start.generation};},
      reset:async cmd=>{calls.push(cmd);return {archive_name:"archive.zip",replayed:false};}}};
  const service=createOperationalLifecycleCommands({domain,defaultStab:"CI",loadTemplates:async()=>templates,loadEtbPolicy:async()=>etbPolicy,loadDisasterCategories:async()=>incidentTypes,checklist});
  return {service,calls,templates,etbPolicy};
}
test("lifecycle status and settings use only the current SQL state",async()=>{
  const {service,calls}=fixture();
  assert.deepEqual(await service.status(),{active:false,demoMode:false,scenarioId:scope.id,generation:null,startedAt:null,endedAt:null});
  assert.deepEqual((await service.settings()).bbox,[14,46,15,47]);
  await service.updateSettings({scope,actor,patch:{einsatztitel:"Test"}});
  assert.deepEqual(calls[0],{scope,actor,patch:{einsatztitel:"Test"}});
  await assert.rejects(service.updateSettings({actor,patch:{}}),{status:400});
});
test("start retries derive identical IDs from the request and atomically supply installed templates",async()=>{
  const {service,calls,templates}=fixture(),requestKey=randomUUID();
  const command={scope,actor,requestKey,payload:{einsatztitel:"Lage",katastrophenkategorie:"Hochwasser",ausgangslage:"Test",wetter:"Regen"}};
  const first=await service.start(command),second=await service.start(command);
  assert.deepEqual(first,second);assert.deepEqual(calls[0],calls[1]);
  assert.equal(calls[0].start.eventType,"Hochwasser");
  assert.equal(calls[0].start.initialSituation,"Test");
  await assert.rejects(service.start({...command,payload:{einsatzart:"Unbekannt"}}),{status:400});
  await assert.rejects(service.start({...command,payload:{katastrophenkategorie:"Türöffnung"}}),{status:400});
  await assert.rejects(service.start({...command,payload:{katastrophenkategorie:"Hochwasser",einsatzart:"Sturm"}}),{status:400});
  await assert.rejects(service.start({...command,payload:{einsatzart:null}}),{status:400});
  assert.equal(first.generation,requestKey);assert.deepEqual(calls[0].templates,templates);
  assert.equal(calls[0].newWorkspace.stab,"CI");
  await assert.rejects(service.start({...command,scope:undefined}),{status:400});
  await assert.rejects(service.start({...command,requestKey:"invalid"}),{status:400});
});
test("reset and end forward explicit scope and config policy rather than silently targeting the current operation",async()=>{
  const {service,calls,etbPolicy}=fixture();
  const requestKey=randomUUID();
  await service.reset({scope,actor,requestKey});
  assert.deepEqual(calls[0].expectedScope,scope);
  await service.end({scope,actor});
  assert.deepEqual(calls[1],{...scope,actor,etbPolicy});
  await assert.rejects(service.end({actor}),{status:400});
});

test("unchanged projected null and historical types are not written back",async()=>{
  for(const [eventType,submitted] of [[null,"Unbekannt"],[null,null],["Historischer Freitext","Historischer Freitext"]]){
    const {service,calls}=fixture({eventType});
    await service.updateSettings({scope,actor,patch:{ausgangslage:"Neue Lage",artDesEreignisses:submitted}});
    assert.deepEqual(calls[0].patch,{ausgangslage:"Neue Lage"});
  }
  const {service,calls}=fixture();
  await service.updateSettings({scope,actor,patch:{artDesEreignisses:"Sturm"}});
  assert.equal(calls[0].patch.artDesEreignisses,"Sturm");
  await assert.rejects(service.updateSettings({scope,actor,patch:{artDesEreignisses:"Fremd"}}),{status:400});
});
test("empty catalog allows start without event type; issuance failure returns warning and retry remains possible",async()=>{
  let failed=true,attempts=0;
  const checklist={issue:async()=>{attempts++;if(failed)throw Error("CI injected failure");return {issued:1};}};
  const {service,calls}=fixture({incidentTypes:[],checklist});
  const result=await service.start({scope,actor,requestKey:randomUUID(),payload:{einsatzart:null,ausgangslage:"Lage"}});
  assert.equal(calls[0].start.eventType,null);
  assert.equal(calls[0].start.initialSituation,"Lage");
  assert.equal(result.active,true);
  assert.match(result.checklistWarning,/erneut ausgeben/);
  failed=false;
  assert.deepEqual(await service.reissue({scope:{id:result.scenarioId,generation:result.generation}}),{ok:true,issued:1});
  assert.equal(attempts,2);
});
