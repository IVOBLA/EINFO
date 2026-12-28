import test from "node:test";
import assert from "node:assert/strict";
import {createRestoreGate} from "../utils/restoreGate.mjs";

test("Restore wartet auf laufende HTTP- und Hintergrundschreiber, neue Jobs pausieren",async()=>{
  const g=createRestoreGate();
  const finish=g.begin();
  let endJob,entered=false,ran=false;
  const job=g.run(()=>new Promise(resolve=>{endJob=resolve;}));
  const pending=g.enter(1000).then(()=>{entered=true;});
  assert.equal(g.active,true);
  assert.equal(g.begin(),null);
  await g.run(()=>{ran=true;});
  assert.equal(ran,false);
  finish();finish();
  assert.equal(entered,false);
  endJob();
  await job;await pending;
  assert.equal(entered,true);
  assert.equal(g.inflight,0);
  g.leave();
  await g.run(()=>{ran=true;});
  assert.equal(ran,true);
});
test("Timeout bricht Restore ab und öffnet die Sperre, Fehler gibt Job frei",async()=>{
  const g=createRestoreGate();
  const finish=g.begin();
  await assert.rejects(g.enter(10),{status:409});
  assert.equal(g.active,false);
  finish();
  await assert.rejects(g.run(async()=>{throw new Error("job");}),/job/);
  assert.equal(g.inflight,0);
  await g.enter(10);
  g.leave();
});

test("read-only persistent SSE status streams do not block restore; write or unknown streams remain guarded",async()=>{
  const {isRestoreReadOnlyStream}=await import("../utils/restoreGate.mjs");
  const g=createRestoreGate();
  const request=(method,path)=>isRestoreReadOnlyStream(method,path)?()=>{}:g.begin();
  const stream=request("GET","/api/situation/analysis/status/stream");
  const events=request("GET","/api/events");
  assert.equal(g.inflight,0);
  const write=request("POST","/api/situation/question/stream");
  assert.equal(g.inflight,1);
  assert.equal(isRestoreReadOnlyStream("POST","/api/events"),false);
  assert.equal(isRestoreReadOnlyStream("GET","/api/situation/analysis/status/stream/other"),false);
  await assert.rejects(g.enter(10),{status:409});
  write();
  await g.enter(10);
  assert.equal(g.active,true);
  assert.equal(request("GET","/api/situation/analysis"),null);
  g.leave();stream();events();
});
test("timeout identifies only fixed operation categories, reopens gate and preserves guard",async()=>{
  let reported;
  const g=createRestoreGate({onDrainTimeout:ops=>{reported=ops;}});
  const done=g.begin("http");
  const mailbox=g.begin("mailbox");
  const unknown=g.begin("secret/user/token");
  await assert.rejects(g.enter(10),e=>e.status===409 && e.message.includes("mailbox: 1") && !e.message.includes("secret"));
  assert.equal(g.active,false);
  assert.deepEqual(reported.map(x=>[x.label,x.count]),[["http",1],["mailbox",1],["background",1]]);
  assert.ok(reported.every(x=>x.durationMs>=0));
  done();mailbox();unknown();
  await g.enter(); g.leave();
  g.markInterrupted();
  await assert.rejects(g.enter(),{status:409});
});

test("regional provider fetches are cancelled, gate still waits for their actual cleanup", async()=>{
  const {regionalFetchSignal,checkRegionalRefresh}=await import("../utils/regionalRefreshCancellation.mjs");
  const g=createRestoreGate();
  let finishCleanup, signal;
  const job=g.run(async()=>{
    signal=regionalFetchSignal(30000);
    await new Promise(resolve=>signal.addEventListener("abort",resolve,{once:true}));
    assert.throws(checkRegionalRefresh,{name:"AbortError"});
    await new Promise(resolve=>{finishCleanup=resolve;});
  },"weather");
  let entered=false;
  const entering=g.enter(1000).then(()=>{entered=true;});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(signal.aborted,true);
  assert.equal(g.inflight,1);
  assert.equal(g.active,true);
  assert.equal(entered,false);
  assert.equal(g.begin(),null);
  finishCleanup();
  await Promise.all([job,entering]);
  assert.equal(g.inflight,0);
  g.leave();
  assert.equal(regionalFetchSignal(1000).aborted,false);
});

test("non-cooperative regional work and HTTP writes still prevent restore", async()=>{
  const {regionalFetchSignal}=await import("../utils/regionalRefreshCancellation.mjs");
  const g=createRestoreGate();
  let finish,signal;
  const job=g.run(async()=>{
    signal=regionalFetchSignal(30000);
    await new Promise(resolve=>{finish=resolve;});
  },"pegel");
  const http=g.begin("http");
  await assert.rejects(g.enter(20),e=>e.status===409 && e.message.includes("pegel: 1") && e.message.includes("http: 1"));
  assert.equal(signal.aborted,true);
  assert.equal(g.inflight,2);
  assert.equal(g.active,false);
  finish();http();await job;
  await g.enter();g.leave();
});

