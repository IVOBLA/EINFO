import test from "node:test";
import assert from "node:assert/strict";
import {loadPackCourse,packCourseTick,packCourseTime,isPackCourse,openCourseQuestions,PACK_COURSE_STEPS,PACK_COURSE_VERSION} from "../packCourse.mjs";
import {standardCases} from "../catalog.mjs";
import {buildExecutionPlan} from "../runner.mjs";
import {validateSimulationResponse} from "../../../chatbot/server/simulation_contract.js";
import {createExerciseManager} from "../exerciseManager.mjs";
import {normalizeTaskConfig} from "../../../server/utils/llmTaskConfig.mjs";
import {ollamaDouble,model} from "./support/knowledgeFixture.mjs";

const cases=loadPackCourse(),ticks=cases.map((_,i)=>packCourseTick(i));
test("ScenarioPack-Verlauf: fester fiktiver Weltverlauf, getrennt von den 21 Einzelfällen",()=>{
  assert.equal(cases.length,PACK_COURSE_STEPS);
  assert.equal(new Set(cases.map(c=>c.id)).size,36);
  assert.ok(cases.every(c=>c.version===PACK_COURSE_VERSION&&isPackCourse({fixture:c})));
  assert.ok(!standardCases.some(c=>c.context?.course||c.id.startsWith("pack-verlauf")));
  assert.equal(standardCases.filter(c=>c.context?.phase==="experimental").length,21);
  // The production world engine moves on: level, dam state and forecast.
  assert.equal(ticks[0].world.delta.initial,true);
  for(let i=1;i<36;i++)assert.equal(ticks[i].world.now.pegel_cm-ticks[i-1].world.now.pegel_cm,ticks[i].world.delta.pegelDiff??0);
  assert.deepEqual([...new Set(ticks.map(t=>t.world.now.damm_status))],["OK","BEOBACHTUNG","KRITISCH"]);
  assert.equal(ticks[10].world.forecast[1].pegel_cm,ticks[16].world.now.pegel_cm);
  assert.doesNotMatch(JSON.stringify(cases)+JSON.stringify(ticks),/Feldkirchen|Glan|Klagenfurt/);
});
test("Weltmeldungen erfüllen den produktiven Vertrag; Fakten widersprechen dem Weltstand nicht",()=>{
  for(const [i,tick] of ticks.entries()){
    const checked=validateSimulationResponse(tick.raw,"operations",{activeRoles:[]});
    assert.equal(checked.valid,true,checked.error);
    const messages=checked.parsed.operations.protokoll.create;
    assert.deepEqual(messages.at(-1),tick.question);
    assert.ok(messages.every(m=>m.information.length<=100),"compressProtokoll kürzt bei 100 Zeichen");
    const changed=messages.find(m=>/Neuer Dammstatus/.test(m.information));
    if(/Dammstatus/.test(tick.question.information))assert.equal(changed,undefined,"Frage und Statuswechsel im selben Takt "+(i+1));
    assert.ok(tick.fact===null||cases[i].expectedFacts[0]===tick.fact);
  }
  assert.equal(ticks.filter(t=>JSON.parse(t.raw).operations.board.createIncidentSites.length).length,1);
  assert.equal(ticks.filter(t=>t.fact===null).length,3);
});
test("offene Rückfragen: nur Fragen der Welt ohne Rückmeldung",()=>{
  const {question:q}=ticks[1];
  const row={nr:5,infoTyp:"Rueckfrage",anvon:"Von: "+q.anvon,ergehtAn:q.ergehtAn,information:q.information,rueckmeldung1:""};
  assert.deepEqual(openCourseQuestions([row,{...row,nr:6,rueckmeldung1:"answered"},{...row,nr:7,information:"Eigene Frage des Modells?"}],1).map(r=>r.nr),[5]);
  assert.deepEqual(openCourseQuestions([row],0),[]);
});
test("Laufplanung: 36 zusammenhängende Takte je Modell und Wiederholung, unveränderlich geprüft",async t=>{
  const ollama=await ollamaDouble(t);
  let run;
  const repository={settings:async()=>({enabled:true}),listCustomCases:assert.fail,comparisonRows:async()=>[],
    create:async data=>{run=JSON.parse(JSON.stringify({...data,catalog_version:data.catalogVersion,status:"queued",nextIndex:0}));},load:async()=>structuredClone(run)};
  const configuration=normalizeTaskConfig({tasks:{operations:{model:model.name}}});
  const acquired=[];
  const manager=createExerciseManager({repository,maintenance:{status:()=>null,acquire:async({id})=>{acquired.push(id);return {operationId:id,assertExclusive:async()=>{},release:async()=>{},requireRecovery(){}};}},
    authorize:async()=>true,loadConfiguration:async()=>configuration,localBaseUrl:ollama.baseUrl,
    probe:Object.assign(assert.fail,{captureSequence:assert.fail,applySequence:assert.fail}),resolveScope:assert.fail,loadTemplates:assert.fail,readBehavior:assert.fail,loadSummaryOverrides:assert.fail});
  const {total}=await manager.prepare({actor:"a",request:{mode:"pack-course",tasks:["operations"],repetitions:2}});
  assert.equal(total,72);
  assert.deepEqual(run.plan[36].sequence,{startIndex:36,step:0,total:36});
  assert.ok(run.plan.every(i=>i.textMode==="pack-course"));
  assert.equal(packCourseTime({item:run.plan[37],fixture:run.plan[37].fixture}),Date.parse("2026-06-01T06:10:00Z"));
  await assert.rejects(manager.prepare({actor:"a",request:{mode:"pack-course",tasks:["chat"]}}));
  for(const change of [p=>{p[3].fixture.prompt="geändert";},p=>{p.pop();},p=>{p[1].textMode="custom";}]){
    const saved=structuredClone(run);change(run.plan);
    await manager.start({runId:run.id,actor:"a"}).catch(()=>{});
    assert.notEqual((await manager.settle().catch(()=>null))?.phase,"completed");
    assert.ok(!ollama.requests.some(r=>r.path==="/api/chat"));
    run=saved;
  }
  assert.throws(()=>buildExecutionPlan({cases:cases.slice(1),models:[{name:"m",digest:"d",serverId:"s"}],mode:"long"}),/36/);
});
