// Service boundary for the isolated long exercise. The SQL execution grant
// remains mandatory. It can be changed here only by an Administrator (enable
// additionally with unlocked master key) through the logging Config function;
// recovery markers are never cleared here.
import {inspectModels} from "./modelInventory.mjs";
import {changeProfile} from "./profileDecision.mjs";
import {AsyncLocalStorage} from "node:async_hooks";
import os from "node:os";
import {createOperationalMaintenance} from "../../server/services/operationalMaintenance.mjs";
import {createOperationalSimulationProbe} from "../../server/services/operationalSimulationProbe.mjs";
import {createExerciseManager} from "./exerciseManager.mjs";
import {KNOWLEDGE_OUTDATED} from "./knowledgeProvider.mjs";
import {FICTIONAL_BASE} from "./fictionalBase.mjs";

// Fixed texts without model output or addresses that explain a failed run.
const EXPLAINED=new Set([KNOWLEDGE_OUTDATED,"Fremdes oder abweichendes Modell auf dem Benchmark-Server geladen",
  "Ollama-Speicherstatus nicht verfügbar","Ollama-Modellinventar nicht verfügbar","Modell wurde nicht vollständig entladen",
  "Geladene Modelle konnten nicht entladen werden","Konfigurierter Ollama-Server wurde seit der Planung geändert",
  "Ollama-Version stimmt nicht mit dem Testplan überein","Ollama-Version während Test geändert",
  "Modell-Digest stimmt nicht mit dem Testplan überein","Benchmarklauf nicht startbar","Benchmarklauf fehlt oder ist inkonsistent"]);
// Reason of a failed run for panel and server log.
const explained=job=>job.errorPublic||EXPLAINED.has(job.error);
const publicReason=job=>!job?.error?null:job.phase==="recovery"?"Wiederherstellung erforderlich":
  job.phase==="aborted"?"Auf Anforderung abgebrochen":explained(job)?job.error:"Lauf nicht abgeschlossen. Fehlerart im Serverprotokoll.";
