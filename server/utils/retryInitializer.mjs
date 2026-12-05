// Retry a failed initializer without duplicating intervals or reviving an old
// configuration after an explicit restart. An allocator must check isCurrent
// after awaited reads and immediately before publishing its timer.
export function createRetryInitializer({initialize,onError=()=>{},retryMs=10000,schedule=setTimeout,cancel=clearTimeout}){
  let generation=0,pending=null;
  async function attempt(id,options,retry){
    const isCurrent=()=>id===generation;
    if(!isCurrent())return;
    try{await initialize(options,isCurrent);}
    catch(error){
      if(!isCurrent())return;
      try{await onError(error);}catch{}
      if(!isCurrent())return;
      if(!retry)throw error;
      pending=schedule(()=>{
        if(!isCurrent())return;
        pending=null;
        void attempt(id,options,true);
      },retryMs);
      pending?.unref?.();
    }
  }
  async function start(options,{retry=true}={}){
    const id=++generation;
    if(pending!==null){cancel(pending);pending=null;}
    await attempt(id,options,retry);
  }
  return Object.freeze({start});
}
