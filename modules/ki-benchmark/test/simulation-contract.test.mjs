import test from 'node:test';
import assert from 'node:assert/strict';
import {validateSimulationResponse} from '../../../chatbot/server/simulation_contract.js';
const valid={operations:{protokoll:{create:[{information:"Straße gesperrt",infoTyp:"Info",anvon:"Von: POL",richtung:"ein"}]}}};
test('experimental: strict JSON and protocol only',()=>{
  assert.equal(validateSimulationResponse(JSON.stringify(valid),'experimental').valid,true);
  for(const raw of ['```json\n'+JSON.stringify(valid)+'\n```','{}',JSON.stringify({operations:{...valid.operations,board:{}}})])
    assert.equal(validateSimulationResponse(raw,'experimental').valid,false);
});
test('reject active sender, bad type and unknown reference',()=>{
  for(const change of [{anvon:"S2"},{richtung:"foo"},{bezugNr:5},{information:null}]){
    const value=structuredClone(valid);Object.assign(value.operations.protokoll.create[0],change);
    assert.equal(validateSimulationResponse(JSON.stringify(value),'experimental',{activeRoles:['S2'],protocolNumbers:new Set()}).valid,false);
  }
});
test('normal operations: no task writes, valid board shape, S2 update permission',()=>{
  const value={operations:{board:{createIncidentSites:[],updateIncidentSites:[{incidentId:"i1",changes:{status:"in-bearbeitung"}}]},protokoll:{create:[]}}};
  assert.equal(validateSimulationResponse(JSON.stringify(value),'operations',{incidentIds:new Set(['i1'])}).valid,true);
  assert.equal(validateSimulationResponse(JSON.stringify(value),'operations',{activeRoles:['S2']}).valid,false);
  assert.equal(validateSimulationResponse(JSON.stringify(value),'operations',{incidentIds:new Set()}).valid,false);
  value.operations.aufgaben={create:[]};
  assert.equal(validateSimulationResponse(JSON.stringify(value),'operations').valid,false);
});

test('board status follows the operational column IDs',()=>{
  const value={operations:{board:{createIncidentSites:[],updateIncidentSites:[{incidentId:"i1",changes:{status:"erledigt"}}]},protokoll:{create:[]}}};
  assert.equal(validateSimulationResponse(JSON.stringify(value),'operations').valid,true);
  value.operations.board.updateIncidentSites[0].changes.status="closed";
  assert.equal(validateSimulationResponse(JSON.stringify(value),'operations').valid,false);
});

test('supported LAWZ replies are accepted without changing sender',()=>{
 const value=structuredClone(valid);value.operations.protokoll.create[0].anvon="Von: LAWZ";
 const result=validateSimulationResponse(JSON.stringify(value),'experimental');
 assert.equal(result.valid,true);assert.equal(result.parsed.operations.protokoll.create[0].anvon,"Von: LAWZ");
});
