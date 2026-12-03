import test from "node:test";
import assert from "node:assert/strict";
import {sectionResourceTotals,sectionDirectPersonnel} from "../../../client/src/utils/sectionResourceTotals.js";

const vehicles = new Map([["a",{mannschaft:4}],["b",{mannschaft:6}],["c",{mannschaft:3}],["d",{mannschaft:9}],["clone",{mannschaft:0}]]);
const section = {id:"s",cardKind:"section",isArea:true,assignedVehicles:["a"]};
const incident = {id:"i",cardKind:"incident",areaCardId:"s",assignedVehicles:["b","clone"]};
const area = {id:"r",cardKind:"area",isArea:true,areaCardId:"s",assignedVehicles:["c"],manualPersonnel:5};
const unrelated = {id:"x",cardKind:"area",isArea:true,assignedVehicles:["d"]};
const done = {id:"done",areaCardId:"s",assignedVehicles:[],everVehicles:["d"],everPersonnel:9,manualPersonnel:9};
const board = (neu=[],wip=[],finished=[]) => ({columns:{neu:{items:neu},"in-bearbeitung":{items:wip},erledigt:{items:finished}}});
const totals = b => sectionResourceTotals(b, vehicles, new Set(["clone"]));

test("Abschnitt summiert direkt zugeordnete Ressourcen, Einsätze und freie Bereiche spaltenübergreifend",()=>{
  const state = board([incident],[section,area,unrelated],[done]);
  const before = structuredClone(state);
  assert.deepEqual(totals(state).get("s"),{vehicles:3,persons:15,directPersons:4,childPersons:11});
  assert.equal(totals(state).has("r"),false);
  assert.deepEqual(state,before,"Spaltenheader liest weiterhin unveränderte Einzelzuordnungen");
  assert.equal(state.columns["in-bearbeitung"].items.reduce((n,c)=>n+c.assignedVehicles.length,0),3);
});

test("Zuweisungen, Entfernung und Wechsel des Abschnitts werden neu berechnet",()=>{
  const other={id:"s2",isArea:true,assignedVehicles:[]};
  assert.deepEqual(totals(board([incident],[section,area,other])).get("s"),{vehicles:3,persons:15,directPersons:4,childPersons:11});
  const changed=totals(board([{...incident,areaCardId:"s2"}],[section,{...area,areaCardId:null},other]));
  assert.deepEqual(changed.get("s"),{vehicles:1,persons:4,directPersons:4,childPersons:0});
  assert.deepEqual(changed.get("s2"),{vehicles:1,persons:6,directPersons:0,childPersons:6});
});

test("Abgeschlossene Abschnitte zeigen historische, nicht aktive Ressourcen",()=>{
  const finished={...section,assignedVehicles:[],everVehicles:["a","d"],everPersonnel:4};
  const result=totals(board([incident],[area],[finished,done]));
  assert.deepEqual(result.get("s"),{vehicles:2,persons:13,directPersons:4,childPersons:9});
});

test("Manuelle Personalzahl eines Abschnitts ist nur sein direktes Personal",()=>{
  const result=totals(board([incident],[{...section,manualPersonnel:12},area]));
  assert.deepEqual(result.get("s"),{vehicles:3,persons:23,directPersons:12,childPersons:11});
});


test("Manuell bearbeitete Abschnittsgesamtstärke speichert nur Direktanteil und rechnet bei Kacheländerung neu",()=>{
  const total=totals(board([incident],[section,area])).get("s");
  const manualPersonnel=sectionDirectPersonnel("20",total);
  assert.equal(manualPersonnel,9);
  assert.deepEqual(totals(board([incident],[{...section,manualPersonnel},area])).get("s"),
    {vehicles:3,persons:20,directPersons:9,childPersons:11});
  assert.deepEqual(totals(board([incident],[{...section,manualPersonnel},{...area,areaCardId:null}])).get("s"),
    {vehicles:2,persons:15,directPersons:9,childPersons:6});
  assert.equal(sectionDirectPersonnel("",total),null);
  assert.equal(sectionDirectPersonnel("11",total),0);
  assert.throws(()=>sectionDirectPersonnel("10",total),/mindestens 11/);
  assert.throws(()=>sectionDirectPersonnel("NaN",total),/mindestens 11/);
});
