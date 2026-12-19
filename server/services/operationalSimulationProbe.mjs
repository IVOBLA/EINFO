// Generic Core probe for a strictly validated simulation response. This uses
// the production SQL commands, but returns proof only after an acknowledged
// rollback. It never dispatches events, alarms, mail, print jobs or HTTP hooks.
import {createOperationalDomain} from "./operationalDomain.mjs";
import {createOperationalChatbot} from "./operationalChatbot.mjs";

export function createOperationalSimulationProbe({rollbackTransaction,dataDir,getOnlineRoles}){
  if(typeof rollbackTransaction!=="function"||typeof getOnlineRoles!=="function")
    throw TypeError("Core-Rollback-Prüfung nicht konfiguriert");
  return async function probe({scope,context,raw,phase,lease}){
    if(typeof lease?.assertExclusive!=="function"||typeof lease?.requireRecovery!=="function"||typeof lease?.withTransactionFence!=="function")
      throw TypeError("Exklusive Core-Wartungsverriegelung erforderlich");
    await lease.assertExclusive();
    try{
      const applied=await lease.withTransactionFence(rollbackTransaction,async(client,assertHeld)=>{
        // Every nested command reuses the already fenced rollback client.
        // Strict checks inside that transaction never borrow a second pool slot.
        const domain=createOperationalDomain({transaction:work=>work(client),dataDir});
        const chatbot=createOperationalChatbot({domain,getOnlineRoles});
        return chatbot.applyValidated({scope,context,raw,phase,lease:{assertExclusive:assertHeld}});
      },{rollbackOnly:true});
      await lease.assertExclusive();
      return {applicationVerified:true,rollbackVerified:true,applied};
    }catch(error){
      if(error?.code==="EINFO_ROLLBACK_UNCONFIRMED")lease.requireRecovery();
      throw error;
    }
  };
}
