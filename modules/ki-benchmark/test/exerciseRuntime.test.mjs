import {test} from "node:test";
import {BenchmarkFailure,FAILURES} from "../failureCatalog.mjs";
import assert from "node:assert/strict";
import {createRestoreGate} from "../../../server/utils/restoreGate.mjs";
import {User_authMiddleware} from "../../../server/User_auth.mjs";
import {createExerciseRuntime} from "../exerciseRuntime.mjs";

const id="abcdefff-0000-4000-8000-000000000001";
const base="/api/admin/ki-benchmark";
const off={running:false,starting:false,stopping:false,onceRunning:false};
function setup(extra={}){
  const gate=createRestoreGate();
  let marker=null;
  const state={enabled:true,admin:true,unlocked:true,idle:true,external:true,installed:true,
    workspace:{scenario_id:"test",generation:null,status:"planned",active:false,demo_started_at:null},
    processes:{children:off,fetcher:off,worker:off,chatbot:off},scan:{waiting:0,running:0},locks:0,releases:0};
  const runtime=createExerciseRuntime({gate,
    repository:{isInstalled:async()=>state.installed,settings:async()=>({enabled:state.enabled}),
      create:assert.fail,listCustomCases:assert.fail,load:async()=>{throw Error("PRIVATE");},...extra.repository},
    markers:{read:async()=>marker,acquire:async request=>{state.locks++;return marker=request;},
      release:async()=>{state.releases++;marker=null;},checkPeers:async()=>{}},
    readSession:async token=>token==="valid"?{user:{id:5,username:"einsatzleiter\n",admin:state.admin}}:null,
    hasAdmin:user=>user.admin,isUnlocked:()=>state.unlocked,readWorkspace:async()=>state.workspace,
    processes:()=>state.processes,scanStats:()=>state.scan,backupIdle:()=>state.idle,
    externalWritersStopped:extra.externalWritersStopped??(async()=>state.external),rollbackTransaction:assert.fail,dataDir:".",getOnlineRoles:assert.fail,
    loadConfiguration:assert.fail,loadTemplates:assert.fail,readBehavior:assert.fail,localBaseUrl:"http://localhost:11434",
    services:extra.services,logFailure:extra.logFailure,wait:extra.wait??(async()=>{}),systemIdentity:()=>({systemUser:"bfkdo",host:"nuc"})});
  const call=(action,extra={},runId=id)=>{
    const req={sessionId:"valid",user:{id:5},...extra};
    const res={set(k,v){assert.equal(v,"no-store");},status(code){this.code=code;return this;},json(data){return {code:this.code,data};}};
    return action==="control"?runtime.dispatchControl(req,res):runtime.handle(req,res,action,runId);
  };
  return {state,gate,runtime,call};
}
test("live administrator, installation, grant, scope and master lock precede execution",async()=>{
  const {state,call}=setup();
  assert.equal((await call("status",{sessionId:null})).code,401);
  assert.equal((await call("status",{user:{id:6}})).code,403);
  assert.equal((await call("start",{sessionId:"expired",body:{actor:5}})).code,403);
  assert.equal((await call("start",{},"invalid")).code,400);
  state.unlocked=false;
  assert.equal((await call("prepare")).code,423);
  state.unlocked=true;
  state.enabled=false;
  assert.equal((await call("start")).code,409);
  state.enabled=true;state.installed=false;
  assert.equal((await call("status")).code,409);
  state.installed=true;state.workspace.active=true;
  assert.equal((await call("start")).code,409);
  state.workspace.active=false;state.workspace.demo_started_at=new Date();
  assert.equal((await call("prepare")).code,409);
  assert.equal(state.locks,0);
});

test("Arbeitsbereich eines beendeten Stabs blockiert den Benchmark nicht, ein aktiver Stab und Demomodus schon",async()=>{
  const {state,call}=setup();
  const ended={scenario_id:"stab-2026",generation:"7",status:"ended",active:false,demo_started_at:null};
  state.workspace={...ended};
  const allowed=await call("start");
  assert.notEqual(allowed.code,409,JSON.stringify(allowed.data));
  for(const patch of [{active:true,status:"active"},{demo_started_at:new Date()}]){
    state.workspace={...ended,...patch};
    assert.equal((await call("start")).code,409);
  }
});

