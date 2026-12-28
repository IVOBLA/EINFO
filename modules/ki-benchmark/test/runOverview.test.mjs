import test from "node:test";
import assert from "node:assert/strict";
import {CATALOG_VERSION,standardCases} from "../catalog.mjs";
import {loadExerciseCases} from "../longExercise.mjs";
import {CATALOG_OUTDATED,STARTABLE_TEXT_RUNS,describeRun,isOutdatedRun} from "../runOverview.mjs";
import {createExerciseManager} from "../exerciseManager.mjs";
import {reviewPackage} from "../reviewPackage.mjs";
import {createBenchmarkRepository} from "../repository.mjs";
import {createBenchmarkAdminRoutes} from "../adminRoutes.mjs";

const chat=standardCases.find(c=>c.task==="chat");
const run=(fixture,extra={},catalog_version="alt")=>({id:"r",status:"queued",nextIndex:0,catalog_version,plan:[{index:0,fixture,...extra}]});
test("veraltet ist ein Lauf nur, wenn seine eigene Fallversion überholt ist",()=>{
  assert.equal(isOutdatedRun(run({...chat,version:"2026-12-17.2"},{textMode:"quick"})),true);
  assert.equal(isOutdatedRun(run(chat,{textMode:"quick"},CATALOG_VERSION)),false);
  // Own versions: a new standard catalog does not invalidate these runs.
  assert.equal(isOutdatedRun(run(loadExerciseCases()[0],{sequence:{step:0}})),false);
  // Removed on 28.12.2026: stored ScenarioPack runs are readable, never startable.
  for(const textMode of ["experimental","pack-course"])
    assert.equal(isOutdatedRun(run({task:"operations",version:CATALOG_VERSION},{textMode},CATALOG_VERSION)),true);
  assert.equal(isOutdatedRun(run({...loadExerciseCases()[0],version:"alt"},{sequence:{step:0}})),true);
  assert.equal(isOutdatedRun(run({task:"chat",version:"custom-1"},{textMode:"custom"})),false);
  assert.equal(isOutdatedRun(run({task:"scan",version:"custom-1"},{textMode:"scan"})),false);
  assert.equal(isOutdatedRun(run({task:"chat",version:"custom-1"},{textMode:"custom",retryOf:"x"})),true);
  assert.equal(isOutdatedRun(null),false);
});
test("Laufzeile nennt Aufgabe und Eignung, ohne Planfelder doppelt zu liefern",()=>{
  assert.deepEqual(describeRun({id:"r",task:"chat",textMode:"quick",sequence:false,fixtureVersion:"alt",catalog_version:"alt",retryOf:null}),
    {id:"r",catalog_version:"alt",retryOf:null,kind:"chat/quick",outdated:true,retryable:false});
  assert.equal(describeRun({task:"operations",textMode:null,sequence:true,fixtureVersion:"alt"}).kind,"operations/long");
});
test("Start und Prüfpaket nennen den älteren Katalog als Grund",async()=>{
  const old=run({...chat,version:"2026-12-17.2"},{textMode:"quick"},"2026-12-17.2");
  let held=null;
  const lease={assertExclusive:async()=>{},release:async()=>{held=null;}};
  const manager=createExerciseManager({repository:{settings:async()=>({enabled:true}),load:async()=>old,create:assert.fail,loadCustomCase:assert.fail,listCustomCases:assert.fail},
    maintenance:{acquire:async({id})=>{held={id};return lease;},status:()=>held},authorize:async()=>true,
    loadConfiguration:async()=>({}),localBaseUrl:"http://127.0.0.1:1",resolveScope:async()=>({}),probe:Object.assign(async()=>{},{captureSequence:assert.fail,applySequence:assert.fail}),
    loadTemplates:async()=>({}),readBehavior:async()=>({}),knowledge:{}});
  await manager.start({runId:"abcdefff-0000-4000-8000-000000000001",actor:"1"});
  const result=await manager.settle();
  assert.equal(result.phase,"failed");
  assert.equal(result.error,CATALOG_OUTDATED);
  assert.equal(result.errorCode,"CATALOG_OUTDATED");
  assert.throws(()=>reviewPackage({...old,status:"completed",nextIndex:1},[{}]),{status:409,message:/älteren Katalog/});
});
test("Löschen: ältere Modulrevision, Schutz und Audit vor dem Core-Abschluss",async()=>{
  const setup=(version,outcome)=>{
    const log=[];
    const core={query:async sql=>{
      if(sql.includes("core_version"))return {rows:[{version}]};
      if(sql.includes("delete_run")){log.push("delete");return {rows:[{outcome}]};}
      return {rows:[{status:"completed"}]};
    }};
    const config={query:async(sql,params)=>{assert.match(sql,/system_audit/);log.push(params[0]);return {};}};
    return {log,repo:createBenchmarkRepository({coreTransaction:async fn=>{const r=await fn(core);log.push("commit");return r;},configTransaction:fn=>fn(config)})};
  };
  const old=setup(3,"deleted");
  assert.equal(await old.repo.canDeleteRuns(),false);
  await assert.rejects(old.repo.deleteRun({id:"r",actor:"5"}),/--mit-benchmark/);
  assert.equal(old.log.includes("delete"),false);
  for(const [outcome,status] of [["missing",404],["active",409],["referenced",409],[undefined,409]]){
    const {repo,log}=setup(4,outcome);
    await assert.rejects(repo.deleteRun({id:"r",actor:"5"}),{status});
    assert.deepEqual(log,["delete"]);
  }
  const ok=setup(4,"deleted");
  assert.deepEqual(await ok.repo.deleteRun({id:"r",actor:"5"}),{deleted:true,id:"r"});
  assert.deepEqual(ok.log,["delete","5","commit"]);
});
test("Löschroute nur für Administratoren mit entsperrtem Master-Key",async()=>{
  const id="abcdefff-0000-4000-8000-000000000001",calls=[],handlers={};
  const router=Object.fromEntries(["get","post","put","patch","delete"].map(m=>[m,(path,fn)=>{handlers[m+path]=fn;}]));
  let unlocked=false;
  createBenchmarkAdminRoutes({router,hasAdmin:u=>u.admin,isUnlocked:()=>unlocked,repository:{isInstalled:async()=>true,
    settings:async()=>({enabled:false}),listRuns:async()=>[],canDeleteRuns:async()=>true,deleteRun:async args=>{calls.push(args);return {deleted:true};}}});
  const call=async(key,user,params={id})=>{let out;await handlers[key]({user,params},{set(){},json:data=>{out=data;}},e=>{out=e.status;});return out;};
  assert.equal(await call("delete/runs/:id",{id:5,admin:false}),403);
  assert.equal(await call("delete/runs/:id",{id:5,admin:true}),423);
  unlocked=true;
  assert.equal(await call("delete/runs/:id",{id:5,admin:true},{id:"alle"}),400);
  assert.deepEqual(calls,[]);
  assert.deepEqual(await call("delete/runs/:id",{id:5,admin:true}),{deleted:true});
  assert.deepEqual(calls,[{id,actor:"5"}]);
  assert.deepEqual(await call("get/runs",{id:5,admin:true}),{runs:[],deletable:true});
});
test("jeder planbare Lauftyp ist in der Laufliste startbar",async()=>{
  const panel=await readFile(new URL("../../../client/src/components/BenchmarkAdminPanel.jsx",import.meta.url),"utf8");
  const kinds=[...panel.match(/const runModes=\{([\s\S]*?)\n\};/)[1].matchAll(/"([a-z-]+\/[a-z-]+)":/g)].map(match=>match[1]);
  assert.ok(kinds.includes("situation-question/operational-quick")&&kinds.length>20);
  // These three have their own condition in repository.listRuns.
  const own=["operations/long","operations/experimental","operations/pack-course"];
  assert.deepEqual(kinds.filter(kind=>!own.includes(kind)&&!STARTABLE_TEXT_RUNS.includes(kind)),[]);
});
