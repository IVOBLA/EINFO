import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {retrieveGeo,fictionalGeoSource} from "../geoProvider.mjs";
import {createExerciseManager} from "../exerciseManager.mjs";
import {inspectModels} from "../modelInventory.mjs";
import {compareRun} from "../runComparison.mjs";
import {reviewPackage} from "../reviewPackage.mjs";
import {standardCases} from "../catalog.mjs";
import {normalizeTaskConfig,selectTaskConfig} from "../../../server/utils/llmTaskConfig.mjs";
import {ollamaDouble,model} from "./support/knowledgeFixture.mjs";

const cases=standardCases.filter(c=>c.task==="rag");
const configuration={tasks:{chat:{model:model.name,server:"local",timeout:10000}}};
const taskConfig=selectTaskConfig(normalizeTaskConfig(configuration),"chat");

test("alle 50 Geo-Fälle liefern über den produktiven Router genau die erwartete Treffermenge",async()=>{
  assert.equal(cases.length,50);
  for(const fixture of cases){
    const {context,geo}=await retrieveGeo({fixture,taskConfig});
    assert.equal(geo.retrieval.exactSet,true,fixture.id+" "+JSON.stringify(geo.rankedIds));
    assert.match(geo.intent,/^geo_(list|count)$/);
    // The answer context names the hits, never an excluded entry.
    for(const row of fixture.fixture.corpus)assert.equal(context.includes(row.text),fixture.expectedIds.includes(row.id),fixture.id+" "+row.id);
  }
});

test("Geo-Bestand ist fiktiv und vollständig vom Fall vorgegeben",async()=>{
  const [hospital]=cases.filter(c=>c.id==="rag-hospital");
  await assert.rejects(retrieveGeo({fixture:{...hospital,fixture:undefined},taskConfig}),{status:409});
  // A question outside the Geo intents would reach the real knowledge index.
  await assert.rejects(retrieveGeo({fixture:{...hospital,prompt:"Was ist der Zweck einer Lagefeststellung?"},taskConfig}),{status:409});
  const geo=fictionalGeoSource(hospital.fixture),center={lat:46.72,lon:14.09};
  assert.deepEqual((await geo.listPoi({categoryNorms:["amenity:hospital"],center,radiusM:8000})).map(r=>r.osm_id),["fk-1","fk-2"]);
  assert.deepEqual((await geo.nearestPoi({center,limit:1})).map(r=>r.osm_id),["fk-1"]);
  assert.deepEqual(await geo.listPoi({categoryNorms:["amenity:hospital"],limit:1,offset:1,includeTotal:true}).then(r=>[r.rows.length,r.total]),[1,3]);
  assert.equal(await geo.findMunicipality("Unbekannt"),null);
});

test("Geo-Suche als Lauf: Chatmodell, Chat-Vorlage, Trefferprüfung im Core, Prüfpaket",async t=>{
  const templates=JSON.parse(await readFile(new URL("../../../server/db/seeds/prompt-templates.json",import.meta.url),"utf8"));
  const ollama=await ollamaDouble(t);
  let run,rows=[],held=false;
  const repository={settings:async()=>({enabled:true}),listCustomCases:async()=>[],
    create:async data=>{rows=[];run=JSON.parse(JSON.stringify({...data,catalog_version:data.catalogVersion,status:"queued",nextIndex:0}));},
    load:async()=>structuredClone(run),start:async()=>{run.status="running";},finish:async(_,status)=>{run.status=status;},
    checkpoint:async(_,i,result)=>{rows.push({case_index:i,result:JSON.parse(JSON.stringify(result))});run.nextIndex++;},markRecovery:assert.fail};
  const maintenance={status:()=>held?{id:run.id}:null,acquire:async({id})=>{held=true;return {operationId:id,assertExclusive:async()=>{},release:async()=>{held=false;},requireRecovery:assert.fail};}};
  const manager=createExerciseManager({repository,maintenance,authorize:async()=>true,loadConfiguration:async()=>configuration,localBaseUrl:ollama.baseUrl,
    probe:Object.assign(assert.fail,{captureSequence:assert.fail,applySequence:assert.fail}),resolveScope:assert.fail,loadTemplates:async()=>templates,
    readBehavior:assert.fail,loadSummaryOverrides:assert.fail});
  for(const [mode,count] of [["quick",10],["full",50]]){
    const {runId,total}=await manager.prepare({actor:"a",request:{mode,tasks:["rag"]}});
    assert.equal(total,count);
    await manager.start({runId,actor:"a"});
    const result=await manager.settle();
    assert.equal(result.phase,"completed",result.error??"");
    assert.ok(rows.every(({result:r})=>r.modelName===model.name&&r.evaluation.retrieval.exactSet===true&&r.evaluation.retrievalExactRequired===true&&
      r.evaluation.manualReviewRequired===true&&r.knowledge===undefined));
  }
  assert.ok(!ollama.requests.some(r=>r.path==="/api/embed"));
  assert.match(ollama.requests.find(r=>r.path==="/api/chat").body.messages.at(-1).content,/GEOGRAFISCHE ERGEBNISSE/);
  const packet=reviewPackage(run,rows);
  assert.equal(packet.confidential,undefined);
  assert.ok(packet.cases.every(c=>c.geo.exactSet===true&&c.geo.corpus.length>0&&c.geo.rankedIds.length===c.geo.expectedIds.length));
  const wrong=structuredClone(rows);wrong[0].result.evaluation.retrieval={...wrong[0].result.evaluation.retrieval,exactSet:false};
  assert.equal(compareRun(run,wrong)[0].mandatoryFailed,1);
  await assert.rejects(manager.prepare({actor:"a",request:{mode:"custom",tasks:["rag"]}}),{status:409});
  const inventory=await inspectModels({request:{task:"rag",serverId:"local"},loadConfiguration:async()=>configuration,localBaseUrl:ollama.baseUrl});
  assert.equal(inventory.baseline.name,model.name);
  assert.deepEqual(inventory.models.map(m=>m.name),[model.name]);
});
