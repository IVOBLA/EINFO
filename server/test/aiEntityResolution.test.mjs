import test from "node:test";
import assert from "node:assert/strict";
import {resolveAiEntities} from "../services/aiEntityResolution.mjs";
const catalog={incidentTypes:["Brand Gebäude","Brand Wald"],cards:[{id:"a",title:"Brand",humanId:"E12",kind:"incident"},{id:"b",title:"Nord",kind:"section"}],units:[{id:"v",label:"TLF Poitschach",brigade:"FF Poitschach"},{id:"w",label:"KLF Poitschach",brigade:"FF Poitschach"}],tasks:[{id:"t",title:"Diesel"}],roles:[{id:"LTSTB",label:"Leiter des Stabes"}],knowledge:[{id:"k",subject:"Bereitstellungsraum"}],geoKnowledge:[{id:"g",subject:"Rüsthaus"}]};
const run=(action,parameters)=>resolveAiEntities({action,parameters},catalog);
test("all entity kinds map to canonical catalog values",()=>{
 for(const [a,p,expected] of [
 ["board.create",{typ:"brand gebäude",areaCardId:"Nord"},{typ:"Brand Gebäude",areaCardId:"b"}],
 ["board.edit",{id:"E12"},{id:"a"}],
 ["board.assignVehicle",{id:"E12",vehicleId:"tlf poitschach"},{id:"a",vehicleId:"v"}],
 ["board.assignBrigade",{id:"E12",groupName:"ff poitschach"},{id:"a",groupName:"FF Poitschach"}],
 ["task.edit",{id:"Diesel",relatedIncidentId:"E12"},{id:"t",relatedIncidentId:"a"}],
 ["etb.create",{incidentId:"E12"},{incidentId:"a"}],
 ["protocol.create",{recipients:["Leiter des Stabes"]},{recipients:["LTSTB"]}],
 ["memory.correct",{id:"Bereitstellungsraum"},{id:"k"}],
 ["geo.forget",{id:"Rüsthaus"},{id:"g"}]
 ])assert.deepEqual(run(a,p).input.parameters,expected);
});
test("ambiguity, unknown values and forbidden section references never auto-select",()=>{
 assert.equal(run("board.create",{typ:"Brand"}).clarification.choices.length,2);
 assert.equal(run("board.edit",{id:"invented"}).clarification.field,"id");
 assert.equal(run("board.create",{areaCardId:"E12"}).clarification.field,"areaCardId");
 assert.equal(run("board.assignVehicle",{id:"E12",vehicleId:"Poitschach"}).clarification.choices.length,2);
});
test("free text and optional null values remain unchanged",()=>{
 const p={title:"Diesel",description:"Brand",areaCardId:null};
 assert.deepEqual(run("board.create",p).input.parameters,p);
});
