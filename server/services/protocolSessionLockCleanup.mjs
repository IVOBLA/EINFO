// Revoked sessions are already invalidated in Config. Core cleanup must
// survive temporary Core outages without waiting for another session event.
// Retries back off exponentially (retryMs … maxRetryMs) so a longer Core
// outage neither hammers PostgreSQL nor floods the log; the first success
// resets the delay. Warnings are emitted on the first failure of an outage
// and then only when the delay grows, i.e. a bounded number per outage.
export function createProtocolSessionLockCleanup({gate,release,retryMs=1000,maxRetryMs=30000,onRetryError=()=>{}}){
  const pending=new Set();
  const baseMs=Math.max(1,retryMs), capMs=Math.max(baseMs,maxRetryMs);
  let flight=null, retryTimer=null, delayMs=baseMs, failures=0;

  function scheduleRetry(){
    if(!pending.size||retryTimer)return;
    retryTimer=setTimeout(async()=>{
      retryTimer=null;
      try{await gate.run(flush,"background");}
      catch(error){
        // Only report when the delay actually grows; at the cap stay quiet.
        if(delayMs<capMs)onRetryError(error);
        delayMs=Math.min(capMs,delayMs*2);
      }
      finally{scheduleRetry();}
    },delayMs);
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
          failures++;
          throw error;
        }
      }
      failures=0;delayMs=baseMs;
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

  // Diagnostics only: queued owner count and the current retry delay.
  const status=()=>Object.freeze({pending:pending.size,retryDelayMs:delayMs,failures});

  return Object.freeze({revoke,flush,status});
}