test("Freigabe im Adminpanel: Freigeben nur mit Master-Key und ohne aktiven Stab, Sperren immer; ESAS-Benutzer wird protokolliert",async()=>{
  const changes=[];
  const {state,call}=setup({repository:{setExecutionGrant:async input=>{changes.push(input);state.enabled=input.enabled;return {enabled:input.enabled,previous:!input.enabled,changed:true};},
    executionStatus:async()=>({enabled:state.enabled})}});
  state.enabled=false;
  assert.equal((await call("grant",{body:{enabled:"ja"}})).code,400);
  assert.equal((await call("grant",{body:{enabled:true,extra:1}})).code,400);
  state.unlocked=false;
  assert.equal((await call("grant",{body:{enabled:true}})).code,423);
  state.unlocked=true;state.workspace.active=true;
  assert.equal((await call("grant",{body:{enabled:true}})).code,409);
  state.workspace.active=false;
  const granted=await call("grant",{body:{enabled:true}});
  assert.equal(granted.code,200,JSON.stringify(granted.data));
  assert.equal(granted.data.execution.enabled,true);
  state.unlocked=false;state.workspace.active=true;
  assert.equal((await call("grant",{body:{enabled:false}})).code,200);
  assert.deepEqual(changes,[{enabled:true,esasUser:"einsatzleiter",systemUser:"bfkdo",host:"nuc"},
    {enabled:false,esasUser:"einsatzleiter",systemUser:"bfkdo",host:"nuc"}]);
  assert.equal((await call("grant",{user:{id:6},body:{enabled:false}})).code,403);
});

test("Laufstart stoppt Dienste selbst, übergibt die Schreiber-Bestätigung und stellt die Dienste danach wieder her",async()=>{
  const log=[],confirmations=[];
  const services={stop:async()=>{log.push("stop");return {chatbot:true};},restore:async snapshot=>{log.push(["restore",snapshot]);}};
  const {call,runtime}=setup({services,externalWritersStopped:async input=>{confirmations.push(input?.confirmed);return true;}});
  assert.equal((await call("start",{body:{externalWritersConfirmed:"ja"}})).code,400);
  assert.equal((await call("start",{body:{other:true}})).code,400);
  assert.deepEqual(log,[]);
  // The plan cannot be loaded here: start is accepted, the run fails, and the
  // stopped services are restored afterwards.
  const started=await call("start",{body:{externalWritersConfirmed:true}});
  assert.equal(started.code,202,JSON.stringify(started.data));
  await runtime.settle();
  assert.deepEqual(log,["stop",["restore",{chatbot:true}]]);
  assert.ok(confirmations.length>0&&confirmations.every(value=>value===true),String(confirmations));
  // Without confirmation the next admission sees none (valid per run only).
  const first=confirmations.length;
  await call("start");
  await runtime.settle();
  assert.ok(confirmations.length>first&&confirmations.slice(first).every(value=>value===false),String(confirmations));
});

test("Dienste werden wiederhergestellt, wenn der Start abgelehnt wird; ein laufender Einmal-Import blockiert",async()=>{
  const log=[];
  let reads=0;
  const services={stop:async()=>{log.push("stop");return {fetcher:true};},restore:async()=>{log.push("restore");}};
  // The runtime reads the grant before stopping; the manager re-reads it and refuses.
  const {call}=setup({services,repository:{settings:async()=>({enabled:++reads===1})}});
  assert.equal((await call("start")).code,409);
  assert.deepEqual(log,["stop","restore"]);
  const blocked=setup({services:{stop:async()=>{throw Object.assign(Error("Einmaliger Import läuft"),{status:409});},restore:assert.fail}});
  const refused=await blocked.call("start");
  assert.deepEqual(refused,{code:409,data:{error:"Einmaliger Import läuft"}});
});

