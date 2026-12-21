import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {standardCases} from "../catalog.mjs";
import {seedFor,createStandardSimulationProvider,isStandardSimulationCase} from "../standardSimulation.mjs";

const templates=JSON.parse(await readFile(new URL("../../../server/db/seeds/prompt-templates.json",import.meta.url),"utf8"));
const lease={operationId:"run-1",assertExclusive:async()=>{}};
const base={version:"leer-2026-12-21.1",digest:"f".repeat(64)};
const scope={id:"ki-benchmark-fiktiv",generation:null};

test("Fallvorgabe enthält nur die im Katalogtext genannten fiktiven Zusätze",()=>{
  const external=standardCases.find(f=>f.id==="operations-flood-bridge-external");
  assert.deepEqual(seedFor(external),{onlineRoles:["S3"],incidents:[],
    protocol:[{nr:17,sender:"S3",recipient:"POL",content:"Rückfrage Nr. 17: Bitte bestätigte Lage melden."}]});
  const revision=standardCases.find(f=>f.id==="operations-flood-bridge-revision");
  assert.deepEqual(seedFor(revision).incidents,[{key:"i1",title:"Einsatzstelle i1"}]);
  assert.equal(isStandardSimulationCase(standardCases.find(f=>f.context?.phase==="experimental")),false);
  assert.equal(isStandardSimulationCase({...external,prompt:"verändert"}),false);
});

test("Simulationsstart und Einzelschritt verwenden den Core-Ausgangszustand und binden dessen Prüfsumme",async()=>{
  const seen=[];
  const snapshot={scope,roles:{active:["S3"],missing:["S1","S2"]},board:{columns:{neu:{items:[]},"in-bearbeitung":{items:[]},erledigt:{items:[]}}},
    protocol:[{id:"uuid",nr:17,information:"Rückfrage Nr. 17: Bitte bestätigte Lage melden."}],revisions:{incidents:{},protocol:{uuid:0}},
    validationContext:{activeRoles:["S3"],incidentIds:[],protocolNumbers:[17],taskIds:[]}};
  let proofBase=base;
  const probe=Object.assign(async args=>{seen.push(args);return {applicationVerified:true,rollbackVerified:true,base:proofBase};},
    {capture:async args=>{seen.push(args);return {rollbackVerified:true,snapshot:structuredClone(snapshot),base};}});
  const provider=createStandardSimulationProvider({probe,resolveScope:async()=>scope,loadTemplates:async()=>templates,
    loadTaskConfig:async()=>({numCtx:4096,maxTokens:500,temperature:.1})});
  for(const id of ["operations-flood-bridge-external","start-flood-bridge-initial"]){
    const fixture=standardCases.find(f=>f.id===id);
    assert.ok(fixture,id);
    const prepared=await provider.prepare({item:{index:0,fixture},lease});
    assert.deepEqual(seen.at(-1).seed,seedFor(fixture));
    assert.deepEqual(prepared.fictionalBase,base);
    assert.ok(prepared.messages.some(m=>m.role==="user"&&m.content.includes(fixture.prompt)));
    assert.doesNotMatch(JSON.stringify(prepared.messages),new RegExp(fixture.criterion.slice(0,20)));
    const phase=fixture.task==="start"?"start":"operations";
    await provider.apply({...prepared.applicationContext,phase,raw:"{}",lease});
    assert.equal(seen.at(-1).baseDigest,base.digest);
    await assert.rejects(provider.apply({...prepared.applicationContext,phase:phase==="start"?"operations":"start",raw:"{}",lease}),{status:409});
    proofBase={...base,digest:"e".repeat(64)};
    await assert.rejects(provider.apply({...prepared.applicationContext,phase,raw:"{}",lease}),{code:"BENCHMARK_APPLICATION_UNCONFIRMED"});
    proofBase=base;
  }
  await assert.rejects(provider.prepare({item:{index:0,fixture:standardCases.find(f=>f.task==="chat")},lease}),/Katalogfall/);
});
