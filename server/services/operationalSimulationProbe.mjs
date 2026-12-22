// Generic Core probe for a strictly validated simulation response. This uses
// the production SQL commands, but returns proof only after an acknowledged
// rollback. It never dispatches events, alarms, mail, print jobs or HTTP hooks.
import {createHash} from "node:crypto";
import {createOperationalDomain} from "./operationalDomain.mjs";
import {createOperationalChatbot} from "./operationalChatbot.mjs";

const mismatch=message=>Object.assign(Error(message),{code:"BENCHMARK_APPLICATION_UNCONFIRMED"});
const hashPattern=/^[a-f0-9]{64}$/;
const stepPattern=/^[-\w:.]{1,100}$/;
const stable=value=>Array.isArray(value)?value.map(stable):
  value&&typeof value==="object"?Object.fromEntries(Object.keys(value).sort().map(key=>[key,stable(value[key])])):value;
const digest=value=>createHash("sha256").update(JSON.stringify(stable(value))).digest("hex");
// Baseline includes persistent IDs and timestamps. Replayed protocol UUIDs
// and SQL-generated board timestamps are intentionally not stable across
// rolled-back transactions; compare the canonical business state instead.
function fingerprint(snapshot,{replayed=false}={}){
  const {roles,validationContext,revisions,...data}=snapshot;
  if(!replayed)return digest({data,revisions});
  const board={columns:Object.fromEntries(Object.entries(data.board.columns).map(([key,column])=>[key,{
    ...column,items:column.items.map(({createdAt,statusSince,...item})=>item)
  }]))};
  const protocol=data.protocol.map(({id,...entry})=>entry);
  return digest({...data,board,protocol});
}
// Steps of the ScenarioPack course (phase "experimental") carry their message
// frame. During replay the already confirmed answers are bound by the digest.
const contextFor=(snapshot,step,experimental)=>({scope:snapshot.scope,stepId:step.stepId,capturedAt:step.capturedAt,...snapshot.revisions,
  ...(step.phase==="experimental"?{activeRoles:snapshot.roles.active,...(experimental??{protocolMin:0,protocolLimit:500,
    openProtocolNumbers:snapshot.protocol.map(row=>row.nr)})}:{})});