test("Zwei gleichzeitige Starts: der zweite wird abgelehnt, ohne Dienste oder Bestätigung des ersten zu ändern",async()=>{
  const other="abcdefff-0000-4000-8000-000000000002",log=[],confirmations=[];
  let release;const held=new Promise(resolve=>{release=resolve;});
  const services={stop:async()=>{log.push("stop");await held;return {chatbot:true};},restore:async()=>{log.push("restore");}};
  const {call,runtime}=setup({services,externalWritersStopped:async input=>{confirmations.push(input?.confirmed);return true;},
    repository:{load:async()=>{throw new BenchmarkFailure("MODEL_CHANGED");}}});
  const refused={code:409,data:{error:"Ein anderer Lauf wird bereits gestartet oder ausgeführt"}};
  const first=call("start",{body:{externalWritersConfirmed:true}});
  const second=call("start",{body:{externalWritersConfirmed:false}},other);
  assert.deepEqual(await second,refused);
  assert.deepEqual(await call("queue",{body:{runIds:[other]}}),refused);
  release();
  assert.equal((await first).code,202);
  // Accepted, but the maintenance may not be entered yet: still refused.
  assert.equal((await call("start",{},other)).code,409);
  await runtime.settle();
  assert.deepEqual(log,["stop","restore"]);
  assert.ok(confirmations.length>0&&confirmations.every(value=>value===true),JSON.stringify(confirmations));
  // After its end the next start is possible again.
  assert.equal((await call("start",{},other)).code,202);
  await runtime.settle();
  assert.deepEqual(log,["stop","restore","stop","restore"]);
});

test("Laufstatus und Log nennen den Code, unerwartete Fehler bleiben allgemein",async()=>{
  for(const [error,code] of [[Object.assign(Error("PRIVATE Ablehnung"),{status:409}),"UNKNOWN"],[SyntaxError("PRIVATE Modellantwort"),"UNKNOWN"],
    [new BenchmarkFailure("MODEL_CHANGED"),"MODEL_CHANGED"]]){
    const warnings=[],entries=[],warn=console.warn;console.warn=(...args)=>warnings.push(args.join(" "));
    try{
      const {call,runtime}=setup({repository:{load:async()=>{throw error;}},logFailure:entry=>{entries.push(entry);throw Error("Log voll");}});
      assert.equal((await call("start")).code,202);
      await runtime.settle();
      const {last}=(await call("status")).data;
      assert.deepEqual([last.phase,last.errorCode,last.error,last.errorHint],["failed",code,FAILURES[code].text,FAILURES[code].hint]);
      assert.doesNotMatch(JSON.stringify(last),/PRIVATE/);
      assert.equal(warnings.length,1);
      assert.equal(entries[0].code,code);
      assert.doesNotMatch(warnings[0],/Modellantwort/);
    }finally{console.warn=warn;}
  }
});

