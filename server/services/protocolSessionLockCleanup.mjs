// Revoked sessions are already invalidated in Config. Core cleanup must
// survive temporary Core outages without waiting for another session event.
export function createProtocolSessionLockCleanup({gate,release, retryMs=1000,onRetryError=()=>{}}){
  const pending=new Set();
  let flight=null, retryTimer=null;

  function scheduleRetry(){
    if(!pending.size||retryTimer)return;
    retryTimer=setTimeout(async()=>{
      retryTimer=null;
      try{await gate.run(flush,"background");}
      catch(error){onRetryError(error);}
      finally{scheduleRetry();}
    },retryMs);
    retryTimer.unref?.();
  }

  // Maintenance calls this directly only after database pools are reopened.
  // All other callers must enter the gate. One flight serializes batches,
  // including revocations arriving while a previous DELETE is in progress.
  function flush(){
    if(flight)return flight;
    flight=(async()=>{
      while(pending.size){
        const ids=[...pending];
        for(const id of ids)pending.delete(id);
        try{await release(ids);}
        catch(error){
          for(const id of ids)pending.add(id);
          throw error;
        }
      }
    })().finally(()=>{
      flight=null;
      if(!pending.size&&retryTimer){clearTimeout(retryTimer);retryTimer=null;}
      scheduleRetry();
    });
    return flight;
  }

  async function revoke(sessions){
    for(const {userId} of sessions)if(Number.isSafeInteger(userId)&&userId>0)pending.add(userId);
    if(!pending.size&&!flight)return;
    try{await gate.run(flush,"background");}
    finally{scheduleRetry();}
  }

  return Object.freeze({revoke,flush});
}