function checkStep(step){
  if(typeof step?.stepId!=="string"||!stepPattern.test(step.stepId)||typeof step.capturedAt!=="string"||
     !Number.isFinite(Date.parse(step.capturedAt))||step.phase!==undefined&&step.phase!=="experimental")throw mismatch("Ungültige bestätigte Simulationsschrittkennung");
}
function checkHistory(history,baselineDigest){
  if(!Array.isArray(history)||history.length>10000||Buffer.byteLength(JSON.stringify(history))>1024*1024||
     (baselineDigest!==undefined&&!hashPattern.test(baselineDigest))||(history.length>0&&baselineDigest===undefined))
    throw mismatch("Ungültiger Simulationswiederaufnahmezustand");
  const ids=new Set();
  for(const entry of history){
    checkStep(entry);
    if(ids.has(entry.stepId)||typeof entry.raw!=="string"||!hashPattern.test(entry.stateDigest)||
       !Array.isArray(entry.activeRoles)||entry.activeRoles.some(role=>typeof role!=="string"))
      throw mismatch("Ungültiger bestätigter Simulationsverlauf");
    ids.add(entry.stepId);
  }
  return ids;
}
// Fixed, versioned starting state without operational data. It exists only
// inside the rolled-back probe transaction: the actual workspace, incidents,
// protocol, tasks, online sessions and number sequences are never read into a
// model context and never changed. See 3.3 of the benchmark work order.
export function checkFictionalBase(base){
  if(!base||typeof base.version!=="string"||!/^[-\w.]{1,80}$/.test(base.version)||
     typeof base.scope?.id!=="string"||!/^[-\w]{1,80}$/.test(base.scope.id)||base.scope.generation!==null||
     typeof base.title!=="string"||!base.title.trim()||typeof base.stab!=="string"||!base.stab.trim()||
     !Array.isArray(base.onlineRoles)||base.onlineRoles.some(role=>typeof role!=="string"))
    throw TypeError("Fiktiver Ausgangszustand nicht konfiguriert");
  return base;
}
async function installFictionalBase(client,base){
  // Same lock order as the lifecycle commands: singleton state first.
  const {rows}=await client.query("SELECT active FROM public.scenario_state WHERE singleton FOR UPDATE");
  if(rows.length!==1||rows[0].active!==false)
    throw Object.assign(Error("Für den fiktiven Ausgangszustand muss der Stab inaktiv sein"),{status:409});
  await client.query("INSERT INTO public.scenarios(id,title,stab,exercise,status) VALUES($1,$2,$3,false,'planned')",
    [base.scope.id,base.title,base.stab]);
  await client.query("INSERT INTO public.scenario_sequences(scenario_id) VALUES($1)",[base.scope.id]);
  await client.query("UPDATE public.scenario_state SET scenario_id=$1,active=false,generation=NULL,demo_started_at=NULL WHERE singleton",[base.scope.id]);
}
// Optional catalog-derived fictional additions for one standard case (3.5):
// online roles, open incident sites and an open outgoing query with a fixed
// business number. Created deterministically inside the same transaction.
const seedText=(v,max=500)=>typeof v==="string"&&!!v.trim()&&v.length<=max&&!v.includes("\0");
export function checkFictionalSeed(seed){
  if(seed===undefined||seed===null)return null;
  const keys=["onlineRoles","incidents","protocol"];
  if(typeof seed!=="object"||Array.isArray(seed)||Object.keys(seed).some(k=>!keys.includes(k))||
     !keys.every(k=>Array.isArray(seed[k])&&seed[k].length<=10)||
     seed.onlineRoles.some(r=>!seedText(r,20))||
     seed.incidents.some(i=>!seedText(i?.key,40)||!seedText(i?.title,200))||
     seed.protocol.some(p=>!Number.isSafeInteger(p?.nr)||p.nr<1||p.nr>1000||!seedText(p.sender,40)||!seedText(p.recipient,40)||!seedText(p.content))||
     seed.protocol.some((p,i)=>i&&p.nr<=seed.protocol[i-1].nr))
    throw TypeError("Ungültige fiktive Fallvorgabe");
  return seed;
}
const seedActor={id:"system:benchmark",label:"KI-Benchmark (fiktiv)"};
async function installSeed(client,domain,base,seed){
  if(!seed)return;
  await domain.atomic({scope:base.scope,board:true},async tx=>{
    for(const incident of seed.incidents){
      const id=uuid(base.version+":incident:"+incident.key);
      await tx.incidents.create({id,actor:seedActor,input:{title:incident.title,columnId:"neu",sortOrder:0,incidentType:null,
        description:"",details:{ort:"",timestamp:"2026-06-01T06:00:00.000Z",updated:"2026-06-01T06:00:00.000Z"}}});
    }
  });
  for(const entry of seed.protocol){
    await client.query("UPDATE public.scenario_sequences SET next_gz=$2 WHERE scenario_id=$1 AND next_gz<=$2",[base.scope.id,entry.nr]);
    await domain.atomic({scope:base.scope,board:true},tx=>tx.protocol.create({actor:seedActor,requestKey:"benchmark-seed:"+entry.nr,input:{
      eventAt:"2026-06-01T06:00:00.000Z",direction:"aus",channel:"Telefon",messageType:"Rückfrage",sender:entry.sender,
      content:entry.content,status:"open",recipients:[{id:entry.recipient,label:entry.recipient}],
      actions:Array.from({length:5},(_,i)=>({action:"",responsibility:i===0?entry.sender:null,status:"open"})),
      details:{betreff:entry.content.slice(0,80),ergehtAnText:entry.recipient,rueckmeldung1:"",meta:{createdByRole:entry.sender}}}}));
  }
}
function uuid(seed){
  const h=createHash("sha256").update(seed).digest("hex");
  return h.slice(0,8)+"-"+h.slice(8,12)+"-4"+h.slice(13,16)+"-8"+h.slice(17,20)+"-"+h.slice(20,32);
}
export function createOperationalSimulationProbe({rollbackTransaction,dataDir,base}){
  if(typeof rollbackTransaction!=="function")throw TypeError("Core-Rollback-Prüfung nicht konfiguriert");
  checkFictionalBase(base);
  const scopeOf=scope=>{
    if(scope?.id!==base.scope.id||scope?.generation!==null)
      throw Object.assign(Error("Benchmark-Probe nur im fiktiven Ausgangszustand zulässig"),{status:409});
    return scope;
  };
  // Proof that the model starts without operational data: empty board,
  // protocol and tasks in the fixed workspace with fixed online roles.
  async function proveBase(chatbot,held,seed=null){
    const initial=await chatbot.captureValidatedContext({scope:base.scope,lease:held,includeTasks:true});
    const items=Object.values(initial.board?.columns??{}).flatMap(column=>column.items??[]);
    const roles=[...new Set(seed?.onlineRoles??base.onlineRoles)].sort();
    if(items.length!==(seed?.incidents.length??0)||initial.protocol.length!==(seed?.protocol.length??0)||initial.readOnlyTasks.length||
       JSON.stringify(initial.roles.active)!==JSON.stringify(roles))
      throw mismatch("Fiktiver Ausgangszustand nicht wie vorgegeben");
    // Replayed fingerprint: independent of SQL-generated UUIDs/timestamps.
    return {initial,base:{version:base.version,digest:digest({version:base.version,seed,
      state:fingerprint(initial,{replayed:true}),roles:initial.roles})}};
  }
  async function fenced(lease,work,seed=null){
    if(typeof lease?.assertExclusive!=="function"||typeof lease?.requireRecovery!=="function"||typeof lease?.withTransactionFence!=="function")
      throw TypeError("Exklusive Core-Wartungsverriegelung erforderlich");
    await lease.assertExclusive();
    try{
      const result=await lease.withTransactionFence(rollbackTransaction,async(client,assertHeld)=>{
        await installFictionalBase(client,base);
        // Every nested command reuses the already fenced rollback client.
        // Strict checks inside that transaction never borrow a second pool slot.
        const domain=createOperationalDomain({transaction:work=>work(client),dataDir});
        await installSeed(client,domain,base,seed);
        const createChatbot=roles=>createOperationalChatbot({domain,getOnlineRoles:roles});
        const chatbot=createChatbot(async()=>[...(seed?.onlineRoles??base.onlineRoles)]);
        return work(chatbot,{assertExclusive:assertHeld},createChatbot);
      },{rollbackOnly:true});
      await lease.assertExclusive();
      return result;
    }catch(error){
      if(error?.code==="EINFO_ROLLBACK_UNCONFIRMED")lease.requireRecovery();
      throw error;
    }
  };
  async function probe({scope,context,raw,phase,lease,includeSnapshot=false,seed,baseDigest}){
    scopeOf(scope);
    const fixed=checkFictionalSeed(seed);
    if(fixed&&!hashPattern.test(baseDigest??""))throw mismatch("Fiktiver Fallausgangszustand nicht gebunden");
    const {snapshot,proof,...applied}=await fenced(lease,async(chatbot,held)=>{
      const {initial,base:proof}=await proveBase(chatbot,held,fixed);
      if(baseDigest!==undefined&&proof.digest!==baseDigest)throw mismatch("Fiktiver Ausgangszustand hat sich geändert");
      // Seeded rows get fresh SQL UUIDs per transaction: bind the strict
      // revision check to the identities of this very transaction.
      const bound=fixed?{...context,...initial.revisions}:context;
      return {...await chatbot.applyValidated({scope,context:bound,raw,phase,lease:held,includeSnapshot}),proof};
    },fixed);
    return {applicationVerified:true,rollbackVerified:true,applied,base:proof,...(snapshot?{snapshot}:{})};
  }
  // Existing callers keep the callable interface. Context capture is only
  // available after a checked rollback and never returns a transaction handle.
  async function capture({scope,lease,seed}){
    scopeOf(scope);
    const fixed=checkFictionalSeed(seed);
    const {snapshot,proof}=await fenced(lease,async(chatbot,held)=>{
      const {initial:{readOnlyTasks,...snapshot},base:proof}=await proveBase(chatbot,held,fixed);
      return {snapshot,proof};
    },fixed);
    return {rollbackVerified:true,snapshot,base:proof};
  }
  // Rebuild only prior confirmed normal-phase operations in the very same
  // rollback transaction. A checkpoint is not a new source of SQL authority.
  // Every replay passes the production validator again, uses freshly read
  // revisions and must reproduce its canonical state digest.
  async function restoreSequence({scope,history,baselineDigest},chatbot,held,createChatbot){
    checkHistory(history,baselineDigest);
    scopeOf(scope);
    // Read the immutable task context once per transaction, not once for
    // every replayed operation. Bind it to the baseline on both probes.
    const {initial,base:proof}=await proveBase(chatbot,held);
    const {readOnlyTasks,...original}=initial;
    let snapshot=original;
    const baseline=fingerprint(initial);
    if(baselineDigest!==undefined&&baseline!==baselineDigest)throw mismatch("Ausgangsdaten der Simulationsfolge haben sich geändert");
    for(const entry of history){
      await held.assertExclusive();
      try{
        // Historical roles come from the previously confirmed snapshot,
        // never from the current model response. Recheck all operations.
        const historical=createChatbot(async()=>entry.activeRoles);
        const result=await historical.applyValidated({scope,context:contextFor(snapshot,entry),raw:entry.raw,
          phase:entry.phase??"operations",lease:held,includeSnapshot:true});
        snapshot=result.snapshot;
        if(JSON.stringify(snapshot.roles.active)!==JSON.stringify(entry.activeRoles)||
           fingerprint(snapshot,{replayed:true})!==entry.stateDigest)
          throw mismatch("Bestätigter Simulationsschritt nicht reproduzierbar");
      }catch(cause){
        if(cause?.code==="EINFO_ROLLBACK_UNCONFIRMED")throw cause;
        throw Object.assign(mismatch("Bestätigter Simulationsverlauf nicht reproduzierbar"),{cause});
      }
    }
    // Get currently authoritative roles, not the last historical role state.
    if(history.length)snapshot=await chatbot.captureValidatedContext({scope,lease:held});
    return {snapshot:{...snapshot,readOnlyTasks},baselineDigest:baseline,stateDigest:fingerprint(snapshot,{replayed:true}),base:proof};
  }
  async function captureSequence({scope,history=[],baselineDigest,lease}){
    checkHistory(history,baselineDigest);
    const value=await fenced(lease,(chatbot,held,createChatbot)=>restoreSequence({scope,history,baselineDigest},chatbot,held,createChatbot));
    return {rollbackVerified:true,...value};
  }
  async function applySequence({scope,history=[],baselineDigest,expectedStateDigest,expectedActiveRoles,stepId,capturedAt,raw,lease,phase,experimental}){
    const step={stepId,capturedAt,...(phase===undefined?{}:{phase})};
    checkStep(step);
    const ids=checkHistory(history,baselineDigest);
    if(ids.has(stepId)||!hashPattern.test(baselineDigest)||!hashPattern.test(expectedStateDigest)||!Array.isArray(expectedActiveRoles))
      throw mismatch("Simulationsschritt passt nicht zum bestätigten Verlauf");
    if((phase==="experimental")!==(experimental!==undefined))throw mismatch("Meldungsrahmen des Simulationsschritts fehlt");
    const result=await fenced(lease,async(chatbot,held,createChatbot)=>{
      const before=await restoreSequence({scope,history,baselineDigest},chatbot,held,createChatbot);
      if(before.stateDigest!==expectedStateDigest||JSON.stringify(before.snapshot.roles.active)!==JSON.stringify(expectedActiveRoles))
        throw mismatch("Simulationskontext vor Anwendung verändert");
      const {snapshot,...applied}=await chatbot.applyValidated({scope,context:contextFor(before.snapshot,step,experimental),
        raw,phase:phase??"operations",lease:held,includeSnapshot:true});
      if(JSON.stringify(snapshot.roles.active)!==JSON.stringify(expectedActiveRoles))
        throw mismatch("Simulationsrollen während der Anwendung verändert");
      const stateDigest=fingerprint(snapshot,{replayed:true});
      // Store only the operations acknowledged by the strict Core command,
      // not a raw, rejected model response. Their actual IDs/number state is
      // bound by the digest, and revision maps are reconstructed on replay.
      const acceptedStep={...step,activeRoles:snapshot.roles.active,stateDigest,
        raw:JSON.stringify({operations:{...(phase==="experimental"?{}:{board:applied.board.appliedOps}),protokoll:applied.protokoll.appliedOps}})};
      return {snapshot,applied,baselineDigest,stateDigest,acceptedStep,base:before.base};
    });
    return {applicationVerified:true,rollbackVerified:true,...result};
  }
  return Object.freeze(Object.assign(probe,{capture,captureSequence,applySequence}));
}
