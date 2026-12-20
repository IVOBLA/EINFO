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
const contextFor=(snapshot,step)=>({scope:snapshot.scope,stepId:step.stepId,capturedAt:step.capturedAt,...snapshot.revisions});
function checkStep(step){
  if(typeof step?.stepId!=="string"||!stepPattern.test(step.stepId)||typeof step.capturedAt!=="string"||
     !Number.isFinite(Date.parse(step.capturedAt)))throw mismatch("Ungültige bestätigte Simulationsschrittkennung");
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
export function createOperationalSimulationProbe({rollbackTransaction,dataDir,getOnlineRoles}){
  if(typeof rollbackTransaction!=="function"||typeof getOnlineRoles!=="function")
    throw TypeError("Core-Rollback-Prüfung nicht konfiguriert");
  async function fenced(lease,work){
    if(typeof lease?.assertExclusive!=="function"||typeof lease?.requireRecovery!=="function"||typeof lease?.withTransactionFence!=="function")
      throw TypeError("Exklusive Core-Wartungsverriegelung erforderlich");
    await lease.assertExclusive();
    try{
      const result=await lease.withTransactionFence(rollbackTransaction,async(client,assertHeld)=>{
        // Every nested command reuses the already fenced rollback client.
        // Strict checks inside that transaction never borrow a second pool slot.
        const domain=createOperationalDomain({transaction:work=>work(client),dataDir});
        const createChatbot=roles=>createOperationalChatbot({domain,getOnlineRoles:roles});
        const chatbot=createChatbot(getOnlineRoles);
        return work(chatbot,{assertExclusive:assertHeld},createChatbot);
      },{rollbackOnly:true});
      await lease.assertExclusive();
      return result;
    }catch(error){
      if(error?.code==="EINFO_ROLLBACK_UNCONFIRMED")lease.requireRecovery();
      throw error;
    }
  };
  async function probe({scope,context,raw,phase,lease,includeSnapshot=false}){
    const {snapshot,...applied}=await fenced(lease,(chatbot,held)=>
      chatbot.applyValidated({scope,context,raw,phase,lease:held,includeSnapshot}));
    return {applicationVerified:true,rollbackVerified:true,applied,...(snapshot?{snapshot}:{})};
  }
  // Existing callers keep the callable interface. Context capture is only
  // available after a checked rollback and never returns a transaction handle.
  async function capture({scope,lease}){
    const snapshot=await fenced(lease,(chatbot,held)=>chatbot.captureValidatedContext({scope,lease:held}));
    return {rollbackVerified:true,snapshot};
  }
  // Rebuild only prior confirmed normal-phase operations in the very same
  // rollback transaction. A checkpoint is not a new source of SQL authority.
  // Every replay passes the production validator again, uses freshly read
  // revisions and must reproduce its canonical state digest.
  async function restoreSequence({scope,history,baselineDigest},chatbot,held,createChatbot){
    checkHistory(history,baselineDigest);
    // Read the immutable task context once per transaction, not once for
    // every replayed operation. Bind it to the baseline on both probes.
    const initial=await chatbot.captureValidatedContext({scope,lease:held,includeTasks:true});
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
          phase:"operations",lease:held,includeSnapshot:true});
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
    return {snapshot:{...snapshot,readOnlyTasks},baselineDigest:baseline,stateDigest:fingerprint(snapshot,{replayed:true})};
  }
  async function captureSequence({scope,history=[],baselineDigest,lease}){
    checkHistory(history,baselineDigest);
    const value=await fenced(lease,(chatbot,held,createChatbot)=>restoreSequence({scope,history,baselineDigest},chatbot,held,createChatbot));
    return {rollbackVerified:true,...value};
  }
  async function applySequence({scope,history=[],baselineDigest,expectedStateDigest,expectedActiveRoles,stepId,capturedAt,raw,lease}){
    const step={stepId,capturedAt};
    checkStep(step);
    const ids=checkHistory(history,baselineDigest);
    if(ids.has(stepId)||!hashPattern.test(baselineDigest)||!hashPattern.test(expectedStateDigest)||!Array.isArray(expectedActiveRoles))
      throw mismatch("Simulationsschritt passt nicht zum bestätigten Verlauf");
    const result=await fenced(lease,async(chatbot,held,createChatbot)=>{
      const before=await restoreSequence({scope,history,baselineDigest},chatbot,held,createChatbot);
      if(before.stateDigest!==expectedStateDigest||JSON.stringify(before.snapshot.roles.active)!==JSON.stringify(expectedActiveRoles))
        throw mismatch("Simulationskontext vor Anwendung verändert");
      const {snapshot,...applied}=await chatbot.applyValidated({scope,context:contextFor(before.snapshot,step),
        raw,phase:"operations",lease:held,includeSnapshot:true});
      if(JSON.stringify(snapshot.roles.active)!==JSON.stringify(expectedActiveRoles))
        throw mismatch("Simulationsrollen während der Anwendung verändert");
      const stateDigest=fingerprint(snapshot,{replayed:true});
      // Store only the operations acknowledged by the strict Core command,
      // not a raw, rejected model response. Their actual IDs/number state is
      // bound by the digest, and revision maps are reconstructed on replay.
      const acceptedStep={...step,activeRoles:snapshot.roles.active,stateDigest,
        raw:JSON.stringify({operations:{board:applied.board.appliedOps,protokoll:applied.protokoll.appliedOps}})};
      return {snapshot,applied,baselineDigest,stateDigest,acceptedStep};
    });
    return {applicationVerified:true,rollbackVerified:true,...result};
  }
  return Object.freeze(Object.assign(probe,{capture,captureSequence,applySequence}));
}
