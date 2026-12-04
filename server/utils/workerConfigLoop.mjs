// No timer can execute an operation without a successful current Config read.
// The independent polling timer recovers automatically after outages or disable.
export function createWorkerConfigLoop({read,run,onFirstRun=async()=>{},onError=()=>{},getInterval=config=>config.intervalMs,pollMs=10000,
  schedule=setInterval,cancel=clearInterval}){
  let pollTimer=null,runTimer=null,interval=null,stopped=true,polling=false,running=false,initialized=false;
  const clearRun=()=>{if(runTimer!==null)cancel(runTimer);runTimer=null;interval=null;};
  async function invoke(){
    if(stopped||running)return;
    running=true;
    try{
      const config=await read();
      if(stopped||!config.enabled){clearRun();return;}
      if(!initialized){await onFirstRun();initialized=true;}
      if(!stopped)await run();
    }catch(error){onError(error);}
    finally{running=false;}
  }
  async function poll(){
    if(stopped||polling)return;
    polling=true;
    try{
      const config=await read();
      if(stopped)return;
      if(!config.enabled){clearRun();return;}
      const next=getInterval(config);
      if(!Number.isSafeInteger(next)||next<1||next>2147483647)throw Error("Ungültiges Worker-Intervall");
      if(runTimer===null||interval!==next){
        const wasStopped=runTimer===null;clearRun();interval=next;
        runTimer=schedule(invoke,interval);
        if(wasStopped)await invoke();
      }
    }catch(error){clearRun();onError(error);}
    finally{polling=false;}
  }
  async function start(){
    if(!stopped)return;
    stopped=false;
    pollTimer=schedule(poll,pollMs);
    await poll();
  }
  function stop(){stopped=true;clearRun();if(pollTimer!==null)cancel(pollTimer);pollTimer=null;}
  return Object.freeze({start,stop,poll,invoke});
}
