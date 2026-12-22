import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import {FAILURES,BenchmarkFailure,errorData,errorFrom,failureCode,failureMessage,failureView,runFailureCode} from "../failureCatalog.mjs";
import {createOllamaAdapter} from "../ollama.mjs";
import {createBenchmarkManager} from "../manager.mjs";
import {createBenchmarkRepository} from "../repository.mjs";
import {describeRun} from "../runOverview.mjs";
import {createOperationalMaintenance} from "../../../server/services/operationalMaintenance.mjs";
import {createRestoreGate} from "../../../server/utils/restoreGate.mjs";

const id="00000000-0000-4000-8000-000000000001";
test("jeder Code hat Text und Handlungshinweis und steht in der Datenbankprüfung",()=>{
  const sql=fs.readFileSync(new URL("../migrations/core-005.sql",import.meta.url),"utf8");
  const listed=[.../failure_code IN \(([^)]+)\)/.exec(sql)[1].matchAll(/'([A-Z_]+)'/g)].map(m=>m[1]);
  assert.deepEqual(listed,Object.keys(FAILURES));
  const guide=fs.readFileSync(new URL("../NUC.md",import.meta.url),"utf8");
  for(const [code,{text,hint}] of Object.entries(FAILURES)){
    assert.ok(guide.includes("| `"+code+"` | "+text+" | "+hint+" |"),"NUC.md: "+code);
    assert.ok(text.length>5&&hint.length>5&&hint.length<=300,code);
    assert.deepEqual(failureView(code),{errorCode:code,error:text,errorHint:hint});
    assert.equal(failureCode(new BenchmarkFailure(code)),code);
  }
  assert.throws(()=>new BenchmarkFailure("FREI"),TypeError);
  assert.deepEqual(failureView("FREI"),{errorCode:null,error:null,errorHint:null});
});
test("Zuordnung über Code, Ursache und Fehlerart, nie über den Text",()=>{
  assert.equal(failureCode(Error("Ollama-Version während Test geändert")),"UNKNOWN");
  assert.equal(failureCode(Object.assign(Error("x"),{failureCode:"FREI"})),"UNKNOWN");
  assert.equal(failureCode(Object.assign(Error("x"),{code:"BENCHMARK_KNOWLEDGE_CHANGED"})),"KNOWLEDGE_CHANGED");
  assert.equal(failureCode(Error("außen",{cause:new BenchmarkFailure("TIMEOUT")})),"TIMEOUT");
  assert.equal(failureCode(Object.assign(Error("x"),{code:"53100"})),"STORAGE_FAILED");
  assert.equal(failureCode(new DOMException("x","TimeoutError")),"TIMEOUT");
  assert.equal(failureCode(null),"UNKNOWN");
  // Established recovery codes keep their effect next to the catalog code.
  const both=new BenchmarkFailure("FOREIGN_MODEL",undefined,{code:"BENCHMARK_MODEL_UNCONFIRMED"});
  assert.deepEqual([both.code,failureCode(both)],["BENCHMARK_MODEL_UNCONFIRMED","FOREIGN_MODEL"]);
  const cleanup=new BenchmarkFailure("MODEL_NOT_UNLOADED");
  assert.equal(runFailureCode(new BenchmarkFailure("TIMEOUT"),{cleanupError:cleanup}),"TIMEOUT");
  assert.equal(runFailureCode(Error("x"),{cleanupError:cleanup}),"MODEL_NOT_UNLOADED");
  assert.equal(runFailureCode(Error("x"),{aborted:true}),"ABORTED");
  assert.equal(runFailureCode(Error("x"),{aborted:true,cleanupError:cleanup}),"MODEL_NOT_UNLOADED");
});
test("Codes überstehen den Weg aus dem Worker, Logtext ohne Antwortinhalt",()=>{
  const sent=structuredClone(errorData(new BenchmarkFailure("MODEL_MISSING",undefined,{status:409})));
  assert.equal(failureCode(errorFrom(sent)),"MODEL_MISSING");
  assert.equal(errorFrom(sent).status,409);
  let parse;try{JSON.parse("Geheime Antwort");}catch(error){parse=error;}
  assert.doesNotMatch(failureMessage(errorFrom(structuredClone(errorData(parse)))),/Geheim/);
  assert.doesNotMatch(failureMessage(Error("Feld \""+"geheim ".repeat(12)+"\" ungültig\nzweite Zeile")),/geheim|zweite/);
  assert.equal(failureMessage(Error("x".repeat(900))).length,500);
  assert.equal(failureMessage(Error("http://user:pw@host nicht erreichbar")),"http://host nicht erreichbar");
});
test("Ollama: nicht erreichbar, Zeitlimit, fehlendes Modell, Ladefehler und ungültige Antwort",async()=>{
  let reply;
  const server=http.createServer((req,res)=>{req.resume();reply(res);});
  await new Promise(done=>server.listen(0,"127.0.0.1",done));
  const url="http://127.0.0.1:"+server.address().port,client=createOllamaAdapter({baseUrl:url});
  const run=(timeout=5000,signal)=>client.generate({model:"m",messages:[],timeout,signal}).then(()=>null,error=>error);
  const stream=(...lines)=>res=>{res.setHeader("Content-Type","application/x-ndjson");res.end(lines.map(l=>JSON.stringify(l)).join("\n"));};
  try{
    reply=res=>{res.statusCode=404;res.end();};assert.equal(failureCode(await run()),"MODEL_MISSING");
    reply=res=>{res.statusCode=500;res.end();};assert.equal(failureCode(await run()),"MODEL_LOAD_FAILED");
    reply=stream({error:"PRIVATE"});
    const failed=await run();assert.equal(failureCode(failed),"MODEL_LOAD_FAILED");assert.doesNotMatch(failureMessage(failed),/PRIVATE/);
    reply=stream({done:true,message:{content:"",thinking:"x"}});assert.equal(failureCode(await run()),"MODEL_NO_ANSWER");
    reply=stream({done:false,message:{content:"x"}});assert.equal(failureCode(await run()),"OLLAMA_RESPONSE_INVALID");
    reply=()=>{};assert.equal(failureCode(await run(50)),"TIMEOUT");
    reply=res=>{res.setHeader("Content-Type","application/x-ndjson");res.write("\n");};assert.equal(failureCode(await run(50)),"TIMEOUT");
    // The administrator's abort is no Ollama failure.
    const stop=new AbortController();reply=()=>stop.abort(Error("Abbruch"));
    assert.equal((await run(5000,stop.signal)).message,"Abbruch");
  }finally{server.closeAllConnections();await new Promise(done=>server.close(done));}
  assert.equal(failureCode(await run()),"OLLAMA_UNREACHABLE");
});
function manager({state={},execute=async()=>({}),finish,readState}={}){
  const stored=[],log=[];let marker=null,run={id,status:"queued",nextIndex:0,plan:[{index:0,fixture:{id:"chat-1",task:"chat"},model:{name:"m:1b",serverId:"local"}}]};
  const idle={staffActive:false,masterUnlocked:true,simulationActive:false,scanActive:false,otherOperationActive:false,externalWritersActive:false};
  const maintenance=createOperationalMaintenance({gate:createRestoreGate(),authorize:async()=>true,readState:readState??(async()=>({...idle,...state})),verifyRecovery:async()=>true,
    repository:{read:async()=>marker,acquire:async value=>marker=value,release:async()=>{marker=null;}}});
  const repository={settings:async()=>({enabled:true}),load:async()=>structuredClone(run),start:async()=>{run.status="running";},checkpoint:async()=>{},
    finish:finish??(async(_id,status,_lease,code)=>{run.status=status;stored.push([status,code??null]);}),
    markRecovery:async(_id,code)=>{stored.push(["recovery",code]);},recordRefusal:async(_id,code)=>{if(run.status==="queued")stored.push(["queued",code]);}};
  const m=createBenchmarkManager({repository,maintenance,authorize:async()=>true,createAdapter:async()=>({execute,cleanup:async()=>{}}),report:entry=>log.push(entry)});
  return {stored,log,async run(){await m.start({runId:id,actor:"1"});return m.settle();}};
}
test("abgelehnter Start: jeder Grund erhält seinen Code und bleibt beim geplanten Lauf",async()=>{
  for(const [state,code] of [[{staffActive:true},"STAFF_ACTIVE"],[{masterUnlocked:false},"MASTER_LOCKED"],[{scanActive:true},"OTHER_OPERATION"],
    [{otherOperationActive:true},"OTHER_OPERATION"],[{externalWritersActive:true},"EXTERNAL_ACCESS"]]){
    const f=manager({state}),result=await f.run();
    assert.deepEqual([result.phase,result.errorCode,result.error,result.errorHint],["failed",code,FAILURES[code].text,FAILURES[code].hint]);
    assert.deepEqual(f.stored,[["queued",code]]);
  }
});
test("Fehler im Lauf: Code gespeichert, Logeintrag mit Fall und Modell, kein Freitext im Status",async()=>{
  const known=manager({execute:async()=>{throw new BenchmarkFailure("TASK_CONFIG_CHANGED");}});
  assert.equal((await known.run()).errorCode,"TASK_CONFIG_CHANGED");
  assert.deepEqual(known.stored,[["failed","TASK_CONFIG_CHANGED"]]);
  assert.deepEqual(known.log,[{runId:id,code:"TASK_CONFIG_CHANGED",phase:"failed",caseIndex:0,caseId:"chat-1",task:"chat",model:"m:1b",serverId:"local",message:FAILURES.TASK_CONFIG_CHANGED.text}]);
  const unknown=manager({execute:async()=>{JSON.parse("PRIVATE Antwort");}}),result=await unknown.run();
  assert.deepEqual([result.errorCode,result.error,result.errorHint],["UNKNOWN","Unbekannter Fehler","Details im Serverlog."]);
  assert.ok(!Number.isNaN(Date.parse(result.failedAt)));
  assert.doesNotMatch(JSON.stringify([result,unknown.log]),/PRIVATE/);
  const recovery=manager({execute:async()=>{throw new BenchmarkFailure("APPLICATION_UNCONFIRMED",undefined,{code:"BENCHMARK_APPLICATION_UNCONFIRMED"});}});
  assert.deepEqual([(await recovery.run()).phase,recovery.stored],["recovery",[["recovery","APPLICATION_UNCONFIRMED"]]]);
});
test("ältere Modulrevision speichert nur den Status, Laufliste zeigt fehlende Gründe",async()=>{
  const lease={operationId:id,withTransactionFence:(transaction,work)=>transaction(work)};
  for(const [version,columns] of [[4,false],[5,true]]){
    const sql=[];
    const repository=createBenchmarkRepository({coreTransaction:fn=>fn({query:async(text,params)=>{
      if(text.includes("core_version"))return {rows:[{version}]};sql.push([text,params]);return {rowCount:1,rows:[]};}})});
    await repository.finish(id,"failed",lease,"TIMEOUT");
    assert.equal(sql[0][0].includes("failure_code"),columns);
    if(columns)assert.deepEqual(sql[0][1],[id,"failed","TIMEOUT",FAILURES.TIMEOUT.hint]);
    assert.equal(await repository.recordRefusal(id,"STAFF_ACTIVE"),columns);
    await repository.finish(id,"completed",lease,"TIMEOUT");
    assert.equal(sql.at(-1)[0].includes("failure_code"),false);
  }
  const base={task:"chat",textMode:"quick",fixtureVersion:"alt",catalog_version:"alt"};
  assert.deepEqual(describeRun({...base,status:"failed",failureCode:null}).failure,{code:null,text:"Grund nicht erfasst",hint:null});
  assert.equal(describeRun({...base,status:"queued",failureCode:"STAFF_ACTIVE"}).failure.code,"STAFF_ACTIVE");
  assert.equal("failure" in describeRun({...base,status:"queued",failureCode:null}),false);
});