const ids=[1,2,3].map(n=>"abcdefff-0000-4000-8000-00000000000"+n);
test("Warteschlange: alle Läufe nacheinander, Dienste erst am Ende, je Lauf eigene Bestätigung und Prüfung",async()=>{
  const log=[],confirmations=[];
  const services={stop:async()=>{log.push("stop");return {chatbot:log.length===1,fetcher:false};},restore:async snapshot=>{log.push(["restore",snapshot]);}};
  const {call,runtime,state}=setup({services,externalWritersStopped:async input=>{confirmations.push(input?.confirmed);return true;},
    repository:{load:async runId=>{log.push(runId.at(-1));throw new BenchmarkFailure("MODEL_CHANGED");}}});
  for(const body of [undefined,{},{runIds:[]},{runIds:["x"]},{runIds:[ids[0],ids[0]]},{runIds:ids,extra:1},{runIds:ids,continueOnFailure:"ja"}])
    assert.equal((await call("queue",{body})).code,400);
  const started=await call("queue",{body:{runIds:ids,externalWritersConfirmed:true}});
  assert.deepEqual(started,{code:202,data:{runId:ids[0],phase:"accepted",queued:2}});
  const during=(await call("status")).data;
  assert.equal(during.queue?.total,3);
  for(const action of ["prepare","start","queue","models"])assert.equal((await call(action,{body:action==="queue"?{runIds:ids}:{}})).code,409,action);
  await runtime.settle();
  assert.deepEqual([...new Set(log.filter(x=>/^[123]$/.test(x)))],["1","2","3"]);
  assert.deepEqual(log.at(-1),["restore",{chatbot:true,fetcher:false}]);
  assert.equal(log.filter(Array.isArray).length,1);
  assert.ok(confirmations.every(value=>value===true));
  const after=(await call("status")).data;
  assert.deepEqual([after.queue,after.lastQueue],[null,{total:3,completed:0,failed:3,open:0,reason:null}]);
  assert.deepEqual([state.locks,state.releases],[3,3],"je Lauf eine eigene Wartungssperre");
});
test("Warteschlange endet bei Fehler auf Wunsch, bei gesperrtem Master-Key, abgelaufener Sitzung und aktivem Stab immer",async()=>{
  const run=async(change,body={})=>{
    const context=setup({repository:{load:async()=>{change?.(context.state);throw new BenchmarkFailure("MODEL_CHANGED");}}});
    assert.equal((await context.call("queue",{body:{runIds:ids,...body}})).code,202);
    await context.runtime.settle();
    context.state.admin=true;
    return (await context.call("status")).data.lastQueue;
  };
  assert.deepEqual(await run(null,{continueOnFailure:false}),{total:3,completed:0,failed:1,open:2,reason:FAILURES.MODEL_CHANGED.text});
  assert.deepEqual(await run(state=>{state.unlocked=false;}),{total:3,completed:0,failed:1,open:2,reason:"Master-Lock aktiv"});
  assert.match((await run(state=>{state.admin=false;})).reason,/Sitzung abgelaufen/);
  assert.match((await run(state=>{state.workspace={...state.workspace,active:true};})).reason,/kein Stab aktiv/);
});
test("Warteschlange versucht einen kurz blockierten Start erneut und lässt den Rest sonst geplant",async()=>{
  let waits=0,calls=0;
  const passing=setup({wait:async()=>{waits++;},repository:{load:async()=>{calls++;throw new BenchmarkFailure(calls===1?"OPEN_REQUESTS":"MODEL_CHANGED");}}});
  await passing.call("queue",{body:{runIds:ids.slice(0,2)}});await passing.runtime.settle();
  assert.equal(waits,1);
  assert.deepEqual((await passing.call("status")).data.lastQueue,{total:2,completed:0,failed:2,open:0,reason:null});
  waits=0;
  const blocked=setup({wait:async()=>{waits++;},repository:{load:async()=>{throw new BenchmarkFailure("OPEN_REQUESTS");}}});
  await blocked.call("queue",{body:{runIds:ids}});await blocked.runtime.settle();
  assert.equal(waits,2);
  assert.deepEqual((await blocked.call("status")).data.lastQueue,{total:3,completed:0,failed:0,open:3,reason:FAILURES.OPEN_REQUESTS.text});
});
test("Abbrechen beendet Lauf und Warteschlange, die übrigen Läufe bleiben geplant",async()=>{
  let release,entered;const reached=new Promise(resolve=>{entered=resolve;}),hold=new Promise(resolve=>{release=resolve;}),loaded=[];
  const {call,runtime}=setup({repository:{load:async runId=>{loaded.push(runId);entered();await hold;throw Error("Ende");}}});
  await call("queue",{body:{runIds:ids}});await reached;
  assert.equal((await call("abort",{},ids[0])).code,200);
  release();await runtime.settle();
  assert.deepEqual([...new Set(loaded)],[ids[0]]);
  assert.deepEqual((await call("status")).data.lastQueue,{total:3,completed:0,failed:0,open:3,reason:"Auf Anforderung abgebrochen"});
});

test("Warteschlange lässt sich auch zwischen zwei Startversuchen beenden",async()=>{
  for(const [action,reason] of [["pause","Auf Anforderung pausiert"],["abort","Auf Anforderung abgebrochen"]]){
    let waiting,loads=0;const reached=new Promise(resolve=>{waiting=resolve;});
    const {call,runtime}=setup({wait:()=>{waiting();return new Promise(()=>{});},repository:{load:async()=>{loads++;throw new BenchmarkFailure("OPEN_REQUESTS");}}});
    await call("queue",{body:{runIds:ids}});await reached;
    const before=loads,{active,queue}=(await call("status")).data;
    assert.deepEqual([active,queue.current],[null,ids[0]]);
    assert.equal((await call(action,{},ids[1])).code,409,"nur mit der Kennung des letzten Laufs");
    assert.equal((await call(action,{},queue.current)).code,200);
    await runtime.settle();
    assert.equal(loads,before,"kein weiterer Start");
    assert.deepEqual((await call("status")).data.lastQueue,{total:3,completed:0,failed:0,open:3,reason});
  }
});
