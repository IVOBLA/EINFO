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
    readSession:async token=>token==="valid"&&!state.expired?{user:{id:5,username:"einsatzleiter\n",admin:state.admin}}:null,
    readUser:async actor=>state.removed?null:{id:Number(actor),admin:state.admin},restart:extra.restart,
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
  // The runtime reads the grant twice before stopping; the manager re-reads it and refuses.
  const {call}=setup({services,repository:{settings:async()=>({enabled:++reads<=2})}});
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
test("Warteschlange endet bei Fehler auf Wunsch, bei gesperrtem Master-Key, entzogenen Rechten und aktivem Stab immer",async()=>{
  const run=async(change,body={})=>{
    const context=setup({repository:{load:async()=>{change?.(context.state);throw new BenchmarkFailure("MODEL_CHANGED");}}});
    assert.equal((await context.call("queue",{body:{runIds:ids,...body}})).code,202);
    await context.runtime.settle();
    context.state.admin=true;
    return (await context.call("status")).data.lastQueue;
  };
  assert.deepEqual(await run(null,{continueOnFailure:false}),{total:3,completed:0,failed:1,open:2,reason:FAILURES.MODEL_CHANGED.text});
  assert.deepEqual(await run(state=>{state.unlocked=false;}),{total:3,completed:0,failed:1,open:2,reason:"Master-Lock aktiv"});
  assert.match((await run(state=>{state.admin=false;})).reason,/Keine Administratorrechte/);
  assert.match((await run(state=>{state.removed=true;})).reason,/Keine Administratorrechte/);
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

const stuck=()=>{throw new BenchmarkFailure("OPEN_REQUESTS");};
test("Eine abgelaufene Anmeldung beendet eine gestartete Warteschlange nicht",async()=>{
  const {call,runtime,state}=setup({repository:{load:async()=>{state.expired=true;throw new BenchmarkFailure("MODEL_CHANGED");}}});
  assert.equal((await call("queue",{body:{runIds:ids}})).code,202);
  await runtime.settle();
  assert.equal((await call("status")).code,403,"die Anmeldung selbst bleibt abgelaufen");
  state.expired=false;
  assert.deepEqual((await call("status")).data.lastQueue,{total:3,completed:0,failed:3,open:0,reason:null});
});
test("Einzelstart wartet auf eine laufende Sicherung und startet danach selbst",async()=>{
  let waits=0;const seen=[];
  const context=setup({wait:async()=>{
      const {queue,active}=(await context.call("status")).data;seen.push([active,queue.single,queue.current,queue.waiting.code]);
      if(++waits===20)context.state.idle=true;
    },repository:{load:async()=>{throw new BenchmarkFailure(context.state.idle?"MODEL_CHANGED":"OTHER_OPERATION");}},
    restart:{available:assert.fail,request:assert.fail}});
  context.state.idle=false;
  assert.deepEqual(await context.call("start"),{code:202,data:{runId:id,phase:"accepted"}});
  await context.runtime.settle();
  assert.equal(waits,20);
  assert.deepEqual(seen[0],[null,true,id,"OTHER_OPERATION"]);
  const {last,lastQueue}=(await context.call("status")).data;
  assert.deepEqual([last.errorCode,lastQueue],["MODEL_CHANGED",null]);
});
test("Ein laufender Einmal-Import beim ersten Start wird abgewartet statt gemeldet",async()=>{
  let stops=0;
  const services={stop:async()=>{if(++stops<3)throw Object.assign(Error("Einmaliger Import läuft"),{status:409,failureCode:"OTHER_OPERATION"});return {};},restore:async()=>{}};
  const {call,runtime}=setup({services,repository:{load:async()=>{throw new BenchmarkFailure("MODEL_CHANGED");}}});
  assert.deepEqual(await call("queue",{body:{runIds:ids}}),{code:202,data:{runId:ids[0],phase:"accepted",queued:2}});
  await runtime.settle();
  assert.equal(stops,5);
  assert.deepEqual((await call("status")).data.lastQueue,{total:3,completed:0,failed:3,open:0,reason:null});
});
test("Hängende Vorgänge: ESAS startet einmal neu und setzt die Läufe ohne Sitzung und Master-Key fort",async()=>{
  let note=null,exits=0;const log=[];
  const restart={available:async()=>true,request:async value=>{exits++;note=structuredClone(value);},take:async()=>{const value=note;note=null;return value;}};
  const services={stop:async()=>({chatbot:true,fetcher:false,worker:false}),restore:async snapshot=>{log.push(snapshot);}};
  const before=setup({services,restart,repository:{load:async runId=>{if(runId===ids[1])stuck();throw new BenchmarkFailure("MODEL_CHANGED");}}});
  await before.call("queue",{body:{runIds:ids,externalWritersConfirmed:true}});await before.runtime.settle();
  assert.deepEqual([exits,log],[1,[]],"die Dienste startet erst der neue Prozess");
  assert.deepEqual(note,{actor:"5",runIds:ids.slice(1),total:3,completed:0,failed:1,continueOnFailure:true,confirmed:true,single:false,
    restartedRun:ids[1],snapshot:{chatbot:true,fetcher:false,worker:false}});
  // New process: nobody is logged in and the master key is locked.
  const loaded=[];
  const after=setup({services:{...services,stop:async()=>({chatbot:false})},restart,repository:{load:async runId=>{loaded.push(runId);throw new BenchmarkFailure("MODEL_CHANGED");}}});
  after.state.unlocked=false;after.state.expired=true;
  assert.equal(await after.runtime.resume(),true);
  await after.runtime.settle();
  assert.deepEqual(loaded,ids.slice(1));
  assert.deepEqual(log,[{chatbot:true,fetcher:false,worker:false}]);
  after.state.expired=false;
  assert.deepEqual((await after.call("status")).data.lastQueue,{total:3,completed:0,failed:3,open:0,reason:null,restarted:true});
  // The exception ends with these runs.
  assert.equal((await after.call("queue",{body:{runIds:ids}})).code,423);
  assert.equal(await after.runtime.resume(),false);
});
test("Beginnt vor dem Neustart eine Sicherung, wird ihr Ende abgewartet",async()=>{
  let waits=0,notes=0,loads=0;
  const context=setup({wait:async()=>{context.state.idle=++waits>5;},restart:{available:async()=>true,request:async()=>{notes++;assert.equal(context.state.idle,true);}},
    repository:{load:async()=>{loads++;stuck();}}});
  await context.call("start");await context.runtime.settle();
  assert.deepEqual([notes,loads],[1,1],"kein weiterer Startversuch vor dem Neustart");
});
test("Kein zweiter Neustart für denselben Lauf, der Rest bleibt geplant",async()=>{
  const note={actor:"5",runIds:ids,total:3,completed:0,failed:0,continueOnFailure:true,confirmed:true,single:false,restartedRun:ids[0],snapshot:{}};
  const {call,runtime}=setup({restart:{available:async()=>true,request:assert.fail,take:async()=>note},repository:{load:async()=>stuck()}});
  await runtime.resume();await runtime.settle();
  assert.deepEqual((await call("status")).data.lastQueue,{total:3,completed:0,failed:0,open:3,reason:FAILURES.OPEN_REQUESTS.text,restarted:true});
});
test("Kein Neustart bei Sicherung, Scan, Unterprozess, aktivem Stab, ohne systemd oder nach „Beenden“",async()=>{
  const cases={
    sicherung:state=>{state.idle=false;},scan:state=>{state.scan={waiting:0,running:1};},
    unterprozess:state=>{state.processes={...state.processes,children:{...off,running:true}};},
    stab:state=>{state.workspace={...state.workspace,active:true};}};
  for(const [name,change] of Object.entries(cases)){
    const context=setup({restart:{available:async()=>true,request:async()=>assert.fail(name)},repository:{load:async()=>{change(context.state);stuck();}}});
    await context.call("start");await context.runtime.settle();
  }
  const dev=setup({restart:{available:async()=>false,request:assert.fail},repository:{load:async()=>stuck()}});
  await dev.call("start");await dev.runtime.settle();
  assert.deepEqual((await dev.call("status")).data.lastQueue,{total:1,completed:0,failed:0,open:1,reason:FAILURES.OPEN_REQUESTS.text,single:true});
  const ended=setup({wait:async()=>{await ended.call("pause",{},id);},restart:{available:async()=>true,request:assert.fail},repository:{load:async()=>stuck()}});
  await ended.call("start");await ended.runtime.settle();
  assert.equal((await ended.call("status")).data.lastQueue.reason,"Auf Anforderung pausiert");
});
test("Ein hängender Vorgang wird zwei Minuten abgewartet",async t=>{
  t.mock.timers.enable({apis:["setTimeout"]});
  const {call,runtime,gate,state}=setup({repository:{load:async()=>({id,status:"queued",plan:[]})}});
  const finish=gate.begin("http");
  assert.equal((await call("start")).code,202);
  for(let i=0;i<20;i++)await new Promise(resolve=>setImmediate(resolve));
  t.mock.timers.tick(119000);await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual([gate.active,state.locks],[true,0]);
  finish();
  await runtime.settle();
  assert.equal(gate.active,false);
});