const deny=(status,message)=>Object.assign(Error(message),{status});
const stopped=p=>p?.running===false&&p.starting===false&&p.stopping===false;
const idPattern="[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}";
const control=new RegExp("^/api/admin/ki-benchmark/runs/("+idPattern+")/(pause|abort)$");
const validId=new RegExp("^"+idPattern+"$");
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
  loadConfiguration,localBaseUrl,loadTemplates,readBehavior,loadSummaryOverrides,services,systemIdentity=defaultIdentity}){
  if(typeof markers?.checkPeers!=="function"||![readSession,hasAdmin,isUnlocked,readWorkspace,processes,
    scanStats,backupIdle,externalWritersStopped,loadTemplates,readBehavior].every(fn=>typeof fn==="function"))
    throw TypeError("Übungsdienst nicht vollständig konfiguriert");
  if(services!==undefined&&(typeof services?.stop!=="function"||typeof services.restore!=="function"))
    throw TypeError("Dienststeuerung nicht vollständig konfiguriert");
  // Confirmation from the start dialog that no program outside ESAS writes to
  // the databases. Valid only for the run started with it (replaces the former
  // server setting EINFO_EXTERNAL_WRITERS=0; foreign sessions are still checked).
  let writersConfirmedFor=null,restoring=Promise.resolve();
  const sessions=new AsyncLocalStorage();
  async function authorize(actor){
    const session=sessions.getStore();
    if(!session?.token||session.actor!==actor)return false;
    const user=(await readSession(session.token))?.user;
    return !!user&&String(user.id)===actor&&hasAdmin(user)===true;
  }
  async function workspace(){
    const state=await readWorkspace();
    // The benchmark never uses the actual workspace (fixed fictional base,
    // 3.3). It only requires that no Stab runs: a prepared normal workspace
    // ("planned") or the workspace of an ended Stab ("ended") both qualify.
    if(!state?.scenario_id||state.active!==false||!["planned","ended"].includes(state.status)||state.demo_started_at!=null)
      throw deny(409,"Für die Übung darf kein Stab aktiv und kein Demomodus eingeschaltet sein");
    return {id:state.scenario_id,generation:state.generation??null};
  }
  let ownsGate=false;
  const admission=createOperationalMaintenance({
    repository:markers,authorize:({actor})=>authorize(actor),
    gate:{
      async enter(){
        if(gate.active)throw deny(409,"Andere Wartung aktiv");
        ownsGate=true;
        try{await gate.enter();}catch(error){ownsGate=false;throw error;}
      },
      leave(){ownsGate=false;gate.leave();}
    },
    async readState(){
      await workspace();
      const p=processes(),scan=scanStats();
      return {staffActive:false,masterUnlocked:isUnlocked()===true,
        simulationActive:!stopped(p?.chatbot)||!stopped(p?.worker),
        scanActive:scan?.waiting!==0||scan?.running!==0,
        otherOperationActive:backupIdle()!==true||!stopped(p?.children),
        externalWritersActive:!stopped(p?.fetcher)||p.fetcher.onceRunning!==false||
          (await externalWritersStopped({confirmed:writersConfirmedFor!==null}))!==true};
    },
    verifyRecovery:async()=>false
  });
  const maintenance={status:admission.status,async acquire(input){
    try{return await admission.acquire(input);}
    finally{const session=sessions.getStore();if(session)session.token=null;}
  }};
  // Online roles of the actual system never enter the probe; the fixed
  // fictional base defines them. The actual workspace must still be inactive.
  const probe=createOperationalSimulationProbe({rollbackTransaction,dataDir,base:FICTIONAL_BASE});
  const resolveScope=async()=>{await workspace();return {...FICTIONAL_BASE.scope};};
  const manager=createExerciseManager({repository,maintenance,authorize,loadConfiguration,localBaseUrl,
    resolveScope,probe,loadTemplates,readBehavior,loadSummaryOverrides});
  // During drain, the start request itself can still be counted. Only
  // status/pause/abort may use the live, non-touching session reader.
  function maintenanceControl(method,path){
    return ownsGate&&gate.active&&((method==="GET"&&path===execution)||(method==="POST"&&control.test(path)));
  }
  async function invoke({action,runId,request,token,actor,signal}){
    if(!token||!actor)throw deny(401,"Nicht angemeldet");
    const credentials={token,actor};
    let handedOff=false;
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
        const clean=job=>{if(!job)return null;const {errorPublic,errorKind,...rest}=job;return {...rest,error:publicReason(job)};};
        return {active:clean(active),last:clean(last),maintenance:admission.status()};
      }
      if(action==="models"){
        if(gate.active)throw deny(409,"Wartung aktiv");
        if(isUnlocked()!==true)throw deny(423,"Master-Lock aktiv");
        await workspace();
        const result=await inspectModels({request,loadConfiguration,loadSummaryOverrides,localBaseUrl});
        if(!await authorize(actor)||isUnlocked()!==true)throw deny(403,"Freigabe nicht mehr gültig");
        return result;
      }
      if(action!=="prepare"&&(typeof runId!=="string"||!validId.test(runId)))throw deny(400,"Ungültige Lauf-ID");
      if(action==="pause"||action==="abort")return manager[action]({actor,runId});
      if(action!=="prepare"&&action!=="start")throw deny(400,"Unbekannte Übungsaktion");
      if(gate.active)throw deny(409,"Wartung aktiv");
      if(isUnlocked()!==true)throw deny(423,"Master-Lock aktiv");
      if(action==="prepare"){
        await workspace();
        return manager.prepare({actor,request,signal});
      }
      const keys=request&&typeof request==="object"&&!Array.isArray(request)?Object.keys(request):[];
      if(request!=null&&(typeof request!=="object"||Array.isArray(request)||keys.some(key=>key!=="externalWritersConfirmed")||
        (keys.length&&typeof request.externalWritersConfirmed!=="boolean")))throw deny(400,"Ungültige Startangaben");
      await workspace();
      // Fetcher, chatbot and worker are stopped here and started again after
      // the run (also after pause, abort or failure), so no manual stop is needed.
      await restoring; // a restart after the previous run must finish first
      const snapshot=services?await services.stop():null;
      let result;
      try{
        writersConfirmedFor=request?.externalWritersConfirmed===true?runId:null;
        result=await manager.start({actor,runId});
      }catch(error){
        writersConfirmedFor=null;
        if(snapshot)await (restoring=restore(snapshot));
        throw error;
      }
      handedOff=true;
      restoring=manager.settle().catch(()=>null).then(async result=>{
        // Never the raw message of an unexpected error: it could hold model output.
        if(result?.error)console.warn("[ki-benchmark] Lauf "+runId+" "+result.phase+": "+publicReason(result)+(explained(result)?"":" ("+result.errorKind+")"));
        if(writersConfirmedFor===runId)writersConfirmedFor=null;
        if(snapshot)await restore(snapshot);
      });
      return result;
    });}finally{if(!handedOff)credentials.token=null;}
  }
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
      return res.status(action==="start"?202:200).json(data);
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
  return Object.freeze({maintenanceControl,dispatchControl,handle,async settle(){const result=await manager.settle();await restoring;return result;}});
}