test("GeoSphere and gauge provider HTTP calls receive the maintenance signal",async(t)=>{
  const {warnLastModified}=await import("../services/weather/geosphereClient.js");
  const {httpText}=await import("../services/pegel/pegelClient.js");
  const signals=[];
  t.mock.method(globalThis,"fetch",(_url,opts)=>{
    signals.push(opts.signal);
    return new Promise((_,reject)=>{
      opts.signal.addEventListener("abort",()=>reject(opts.signal.reason),{once:true});
    });
  });
  const g=createRestoreGate();
  const weather=g.run(()=>warnLastModified({warnings:{baseUrl:"https://example.invalid",statusPath:"/status"},http:{timeoutMs:30000}}),"weather");
  const pegel=g.run(()=>httpText("https://example.invalid",{timeoutMs:30000}),"pegel");
  const failures=Promise.allSettled([weather,pegel]);
  assert.equal(signals.length,2);
  await g.enter(1000);
  assert.ok(signals.every(s=>s.aborted));
  assert.ok((await failures).every(r=>r.status==="rejected"));
  g.leave();
});

test("a disconnected API handler blocks restore only until it actually ends",async()=>{
  const {trackRestoreResponse}=await import("../utils/restoreGate.mjs");
  const {EventEmitter}=await import("node:events");
  const gate=createRestoreGate();
  const response=Object.assign(new EventEmitter(),{destroyed:false,writableFinished:false,end(){return this;}});
  trackRestoreResponse(response,gate.begin("http"));
  response.destroyed=true;
  response.emit("close");
  assert.equal(gate.disconnected,1);
  await assert.rejects(gate.enter(10),/Schreibvorgänge noch aktiv/);
  assert.equal(gate.inflight,1);
  assert.equal(response.end(),response);
  assert.equal(gate.disconnected,0);
  assert.equal(gate.inflight,0);
  await gate.enter();
  gate.leave();
});

test("abgebrochene Datei- und Datenströme zählen nicht dauerhaft als offene Anfrage",async t=>{
  const {default:express}=await import("express"),{default:compression}=await import("compression");
  const {trackRestoreResponse}=await import("../utils/restoreGate.mjs");
  const [fs,os,path,http]=await Promise.all(["node:fs","node:os","node:path","node:http"].map(name=>import(name)));
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"einfo-gate-")),file=path.join(dir,"video.bin");
  fs.writeFileSync(file,Buffer.alloc(20e6,1));
  const g=createRestoreGate(),app=express();
  let release,reached;const held=new Promise(resolve=>{release=resolve;}),started=new Promise(resolve=>{reached=resolve;});
  app.use(compression());
  app.use((_req,res,next)=>{trackRestoreResponse(res,g.begin());next();});
  app.get("/file",(_req,res)=>res.sendFile(file));
  app.get("/stream",(_req,res)=>{fs.createReadStream(file).pipe(res);});
  app.get("/late",async(_req,res)=>{reached();await held;res.sendFile(file);});
  app.get("/work",async(_req,res)=>{await held;res.json({ok:true});});
  const server=app.listen(0,"127.0.0.1");await new Promise(resolve=>server.once("listening",resolve));
  t.after(()=>{server.closeAllConnections?.();server.close();fs.rmSync(dir,{recursive:true,force:true});});
  const open=(url,onOpen)=>new Promise(resolve=>{
    const req=http.get({host:"127.0.0.1",port:server.address().port,path:url,agent:false},res=>{res.on("error",()=>{});res.once("data",()=>{req.destroy();resolve();});});
    req.on("error",()=>{});onOpen?.(req,resolve);
  });
  const settled=async n=>{for(let i=0;i<200&&g.inflight!==n;i++)await new Promise(resolve=>setTimeout(resolve,10));return g.inflight;};
  await open("/file");await open("/stream");
  assert.equal(await settled(0),0);
  // Disconnected while the handler still works: counted until its work is done.
  await open("/late",(req,resolve)=>{started.then(()=>{req.destroy();resolve();});});
  await open("/work",(req,resolve)=>{setTimeout(()=>{req.destroy();resolve();},50);});
  for(let i=0;i<200&&g.disconnected!==2;i++)await new Promise(resolve=>setTimeout(resolve,10));
  assert.deepEqual([g.inflight,g.disconnected],[2,2]);
  release();
  assert.equal(await settled(0),0);
  await g.enter(10);g.leave();
});
