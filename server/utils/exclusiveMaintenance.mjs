// Generic exclusive maintenance coordination; no optional-module imports.
// Persistence and authentication belong to the caller's Core service.
const conflict=message=>Object.assign(Error(message),{status:409});
export function createExclusiveMaintenance({gate,repository,checkPreconditions,verifyRecovery}){
  let active=null;
  async function restore(){
    const marker=await repository.read();
    if(!marker)return false;
    await gate.enter();
    active={...marker,recoveryRequired:true};
    return true;
  }
  async function acquire({id,purpose,actor}){
    if(active)throw conflict("Exklusive Wartung bereits aktiv");
    await gate.enter();
    let persisted=false;
    try{
      await checkPreconditions({purpose,actor});
      const marker=await repository.acquire({id,purpose,actor});
      persisted=true;
      active=marker;
      return Object.freeze({
        async assertExclusive(){
          try {
            const current=await repository.read();
            if(!active||active.id!==id||current?.id!==id||active.recoveryRequired)
              throw conflict("Exklusive Betriebsverriegelung verloren");
          } catch(error) {
            if(active?.id===id)active={...active,recoveryRequired:true};
            throw error;
          }
        },
        requireRecovery(){
          if(active?.id!==id)throw conflict("Wartungsverriegelung stimmt nicht überein");
          active={...active,recoveryRequired:true};
        },
        async release(){
          if(active?.id!==id||active.recoveryRequired)throw conflict("Wiederherstellung erforderlich");
          try { await repository.release(id); }
          catch(error) { active={...active,recoveryRequired:true};throw error; }
          active=null;gate.leave();
        }
      });
    }catch(error){
      // A transport failure can leave an ambiguous durable write. Read back
      // before reopening the application; inability to verify is fail-closed.
      try{
        const marker=await repository.read();
        if(marker||persisted){active={...(marker||{id,purpose}),recoveryRequired:true};}
        else gate.leave();
      }catch{active={id,purpose,recoveryRequired:true};}
      throw error;
    }
  }
  async function recover({actor}){
    if(!active?.recoveryRequired)throw conflict("Keine Wiederherstellung erforderlich");
    await verifyRecovery({marker:active,actor});
    const current=await repository.read();
    if(current&&current.id!==active.id)throw conflict("Andere Wartungsverriegelung aktiv");
    if(current)await repository.release(active.id);
    active=null;gate.leave();
  }
  return Object.freeze({restore,acquire,recover,status:()=>active?{id:active.id,purpose:active.purpose,recoveryRequired:!!active.recoveryRequired}:null});
}
