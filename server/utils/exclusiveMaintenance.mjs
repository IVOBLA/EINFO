// Generic exclusive maintenance coordination; no optional-module imports.
// Persistence and authentication belong to the caller's Core service.
import {randomUUID} from "node:crypto";
const conflict=message=>Object.assign(Error(message),{status:409,code:"EINFO_MAINTENANCE_CONFLICT"});
// The operation ID is resumable. A new durable generation is required even
// when another process acquires the same operation ID.
const sameMarker=(a,b)=>typeof a?.leaseId==="string"&&a.leaseId.length>0&&a.id===b?.id&&a.leaseId===b?.leaseId;
export function createExclusiveMaintenance({gate,repository,checkPreconditions,verifyRecovery}){
  let active=null;
  // A run ID may be reused on resume; a process-local lease instance must
  // never inherit authority from a later acquisition of the same run ID.
  let owner=null;
  let recovering=false,fencedTransactions=0;
  function clear(){active=null;owner=null;gate.leave();}
  async function restore(){
    const marker=await repository.read();
    if(marker===null){
      // A detached peer has no trustworthy Core generation for recovery.
      // Refuse the clean restart without inventing a marker or clearing it.
      await repository.checkPeers?.(null);
      return false;
    }
    await gate.enter();
    active={...marker,recoveryRequired:true};
    owner=null;
    return true;
  }
  async function acquire({id,purpose,actor}){
    if(active)throw conflict("Exklusive Wartung bereits aktiv");
    const leaseId=randomUUID();
    const requested={id,purpose,actor,leaseId};
    await gate.enter();
    let persisted=false;
    try{
      await checkPreconditions({purpose,actor});
      const marker=await repository.acquire(requested);
      persisted=true;
      if(!sameMarker(requested,marker))throw conflict("Wartungsverriegelung nicht eindeutig bestätigt");
      if(repository.checkPeers){
        try{
          await checkPreconditions({purpose,actor});
          await repository.checkPeers(leaseId);
        }catch(error){
          await repository.release(id,leaseId);
          persisted=false;
          throw error;
        }
      }
      active=marker;
      const token=Symbol();
      owner=token;
      let releasing=false,checks=0;
      const owns=()=>owner===token&&sameMarker(requested,active);
      const assertHeld=()=>{
        if(!owns()||releasing||active.recoveryRequired)
          throw conflict("Exklusive Betriebsverriegelung verloren");
      };
      return Object.freeze({
        operationId:id,
        async assertExclusive(){
          if(!owns()||releasing)throw conflict("Exklusive Betriebsverriegelung verloren");
          checks++;
          try {
            const current=await repository.read();
            await repository.checkPeers?.(leaseId);
            if(!owns()||releasing||!sameMarker(requested,current)||active.recoveryRequired)
              throw conflict("Exklusive Betriebsverriegelung verloren");
          } catch(error) {
            if(owns())active={...active,recoveryRequired:true};
            throw error;
          }finally{checks--;}
        },
        // A separate read is a point-in-time proof only. For a Core command,
        // lock the durable generation on the very same transaction client.
        async withTransactionFence(transaction,work,{rollbackOnly=false}={}){
          const lock=rollbackOnly===true?repository.lockProbe:repository.lockMarker;
          if(typeof transaction!=="function"||typeof work!=="function"||typeof lock!=="function")
            throw TypeError("Transaktionsprüfung der Wartungsverriegelung nicht konfiguriert");
          assertHeld();
          if(fencedTransactions)throw conflict("Exklusive Transaktionsprüfung läuft bereits");
          fencedTransactions++;checks++;
          let invoked=false;
          try{
            const value=await transaction(async client=>{
              if(invoked)throw conflict("Transaktionsprüfung mehrfach aufgerufen");
              invoked=true;
              assertHeld();
              try{
                if(await lock(client,id,leaseId)!==true)
                  throw conflict("Exklusive Betriebsverriegelung verloren");
                assertHeld();
              }catch(error){
                if(owns())active={...active,recoveryRequired:true};
                throw error;
              }
              let valid=true;
              const assertTransactionHeld=()=>{
                if(!valid)throw conflict("Exklusive Betriebsverriegelung verloren");
                assertHeld();
              };
              try{
                const result=await work(client,assertTransactionHeld);
                assertTransactionHeld();
                return result;
              }finally{valid=false;}
            });
            if(!invoked)throw conflict("Transaktionsprüfung nicht ausgeführt");
            assertHeld(); // the transaction, including rollback, has settled
            return value;
          }catch(error){
            if(error?.code==="EINFO_ROLLBACK_UNCONFIRMED"&&owns())
              active={...active,recoveryRequired:true};
            throw error;
          }finally{fencedTransactions--;checks--;}
        },
        requireRecovery(){
          if(!owns()||releasing)throw conflict("Wartungsverriegelung stimmt nicht überein");
          active={...active,recoveryRequired:true};
        },
        async release(){
          if(!owns()||active.recoveryRequired)throw conflict("Wiederherstellung erforderlich");
          if(releasing||checks)throw conflict("Wartungsverriegelung wird bereits geprüft oder freigegeben");
          releasing=true;
          try { await repository.release(id,leaseId); }
          catch(error) { if(owns())active={...active,recoveryRequired:true};throw error; }
          finally{releasing=false;}
          clear();
        }
      });
    }catch(error){
      // A transport failure can leave an ambiguous durable write. Read back
      // before reopening the application; inability to verify is fail-closed.
      owner=null;
      try{
        const marker=await repository.read();
        // Never adopt another process's marker after a failed acquisition.
        // A restart can explicitly restore its durable identity for recovery.
        if(marker!==null||persisted){active={...requested,recoveryRequired:true};}
        else {await repository.checkPeers?.(null);gate.leave();}
      }catch{active={...requested,recoveryRequired:true};}
      throw error;
    }
  }
  async function recover({actor}){
    if(recovering)throw conflict("Wiederherstellung läuft bereits");
    if(fencedTransactions)throw conflict("Exklusive Transaktionsprüfung läuft noch");
    if(!active?.recoveryRequired)throw conflict("Keine Wiederherstellung erforderlich");
    const marker=active;
    recovering=true;
    try{
      await verifyRecovery({marker,actor});
      const current=await repository.read();
      if(active!==marker||(current!==null&&!sameMarker(marker,current)))
        throw conflict("Andere Wartungsverriegelung aktiv");
      if(current!==null)await repository.release(marker.id,marker.leaseId,{recovery:true});
      await repository.checkPeers?.(null);
      clear();
    }finally{
      recovering=false;
    }
  }
  return Object.freeze({restore,acquire,recover,status:()=>active?{id:active.id,purpose:active.purpose,recoveryRequired:!!active.recoveryRequired}:null});
}
