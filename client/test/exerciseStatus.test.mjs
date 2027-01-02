import test from "node:test";
import assert from "node:assert/strict";
import { exerciseChoices, exerciseView } from "../src/utils/exerciseStatus.mjs";

const sim=(over={})=>({ok:true,simulation:{running:true,paused:false,waitingForRoles:false,scenarioActive:true,scenarioId:"hw",scenarioTitle:"Hochwasser",
  elapsedMinutes:20,durationMinutes:120,gefahren:[],verlauf:[],...over}});

test("jeder Zustand der Übung hat eine eigene Anzeige", () => {
  const faelle=[
    [null,"loading",false],
    [{ok:false,chatbotOffline:true},"offline",false],
    [{ok:false,error:"HTTP 503"},"error",false],
    [sim(),"running",true],
    [sim({waitingForRoles:true}),"waiting",true],
    [sim({running:false,paused:true}),"paused",true],
    [sim({running:false,scenarioActive:false}),"finished",false],
    [sim({running:false,scenarioActive:false,scenarioId:null,scenarioTitle:null}),"idle",false],
  ];
  for(const [data,state,active] of faelle){
    const view=exerciseView(data);
    assert.deepEqual([view.state,view.active],[state,active]);
    assert.ok(view.label,state);
  }
  assert.equal(exerciseView({ok:false,error:"HTTP 503"}).hint,"HTTP 503");
});

test("angehalten geht vor fehlender Anmeldung, sonst fehlte „Fortsetzen“", () => {
  assert.equal(exerciseView(sim({running:false,paused:true,waitingForRoles:true})).state,"paused");
});

test("Übungszeit, Gefahren und Verlauf: neueste zuerst, höchstens acht", () => {
  const view=exerciseView(sim({gefahren:[{titel:"Damm",status:"offen",stufe:1},{titel:"Keller",status:"entspannt",stufe:0}],
    verlauf:Array.from({length:12},(_,i)=>({minute:i*5,text:"E"+i}))}));
  assert.equal(view.time,"20 min von 120 min");
  assert.deepEqual(view.hazards,["Damm: offen, Eskalationsstufe 1","Keller: entspannt"]);
  assert.equal(view.log.length,8);
  assert.equal(view.log[0],"Minute 55: E11");
  assert.equal(exerciseView(sim({durationMinutes:null})).time,"20 min");
});

test("nur Vorlagen mit Drehbuch sind startbar", () => {
  assert.deepEqual(exerciseChoices([{template:{id:"a",title:"A",duration_minutes:60,drehbuch:{}}},{template:{id:"b",title:"B"}}]),[
    {id:"a",startable:true,label:"A (60 min)"},
    {id:"b",startable:false,label:"B – ohne Drehbuch, nicht startbar"},
  ]);
  assert.deepEqual(exerciseChoices(undefined),[]);
});
