import test from 'node:test';
import assert from 'node:assert/strict';
import {simulationFormat,simulationSchema,validateSimulationResponse} from '../../../chatbot/server/simulation_contract.js';
const valid={operations:{board:{createIncidentSites:[],updateIncidentSites:[]},protokoll:{create:[{information:"Straße gesperrt",infoTyp:"Info",anvon:"Von: POL",richtung:"ein"}]}}};
test('operations: strict JSON without additional fields',()=>{
  assert.equal(validateSimulationResponse(JSON.stringify(valid),'operations').valid,true);
  for(const raw of ['```json\n'+JSON.stringify(valid)+'\n```','{}',JSON.stringify({operations:{...valid.operations,aufgaben:{}}})])
    assert.equal(validateSimulationResponse(raw,'operations').valid,false);
});
test('reject active sender, bad type and unknown reference',()=>{
  for(const change of [{anvon:"S2"},{richtung:"foo"},{bezugNr:5},{information:null}]){
    const value=structuredClone(valid);Object.assign(value.operations.protokoll.create[0],change);
    assert.equal(validateSimulationResponse(JSON.stringify(value),'operations',{activeRoles:['S2'],protocolNumbers:new Set()}).valid,false);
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
 const result=validateSimulationResponse(JSON.stringify(value),'operations');
 assert.equal(result.valid,true);assert.equal(result.parsed.operations.protokoll.create[0].anvon,"Von: LAWZ");
});

test('Ausgabeformat für das Modell: nur zulässige Stellen und nur Felder mit Wirkung, Prüfung unverändert',()=>{
  for(const phase of ["start","operations"]){
    const {board,protokoll}=simulationFormat(phase,{activeRoles:["S2","Sachgebiet 3"]}).properties.operations.properties;
    const {anvon,ergehtAn}=protokoll.properties.create.items.properties;
    assert.ok(["POL","LST","GEM","S4","LTSTB"].every(role=>anvon.enum.includes(role)));
    assert.ok(["S2","S3","EL","Einsatzleitung"].every(role=>!anvon.enum.includes(role)));
    assert.ok(ergehtAn.items.enum.includes("S2"));
    const incident=board.properties.createIncidentSites.items;
    assert.deepEqual(Object.keys(incident.properties).sort(),["content","description","latitude","longitude","ort","status","typ"]);
    assert.ok(incident.required.every(key=>incident.properties[key]));
    if(phase==="operations")assert.equal(board.properties.updateIncidentSites.items.properties.changes.properties.assignedVehicles,undefined);
    // Every role offered to the model passes the check.
    for(const role of anvon.enum){
      const value={operations:{board:{createIncidentSites:[],...(phase==="operations"?{updateIncidentSites:[]}:{})},protokoll:{create:[{...valid.operations.protokoll.create[0],anvon:role}]}}};
      assert.equal(validateSimulationResponse(JSON.stringify(value),phase,{activeRoles:["S2","S3"]}).valid,true,role);
    }
  }
  assert.ok(simulationSchema("start").properties.operations.properties.board.properties.createIncidentSites.items.properties.assignedVehicles);
});

test('entfernte Phase der ScenarioPacks wird nicht mehr angenommen',()=>{
  assert.throws(()=>validateSimulationResponse(JSON.stringify(valid),'experimental'),/Unbekannte Simulationsphase/);
});
