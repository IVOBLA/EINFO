// Service boundary for the isolated long exercise. The SQL execution grant
// remains mandatory. It can be changed here only by an Administrator (enable
// additionally with unlocked master key) through the logging Config function;
// recovery markers are never cleared here.
import {FAILURES,failureCode,isFailureCode} from "./failureCatalog.mjs";
import {inspectModels} from "./modelInventory.mjs";
import {changeProfile} from "./profileDecision.mjs";
import {AsyncLocalStorage} from "node:async_hooks";
import os from "node:os";
import {createOperationalMaintenance} from "../../server/services/operationalMaintenance.mjs";
import {createOperationalSimulationProbe} from "../../server/services/operationalSimulationProbe.mjs";
import {createExerciseManager} from "./exerciseManager.mjs";
import {FICTIONAL_BASE} from "./fictionalBase.mjs";

const deny=(status,message,code)=>Object.assign(Error(message),{status,...(code?{code:"EINFO_MAINTENANCE_"+code}:{})});
const stopped=p=>p?.running===false&&p.starting===false&&p.stopping===false;
const idPattern="[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}";
const control=new RegExp("^/api/admin/ki-benchmark/runs/("+idPattern+")/(pause|abort)$");
const validId=new RegExp("^"+idPattern+"$");
const MAX_QUEUE=50;
// A refusal of these kinds may be over in a moment (a finishing background
// job), so the same run is tried again, 10 s apart. The start itself waits for
// work in progress (an unreachable mail server alone takes 90 s). A backup or
// scan is waited for and never interrupted. Requests that outlast the first
// wait are stuck: ESAS then restarts itself once per run, see restartFor.
const DRAIN_MS=120000,RETRY_MS=10000,START_ATTEMPTS={OPEN_REQUESTS:3,EXTERNAL_ACCESS:12,OTHER_OPERATION:180};
// These block every following run as well; the rest of the queue stays planned.
const blocking=new Set([...Object.keys(START_ATTEMPTS),"STAFF_ACTIVE","MASTER_LOCKED","EXECUTION_DISABLED","NOT_AUTHORIZED","MAINTENANCE_LOCK","STORAGE_FAILED"]);
const execution="/api/admin/ki-benchmark/execution";
// System user and host of the ESAS server process, logged with a grant change
// made in the admin panel (same format as install.sh).
function defaultIdentity(){
  let user="esas";
  try{user=os.userInfo().username||user;}catch{/* containers without passwd entry */}
  const clean=(value,pattern,fallback)=>pattern.test(value)?value:fallback;
  return {systemUser:clean(user,/^[A-Za-z0-9_][A-Za-z0-9_.@-]{0,63}$/,"esas"),
    host:clean(os.hostname().replace(/\.$/,""),/^[A-Za-z0-9][A-Za-z0-9.-]{0,252}$/,"localhost")};
}
export function createExerciseRuntime({repository,gate,markers,readSession,hasAdmin,isUnlocked,readWorkspace,
  processes,scanStats,backupIdle,externalWritersStopped,rollbackTransaction,dataDir,getOnlineRoles,
  loadConfiguration,localBaseUrl,loadTemplates,readBehavior,loadSummaryOverrides,services,systemIdentity=defaultIdentity,readUser,restart=null,
  logFailure=()=>{},wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))}){
  if(typeof markers?.checkPeers!=="function"||![readSession,readUser,hasAdmin,isUnlocked,readWorkspace,processes,
    scanStats,backupIdle,externalWritersStopped,loadTemplates,readBehavior].every(fn=>typeof fn==="function"))
    throw TypeError("Übungsdienst nicht vollständig konfiguriert");
  if(services!==undefined&&(typeof services?.stop!=="function"||typeof services.restore!=="function"))
    throw TypeError("Dienststeuerung nicht vollständig konfiguriert");
  // Confirmation from the start dialog that no program outside ESAS writes to
  // the databases. Valid only for the run started with it (replaces the former
  // server setting EINFO_EXTERNAL_WRITERS=0; foreign sessions are still checked).
  let writersConfirmedFor=null,restoring=Promise.resolve();
  // Runs started one after the other; a single start is a queue of one. In
  // memory only: after an ordinary restart of ESAS the remaining runs are
  // still planned and can be started again. Reserved before the first wait, so
  // a second start can neither stop services nor replace the confirmation.
  let queue=null,lastQueue=null;
  const refuseSecondStart=()=>{
    if(queue)throw deny(409,queue.single?"Ein anderer Lauf wird bereits gestartet oder ausgeführt":"Warteschlange läuft. Zuerst pausieren oder das Ende abwarten.");
  };
  // Named as current from the start attempt on; until it is accepted the run
  // still heads the remaining ones.
  const notStarted=own=>own.current!==null&&own.rest[0]===own.current;
  const queueView=()=>{
    const own=queue;
    if(!own||own.single&&!own.waiting)return null;
    const open=notStarted(own);
    return {total:own.total,position:own.total-own.rest.length+(open?1:0),current:own.current,remaining:own.rest.slice(open?1:0),
      continueOnFailure:own.continueOnFailure,single:own.single,waiting:own.waiting,restarted:own.resumed};
  };
  // The master key was unlocked when the runs were started. It is lost with a
  // restart, which only the runtime itself can request for exactly these runs.
  const unlocked=()=>isUnlocked()===true||queue?.resumed===true;
  const sessions=new AsyncLocalStorage();
  // A request needs a valid session. Accepted runs continue without one (the
  // inactivity logout would otherwise end every long queue), but only as long
  // as the starting user is an enabled administrator and the grant persists.
  async function authorize(actor){
    const session=sessions.getStore();
    if(!session||session.actor!==actor)return false;
    const user=session.queue?await readUser(actor):session.token?(await readSession(session.token))?.user:null;
    return !!user&&String(user.id)===actor&&hasAdmin(user)===true;
  }
  async function workspace(){
    const state=await readWorkspace();
    // The benchmark never uses the actual workspace (fixed fictional base,
    // 3.3). It only requires that no Stab runs: a prepared normal workspace
    // ("planned") or the workspace of an ended Stab ("ended") both qualify.
    if(!state?.scenario_id||state.active!==false||!["planned","ended"].includes(state.status)||state.demo_started_at!=null)
      throw deny(409,"Für die Übung darf kein Stab aktiv und kein Demomodus eingeschaltet sein","STAFF_ACTIVE");
    return {id:state.scenario_id,generation:state.generation??null};
  }
  let ownsGate=false;
  const admission=createOperationalMaintenance({
    repository:markers,authorize:({actor})=>authorize(actor),
    gate:{
      async enter(){
        if(gate.active)throw deny(409,"Andere Wartung aktiv","CONFLICT");
        ownsGate=true;
        try{await gate.enter(DRAIN_MS);}catch(error){
          ownsGate=false;
          // Drain refused: another write process is still active.
          if(error?.status===409&&error.code===undefined)error.code="EINFO_MAINTENANCE_OPEN_REQUESTS";
          throw error;
        }
      },
      leave(){ownsGate=false;gate.leave();}
    },
    async readState(){
      await workspace();
      const p=processes(),scan=scanStats();
      return {staffActive:false,masterUnlocked:unlocked(),
        simulationActive:!stopped(p?.chatbot)||!stopped(p?.worker),
        scanActive:scan?.waiting!==0||scan?.running!==0,
        otherOperationActive:backupIdle()!==true||!stopped(p?.children),
        externalWritersActive:!stopped(p?.fetcher)||p.fetcher.onceRunning!==false||
          (await externalWritersStopped({confirmed:writersConfirmedFor!==null}))!==true};
    },
    verifyRecovery:async()=>false
  });
  // Online roles of the actual system never enter the probe; the fixed
  // fictional base defines them. The actual workspace must still be inactive.
  const probe=createOperationalSimulationProbe({rollbackTransaction,dataDir,base:FICTIONAL_BASE});
  const resolveScope=async()=>{await workspace();return {...FICTIONAL_BASE.scope};};
  // One entry per failed run: journal and technical server log. A failing log
  // must never change the outcome of the run.
  function report(entry){
    try{
      console.warn("[ki-benchmark] Lauf nicht abgeschlossen: "+JSON.stringify(entry));
      logFailure(entry);
    }catch{/* diagnostics only */}
  }
  const manager=createExerciseManager({repository,maintenance:admission,authorize,loadConfiguration,localBaseUrl,
    resolveScope,probe,loadTemplates,readBehavior,loadSummaryOverrides,report});
  // During drain, the start request itself can still be counted. Only
  // status/pause/abort may use the live, non-touching session reader.
  function maintenanceControl(method,path){
    return ownsGate&&gate.active&&((method==="GET"&&path===execution)||(method==="POST"&&control.test(path)));
  }
  async function invoke({action,runId,request,token,actor,signal}){
    if(!token||!actor)throw deny(401,"Nicht angemeldet");
    const credentials={token,actor};
    try{return await sessions.run(credentials,async()=>{
      if(!await authorize(actor))throw deny(403,"Administratorrechte erforderlich");
      if(action==="profile"){
        const assertAllowed=()=>{
          if(isUnlocked()!==true)throw deny(423,"Master-Lock aktiv");
          const p=processes();
          if(gate.active||!stopped(p?.chatbot)||!stopped(p?.worker)||!stopped(p?.children)||backupIdle()!==true)
            throw deny(409,"Wartung, Hintergrundprozess oder Sicherung aktiv");
        };
        assertAllowed();
        await workspace();
        if(!await repository.isInstalled())throw deny(409,"Modul nicht installiert");
        const settings=await repository.settings();
        if(!settings||settings.disabled||request?.rollback!==true&&settings.enabled!==true)throw deny(409,"Profilwechsel nicht verfügbar");
        return changeProfile({repository,actor,request,localBaseUrl,loadConfiguration,assertAllowed,authorize});
      }
      if(action==="grant")return changeGrant(actor,token,request);
      if(!ownsGate){
        if(gate.active)throw deny(409,"Andere Wartung aktiv");
        if(!await repository.isInstalled()||(action!=="status"&&(await repository.settings())?.enabled!==true))
          throw deny(409,"Ausführung nicht freigegeben");
      }
      if(action==="status"){
        const {active,last}=await manager.status(actor);
        return {active,last,maintenance:admission.status(),queue:queueView(),lastQueue};
      }
      if(action!=="pause"&&action!=="abort")refuseSecondStart();
      if(action==="models"){
        if(gate.active)throw deny(409,"Wartung aktiv");
        if(isUnlocked()!==true)throw deny(423,"Master-Lock aktiv");
        await workspace();
        const result=await inspectModels({request,loadConfiguration,loadSummaryOverrides,localBaseUrl});
        if(!await authorize(actor)||isUnlocked()!==true)throw deny(403,"Freigabe nicht mehr gültig");
        return result;
      }
      if(action==="queue")checkQueue(request);
      else if(action!=="prepare"&&(typeof runId!=="string"||!validId.test(runId)))throw deny(400,"Ungültige Lauf-ID");
      if(action==="pause"||action==="abort"){
        const own=queue,stop=action==="pause"?"Auf Anforderung pausiert":"Auf Anforderung abgebrochen";
        // Between two runs no run is active, but the queue can still be ended.
        if(own&&own.current===runId&&!(await manager.status(actor)).active){
          own.stop=stop;own.wake?.();
          return {runId,phase:"queue-ending"};
        }
        const result=await manager[action]({actor,runId});
        if(own)own.stop=stop;
        return result;
      }
      if(!["prepare","start","queue"].includes(action))throw deny(400,"Unbekannte Übungsaktion");
      if(gate.active)throw deny(409,"Wartung aktiv");
      if(isUnlocked()!==true)throw deny(423,"Master-Lock aktiv");
      if(action==="prepare"){
        await workspace();
        return manager.prepare({actor,request,signal});
      }
      if(action==="queue"){
        await workspace();
        return startQueue({actor,request});
      }
      const keys=request&&typeof request==="object"&&!Array.isArray(request)?Object.keys(request):[];
      if(request!=null&&(typeof request!=="object"||Array.isArray(request)||keys.some(key=>key!=="externalWritersConfirmed")||
        (keys.length&&typeof request.externalWritersConfirmed!=="boolean")))throw deny(400,"Ungültige Startangaben");
      await workspace();
      return startQueue({actor,single:true,request:{runIds:[runId],externalWritersConfirmed:request?.externalWritersConfirmed===true}});
    });}finally{credentials.token=null;}
  }
  function checkQueue(request){
    const {runIds,continueOnFailure=true,externalWritersConfirmed=false}=request??{};
    if(!request||typeof request!=="object"||Object.keys(request).some(key=>!["runIds","continueOnFailure","externalWritersConfirmed"].includes(key))||
      !Array.isArray(runIds)||!runIds.length||runIds.length>MAX_QUEUE||runIds.some(id=>typeof id!=="string"||!validId.test(id))||
      new Set(runIds).size!==runIds.length||typeof continueOnFailure!=="boolean"||typeof externalWritersConfirmed!=="boolean")
      throw deny(400,"Ungültige Warteschlange");
  }
  // Every run keeps its own exclusive maintenance with all checks. Fetcher,
  // chatbot and worker are stopped here, stay stopped between the runs and
  // return at the end (also after pause, abort or failure).
  function reserve({actor,request,single=false,resume=null}){
    refuseSecondStart();
    lastQueue=null;
    return queue={actor,single,rest:[...request.runIds],total:resume?.total??request.runIds.length,completed:resume?.completed??0,failed:resume?.failed??0,
      current:null,waiting:null,stop:null,continueOnFailure:request.continueOnFailure??true,confirmed:request.externalWritersConfirmed===true,
      snapshot:resume?.snapshot??null,resumed:resume!==null,restartedRun:resume?.restartedRun??null,restarting:false};
  }
  async function startQueue(input){
    const own=reserve(input);
    let refusal=null;
    try{
      await restoring; // a restart of the services after the previous run must finish first
      await launchNext(own);
    }catch(error){
      // Only momentary obstacles are waited for; anything else is answered now.
      if(!Object.hasOwn(START_ATTEMPTS,failureCode(error))){
        queue=null;
        if(own.snapshot)await (restoring=restore(own.snapshot));
        throw error;
      }
      refusal=error;
    }
    const runId=own.current;
    follow(own,()=>drain(own,refusal));
    return {runId,phase:"accepted",...(own.single?{}:{queued:own.rest.length-(notStarted(own)?1:0)})};
  }
  function follow(own,work){
    restoring=work().finally(async()=>{
      writersConfirmedFor=null;
      if(own.restarting)return; // this process ends, the next one continues
      if(queue===own)queue=null;
      if(own.snapshot)await restore(own.snapshot);
    });
  }
  // Runs left by a restart that this runtime requested itself.
  async function resume(){
    const note=await restart?.take();
    if(!note||queue||gate.active)return false;
    const own=reserve({actor:note.actor,single:note.single,resume:note,
      request:{runIds:note.runIds,continueOnFailure:note.continueOnFailure,externalWritersConfirmed:note.confirmed}});
    own.current=own.rest[0];
    own.waiting={code:"OPEN_REQUESTS",text:"ESAS wurde neu gestartet"};
    console.log("[ki-benchmark] Neustart abgeschlossen, "+own.rest.length+" Lauf/Läufe werden fortgesetzt.");
    follow(own,async()=>{
      await pauseFor(own,RETRY_MS); // jobs of the server start come first
      let refusal=null;
      try{await launchNext(own);}catch(error){refusal=error;}
      await drain(own,refusal);
    });
    return true;
  }
  const pauseFor=async(own,ms)=>{
    await Promise.race([wait(ms),new Promise(resolve=>{own.wake=resolve;})]);
    own.wake=null;
  };
  // Administrator role, grant, master key and the inactive Stab are checked
  // again before each run, as for a manual start.
  const launchNext=own=>sessions.run({actor:own.actor,queue:true},async()=>{
    own.current=own.rest[0];
    if(own.stop)throw deny(409,own.stop);
    if(!await authorize(own.actor))throw deny(403,"Keine Administratorrechte mehr");
    if(gate.active)throw Object.assign(deny(409,"Andere Wartung aktiv"),{failureCode:"OTHER_OPERATION"});
    if(!await repository.isInstalled()||(await repository.settings())?.enabled!==true)throw deny(409,"Ausführung nicht freigegeben");
    if(!unlocked())throw deny(423,"Master-Lock aktiv");
    await workspace();
    if(services){
      const stopped=await services.stop();
      own.snapshot={...own.snapshot};
      for(const [key,value] of Object.entries(stopped??{}))own.snapshot[key]=own.snapshot[key]||value;
    }
    if(own.stop)throw deny(409,own.stop);
    const runId=own.current;
    writersConfirmedFor=own.confirmed?runId:null;
    await manager.start({actor:own.actor,runId});
    own.rest.shift();
    own.waiting=null;
    // Ended while this start was being accepted: stop at the first boundary.
    if(own.stop)await manager.pause({actor:own.actor,runId}).catch(()=>{});
  });
  async function drain(own,refusal){
    let reason=null,attempt=1,refused=false;
    for(;;){
      const outcome=refusal?null:await manager.settle().catch(()=>null);
      writersConfirmedFor=null;
      const code=refusal?failureCode(refusal):outcome?.errorCode??null;
      const text=refusal?queueReason(refusal):isFailureCode(code)?FAILURES[code].text:"Unbekannter Fehler";
      refused=!!refusal||outcome?.phase==="failed"&&outcome.nextIndex==null&&blocking.has(code);
      refusal=null;
      if(outcome?.phase==="completed"){own.completed++;reason=own.stop;}
      else if(own.stop||["paused","aborted"].includes(outcome?.phase))reason=own.stop??"Lauf angehalten";
      else if(refused&&attempt<=START_ATTEMPTS[code]){
        if(!notStarted(own))own.rest.unshift(own.current);
        own.waiting={code,text};
        if(code==="OPEN_REQUESTS"&&await restartFor(own))return;
        if(attempt++<START_ATTEMPTS[code]&&!own.stop){
          await pauseFor(own,RETRY_MS);
          try{await launchNext(own);}catch(error){refusal=error;}
          continue;
        }
        reason=own.stop??text;
      }else{
        // Refused before its start for a general reason: the run stays open.
        if(!refused)own.failed++;
        if(refused||outcome?.phase!=="failed"||blocking.has(code)||!own.continueOnFailure)reason=text;
      }
      if(reason||!own.rest.length)break;
      attempt=1;
      try{await launchNext(own);}catch(error){refusal=error;}
    }
    own.waiting=null;
    // The row of a single run already shows its own result.
    if(!own.single||refused||own.resumed)
      lastQueue={total:own.total,completed:own.completed,failed:own.failed,open:own.total-own.completed-own.failed,
        reason:own.completed+own.failed<own.total?reason:null,...(own.single?{single:true}:{}),...(own.resumed?{restarted:true}:{})};
    if(reason)console.warn("[ki-benchmark] Warteschlange beendet: "+JSON.stringify(lastQueue));
  }
  // Work still pending after the whole wait does not end by itself. ESAS then
  // restarts once for this run and continues. Never during a backup, a scan or
  // any other child process: those are finished work, not stuck requests.
  async function restartFor(own){
    const idle=()=>{
      const p=processes(),scan=scanStats();
      return !own.stop&&!gate.active&&backupIdle()===true&&scan?.waiting===0&&scan?.running===0&&stopped(p?.children)&&stopped(p?.chatbot)&&stopped(p?.worker)&&stopped(p?.fetcher);
    };
    // A scheduled backup often begins as soon as the refused start reopens
    // ESAS. Wait for its end instead of repeating the whole wait.
    const settled=async()=>{
      for(let n=1;n<START_ATTEMPTS.OTHER_OPERATION&&!own.stop&&!idle();n++)await pauseFor(own,RETRY_MS);
      return idle();
    };
    if(!restart||own.restartedRun===own.current)return false;
    try{
      if(await restart.available()!==true)return false;
      await workspace();
      if(!await settled())return false;
      own.waiting={...own.waiting,restarting:true};
      await pauseFor(own,5000); // the admin panel shows the reason first
      if(!await settled()){own.waiting={code:own.waiting.code,text:own.waiting.text};return false;}
      await workspace(); // a Stab started meanwhile has priority
      console.warn("[ki-benchmark] Offene Vorgänge enden nicht. ESAS startet neu und setzt "+own.rest.length+" Lauf/Läufe fort.");
      own.restarting=true;
      await restart.request({actor:own.actor,runIds:[...own.rest],total:own.total,completed:own.completed,failed:own.failed,
        continueOnFailure:own.continueOnFailure,confirmed:own.confirmed,single:own.single,restartedRun:own.current,snapshot:own.snapshot});
      return true;
    }catch(error){
      own.restarting=false;own.waiting={code:"OPEN_REQUESTS",text:FAILURES.OPEN_REQUESTS.text};
      console.warn("[ki-benchmark] Automatischer Neustart nicht möglich:",error?.code||error?.name);
      return false;
    }
  }
  // Only the fixed refusals of ESAS reach the admin panel, never a raw error.
  const queueReason=error=>[400,401,403,409,413,423].includes(error?.status)?error.message:"Übungsdienst nicht verfügbar";
  async function restore(snapshot){
    try{await services.restore(snapshot);}
    catch(error){console.warn("[ki-benchmark] Dienste nach dem Lauf nicht wieder gestartet:",error?.message||error?.name);}
  }
  async function changeGrant(actor,token,request){
    const enabled=request?.enabled;
    if(typeof enabled!=="boolean"||Object.keys(request).length!==1)throw deny(400,"Freigabe muss eindeutig angegeben werden");
    if(gate.active)throw deny(409,"Wartung aktiv");
    // Withdrawing the grant only reduces risk and stays possible with a locked
    // master key. Enabling requires the same preconditions as install.sh
    // enable apart from stopped services, which a run stops itself.
    if(enabled){
      if(isUnlocked()!==true)throw deny(423,"Master-Lock aktiv");
      await workspace();
      if(typeof markers.read==="function"&&await markers.read()!==null)
        throw deny(409,"Exklusive Wartung noch aktiv; zuerst Wiederherstellung abschließen");
    }
    if(!await repository.isInstalled())throw deny(409,"Modul nicht installiert");
    if(enabled&&(await repository.settings())?.disabled===true)throw deny(409,"Benchmark-Modul deaktiviert");
    if(typeof repository.setExecutionGrant!=="function")throw deny(409,"Modul zuerst mit deploy.sh --mit-benchmark aktualisieren");
    const user=(await readSession(token))?.user;
    if(!user||String(user.id)!==actor||hasAdmin(user)!==true)throw deny(403,"Administratorrechte erforderlich");
    const label=String(user.username??user.displayName??user.id).replace(/[\u0000-\u001f\u007f]/g,"").trim().slice(0,200)||actor;
    const result=await repository.setExecutionGrant({enabled,esasUser:label,...systemIdentity()});
    return {...result,execution:typeof repository.executionStatus==="function"?await repository.executionStatus():null};
  }
  async function handle(req,res,action,runId){
    res.set("Cache-Control","no-store");
    try{
      const data=await invoke({action,runId,actor:req.user?.id==null?null:String(req.user.id),token:req.sessionId,request:req.body});
      return res.status(["start","queue"].includes(action)?202:200).json(data);
    }catch(error){
      const status=[400,401,403,409,413,423].includes(error?.status)?error.status:503;
      return res.status(status).json({error:status===503?"Übungsdienst nicht verfügbar":error.message});
    }
  }
  function dispatchControl(req,res){
    if(!maintenanceControl(req.method,req.path))return res.status(409).json({error:"Keine aktive Übungswartung"});
    if(req.method==="GET")return handle(req,res,"status");
    const [,id,action]=control.exec(req.path);
    return handle(req,res,action,id);
  }
  return Object.freeze({exclusive:()=>ownsGate&&gate.active===true,maintenanceControl,dispatchControl,handle,resume,async settle(){const result=await manager.settle();await restoring;return result;}});
}
