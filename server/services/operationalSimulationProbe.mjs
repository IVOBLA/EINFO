// Generic Core probe for a strictly validated simulation response. This uses
// the production SQL commands, but returns proof only after an acknowledged
// rollback. It never dispatches events, alarms, mail, print jobs or HTTP hooks.
import {createOperationalDomain} from "./operationalDomain.mjs";
import {createOperationalChatbot} from "./operationalChatbot.mjs";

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
        const chatbot=createOperationalChatbot({domain,getOnlineRoles});
        return work(chatbot,{assertExclusive:assertHeld});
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
  return Object.freeze(Object.assign(probe,{capture}));
}
