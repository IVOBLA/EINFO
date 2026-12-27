import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {createOperationalBoardCommands} from "../services/operationalBoardCommands.mjs";
const scope={id:"workspace",generation:null},actor={id:1,label:"CI"},id=randomUUID();
const row={id,title:"Alt",column_id:"neu",sort_order:0,incident_type:"T1",address:"Altstraße",latitude:46.6,longitude:14.3,
  description:"Text",notes:"",details:{ort:"FF",updated:null},card_kind:"incident",area_card_id:null,manual_personnel:null,
  section_color:null,independent_area_color:null,revision:3};
function fixture({units=[],card=row}={}){
  const calls=[];
  const tx={incidents:{create:async command=>calls.push(["create",command]),get:async()=>card,
    revise:async command=>calls.push(["revise",command]),move:async command=>calls.push(["move",command]),
    item:async command=>({id:command.id}),archive:async command=>{calls.push(["archive",command]);return {count:1};}},
    units:{list:async()=>units,transfer:async cmd=>{calls.push(["transfer",cmd]);return {incidentIds:[cmd.targetId].filter(Boolean)};}}};
  return {calls,service:createOperationalBoardCommands({domain:{atomic:async(options,fn)=>{calls.push(["atomic",options]);return fn(tx);}}})};
}
test("create card maps the existing HTTP format to the canonical command",async()=>{
  const {calls,service}=fixture();
  const result=await service.create({scope,actor,id,payload:{title:"T1, Keller",columnId:"neu",lat:"46.6",lng:"14.3",ort:"FF",typ:"T1",cardKind:"incident",location:"Straße"}});
  assert.deepEqual(calls[0][1],{scope,board:true});
  assert.equal(result.card.id,id);
  const input=calls[1][1].input;
  assert.equal(input.title,"Keller");assert.equal(input.latitude,46.6);assert.equal(input.longitude,14.3);
  assert.equal(input.address,"Straße");assert.equal(input.details.ort,"FF");
  assert.ok(!Object.hasOwn(input,"humanId"));
});
test("partial edit preserves immutable identity, validates revision and clears coordinates in pairs",async()=>{
  const {calls,service}=fixture();
  await assert.rejects(service.edit({scope,actor,id,expectedRevision:2,payload:{title:"Neu"}}),{status:409});
  await assert.rejects(service.edit({scope,actor,id,payload:{latitude:null}}),{status:400});
  assert.ok(!calls.some(c=>c[0]==="revise"));
  await service.edit({scope,actor,id,expectedRevision:3,payload:{title:"Neu",latitude:null,longitude:null,manualPersonnel:3,externalId:"fake",columnId:"erledigt"}});
  const changed=calls.at(-1)[1];
  assert.equal(changed.expectedRevision,3);assert.equal(changed.input.title,"Neu");assert.equal(changed.input.columnId,"neu");
  assert.equal(changed.input.latitude,null);assert.equal(changed.input.manualPersonnel,3);
  assert.ok(!Object.hasOwn(changed.input.details,"externalId"));
});
test("unchanged edits do not create revisions and move/archive use the board lock",async()=>{
  const {calls,service}=fixture();
  await service.edit({scope,actor,id,payload:{title:"Alt"}});
  assert.ok(!calls.some(c=>c[0]==="revise"));
  await service.move({scope,actor,id,from:"neu",to:"in-bearbeitung",toIndex:5,expectedRevision:3});
  assert.equal(calls.at(-1)[1].toIndex,5);
  await service.archiveCompleted({scope,actor});
  assert.deepEqual(calls.at(-1),["archive",{actor,completedOnly:true}]);
});

test("group assignment uses current non-clone members under the board lock and refuses changed sources",async()=>{
  const foreign=randomUUID(),units=[
    {unit_id:"one",origin:"template",organization_label:"FF",incident_id:null},
    {unit_id:"two",origin:"extra",organization_label:"FF",incident_id:foreign},
    {unit_id:"clone",origin:"clone",organization_label:"FF",incident_id:null},
    {unit_id:"other",origin:"template",organization_label:"Other",incident_id:null},
  ];
  const {service,calls}=fixture({units});
  const command={scope,actor,id,group:true,payload:{groupName:"FF"}};
  await assert.rejects(service.assign(command),{status:409});
  assert.ok(!calls.some(c=>c[0]==="transfer"));
  await service.assign({...command,payload:{...command.payload,expectedSources:{two:foreign}}});
  assert.deepEqual(calls.at(-1),["transfer",{actor,unitIds:["one","two"],targetId:id,expectedSources:{one:null,two:foreign}}]);
});
test("unassignment cannot release a vehicle from a different card",async()=>{
  const {service,calls}=fixture({units:[{unit_id:"one",incident_id:id},{unit_id:"two",incident_id:randomUUID()}]});
  await assert.rejects(service.unassign({scope,actor,id,payload:{vehicleId:"two"}}),{status:409});
  await service.unassign({scope,actor,id,payload:{vehicleId:"one"}});
  assert.deepEqual(calls.at(-1),["transfer",{actor,unitIds:["one"],targetId:null,expectedSources:{one:id}}]);
});

test("contact-only updates all active card kinds, including completed, without tactical changes",async()=>{
 for(const card_kind of ["incident","section","area"]){
  const card={...row,card_kind,column_id:"erledigt",incident_type:card_kind==="incident"?"T1":null};
  const {service,calls}=fixture({card});
  const base={scope,actor,id,contactOnly:true,expectedRevision:3};
  await assert.rejects(service.edit({...base,payload:{responsible:null,title:"forged"}}),{status:403});
  await assert.rejects(service.edit({...base,payload:{}}),{status:400});
  await assert.rejects(service.edit({...base,expectedRevision:2,payload:{responsible:null}}),{status:409});
  await service.edit({...base,payload:{responsible:{name:"Kontakt",channel:{type:"radio",value:"Funk 1"}}}});
  const revised=calls.find(c=>c[0]==="revise")[1];
  assert.equal(revised.historyAction,"responsible");
  assert.equal(revised.input.title,"Alt");
  assert.equal(revised.input.cardKind,card_kind);
  assert.equal(revised.input.columnId,"erledigt");
  assert.equal(revised.input.details.responsible.channel.value,"Funk 1");
 }
 const {service,calls}=fixture({card:{...row,archived_at:new Date()}});
 await assert.rejects(service.edit({scope,actor,id,contactOnly:true,expectedRevision:3,payload:{responsible:null}}),{status:403});
 assert.ok(!calls.some(c=>c[0]==="revise"));
});

test("in ESAS gezeichnete Fläche folgt der Kachelfarbe, eine eigene Farbe aus der Lagekarte bleibt",async()=>{
  const geometry={type:"Polygon",coordinates:[]};
  const section=style=>({...row,card_kind:"section",incident_type:null,section_color:"#2563eb",details:{mapLink:{lid:"x",rev:4,geometry,style}}});
  const own=fixture({card:section({color:"#2563eb",fillColor:"#2563eb",weight:3})});
  await own.service.edit({scope,actor,id,payload:{areaColor:"#c62828"}});
  const link=own.calls.at(-1)[1].input.details.mapLink;
  assert.deepEqual(link,{lid:"x",rev:5,geometry,style:{color:"#c62828",fillColor:"#c62828",weight:3}});
  const custom=fixture({card:section({color:"#00ff00"})});
  await custom.service.edit({scope,actor,id,payload:{areaColor:"#c62828"}});
  assert.deepEqual(custom.calls.at(-1)[1].input.details.mapLink,{lid:"x",rev:4,geometry,style:{color:"#00ff00"}});
});
