// Separate persistent schedules for the only automatically eligible SQL
// targets. A due external job never modifies internal timestamps.
import fs from "node:fs/promises";
import path from "node:path";
import {writeFileAtomic} from "../utils/atomicFile.mjs";
import {readBackupStabStatus as readStabStatus} from "./backupPressure.mjs";
import {createConfigModuleStore} from "./configModuleStore.mjs";
import {alignBackupSchedule} from "./backupCalendar.mjs";
import {isOperationalBackupTarget,mailBackupEpoch} from "./backupPressure.mjs";
const TARGETS=["core","config","system"],DESTINATIONS=["internal","external"];
const key=(role,dest)=>role+":"+dest;
const keys=TARGETS.flatMap(role=>DESTINATIONS.map(dest=>key(role,dest)));
const initial=(role,dest)=>({enabled:dest==="internal",normalMinutes:role==="system"?10080:1440,activeMinutes:role==="system"?10080:role==="core"&&dest==="internal"?15:60,
  keep:30,at:"02:00",onStart:false,onEnd:role==="system"});
const bad=()=>Object.assign(new Error("Ungültiger Datenbank-Sicherungszeitplan"),{status:400});
function schedule(input,defaultValue){
  const value={...defaultValue,...input};
  if(typeof value.enabled!=="boolean"||typeof value.onStart!=="boolean"||typeof value.onEnd!=="boolean"||![value.normalMinutes,value.activeMinutes,value.keep].every(Number.isSafeInteger)||
      value.normalMinutes<1||value.normalMinutes>43200||value.activeMinutes<1||value.activeMinutes>43200||
      value.keep<1||value.keep>365||!/^([01]\d|2[0-3]):[0-5]\d$/.test(value.at))throw bad();
  return {enabled:value.enabled,normalMinutes:value.normalMinutes,activeMinutes:value.activeMinutes,keep:value.keep,at:value.at,onStart:value.onStart,onEnd:value.onEnd};
}
export function sanitizeDatabaseSchedules(input={}){
  if(!input||typeof input!=="object"||Array.isArray(input)||Object.keys(input).some(k=>!keys.includes(k)))throw bad();
  return Object.fromEntries(TARGETS.flatMap(role=>DESTINATIONS.map(dest=>{
    const k=key(role,dest);return [k,schedule(input[k],initial(role,dest))];
  })));
}
function dueAt(config,state,stab,now){
  const active=stab.active!==false;
  if(!config.enabled)return null;
  const minutes=active?config.activeMinutes:config.normalMinutes;
  const previous=Date.parse(state?.lastSuccess?.at||"");
  let due=Number.isFinite(previous)?previous+minutes*60000:now;
  due=alignBackupSchedule(due,minutes,config.at,active,Number.isFinite(previous)?previous:0,true);
  const lifecycle=Math.max(config.onStart?Date.parse(stab.startedAt||"")||0:0,config.onEnd?Date.parse(stab.endedAt||"")||0:0);
  if(lifecycle>(Number.isFinite(previous)?previous:0))due=Math.min(due,lifecycle);
  const retry=Date.parse(state?.retryAt||"");
  return Number.isFinite(retry)?Math.max(due,retry):due;
}
export function createDatabaseSchedules({dataDir,jobs,sendExternal,packages,sendPackageExternal,clock=Date.now,reserve,maintenance=()=>false,automaticPolicy=async()=>({}),configStore=createConfigModuleStore("databaseBackupSchedule")}){
  const file=path.join(dataDir,"conf","database-backup-runtime-state.json");
  let timer,running=false;
  async function read(){
    // Configuration is authoritative in Config. Receipts are local control
    // state, intentionally excluded from DB/file restores.
    const [saved,policy]=await Promise.all([configStore.get(),automaticPolicy()]);
    const config=sanitizeDatabaseSchedules(saved);
    const allowed=k=>k.endsWith(":internal")?policy.autoInternal!==false:policy.autoExternal!==false;
    const effective=Object.fromEntries(keys.map(k=>[k,{...config[k],enabled:config[k].enabled&&allowed(k)}]));
    let state={};
    try{
      const value=JSON.parse(await fs.readFile(file,"utf8"));
      if(!value?.state||typeof value.state!=="object"||Array.isArray(value.state))throw Error("Sicherungsbelege ungültig");
      state=value.state;
    }catch(error){if(error.code!=="ENOENT")throw error;}
    return {config,state,effective};
  }
  async function write(value){
    await fs.mkdir(path.dirname(file),{recursive:true});
    await writeFileAtomic(file,JSON.stringify({state:value.state},null,2),"utf8",{mode:0o600});
  }
  async function getState(){
    const value=await read(),now=clock(),stab=await readStabStatus(dataDir);
    return {...value,next:Object.fromEntries(keys.map(k=>{const due=dueAt(value.effective[k],value.state[k],stab,now);
      return [k,due==null?null:new Date(due).toISOString()];}))};
  }
  async function saveConfig(input,actor){
    if(running)throw Object.assign(new Error("Zeitplan wird gerade aktualisiert"),{status:409});
    running=true;let release;
    try{release=reserve();const config=sanitizeDatabaseSchedules(input);await configStore.update(()=>config,actor);return getState();}
    finally{release?.();running=false;}
  }
  async function transfer(store,send,id,keep){
    await store.externalState?.(id,{status:"running",at:new Date(clock()).toISOString()});
    try{
      const result=await send(id,"scheduled-external",keep);
      await store.externalState?.(id,{status:"completed",at:new Date(clock()).toISOString(),...result});
    }catch(error){
      await store.externalState?.(id,{status:error.status===409?"deferred":"failed",at:new Date(clock()).toISOString()});
      throw error;
    }
  }
  async function tick(){
    if(running||maintenance())return;
    running=true;
    try{
      const current=await read(),now=clock(),stab=await readStabStatus(dataDir);
      const due=keys.filter(k=>current.effective[k].enabled&&dueAt(current.effective[k],current.state[k],stab,now)<=now)
        .sort((a,b)=>dueAt(current.effective[a],current.state[a],stab,now)-dueAt(current.effective[b],current.state[b],stab,now)
          ||(Date.parse(current.state[a]?.at||"")||0)-(Date.parse(current.state[b]?.at||"")||0));
      if(!due.length)return;
      const k=due[0],[target,dest]=k.split(":");
      const state=current.state[k]||{},timestamp=new Date(now).toISOString();
      if(target==="system"){
        // A verified manual system package can satisfy a due independent
        // schedule without opening a maintenance window automatically.
        const minimum=Date.parse(state.lastSuccess?.dataAt||"")||0;
        const recent=(await packages?.list()||[]).find(p=>p.type==="system"&&p.status==="completed"&&
          Date.parse(p.completedAt)>minimum&&now-Date.parse(p.completedAt)<=current.config[k].normalMinutes*60000);
        if(stab.active===false&&recent){
          try{
            if(dest==="external")await transfer(packages,sendPackageExternal,recent.id,current.config[k].keep);
            else {const release=reserve();try{await packages.openDownload(recent.id);}finally{release();}}
            current.state[k]={status:"completed",at:timestamp,lastSuccess:{at:timestamp,jobId:recent.id,dataAt:recent.completedAt}};
            await write(current);return;
          }catch(error){
            current.state[k]={...state,status:"failed",at:timestamp,reason:"Paketprüfung oder Übertragung fehlgeschlagen",retryAt:new Date(now+60000).toISOString()};
            await write(current);return;
          }
        }
        current.state[k]={...state,status:"deferred",at:timestamp,reason:"Kein gemeinsamer Snapshot ohne bestätigtes Wartungsfenster",retryAt:new Date(now+86400000).toISOString()};
        await write(current);return;
      }
      // Operative Core-Sicherungen laufen auch während der Stabsarbeit (fachliche
      // Vorgabe 06.12.2026). Nur Config wartet weiterhin auf einen ruhigen Stab.
      if(stab.active!==false&&!isOperationalBackupTarget(target)){
        current.state[k]={...state,status:"deferred",at:timestamp,reason:"Stabsarbeit hat Vorrang",retryAt:new Date(now+60000).toISOString()};
        await write(current);return;
      }
      // Reuse only an exact, recent, untransmitted artifact. A separately
      // created external snapshot never changes local schedule progress.
      try{
        const all=await jobs.list();
        const lastData=Date.parse(state.lastSuccess?.dataAt||"")||0;
        const age=current.config[k].normalMinutes*60000;
        const eligible=j=>j.target===target&&j.status==="completed"&&Date.parse(j.manifest.completedAt)>lastData&&
          now-Date.parse(j.manifest.completedAt)<=age&&
          (dest!=="external"||target!=="core"||j.manifest.mailAttachments!=="included"||j.manifest.mailBackupEpoch===mailBackupEpoch(stab));
        let job=state.jobId&&all.find(j=>j.id===state.jobId&&eligible(j))||null;
        if(dest==="external"&&!job){
          job=all.find(eligible);
        }
        if(!job){
          const started=await jobs.start(target,"scheduled-"+dest);
          current.state[k]={...state,status:"running",jobId:started.id,at:timestamp};
          await write(current);
          job=await jobs.wait(started.id);
        }
        if(job.status!=="completed")throw Object.assign(new Error("Sicherung nicht vollständig"),{deferred:job.status==="deferred"});
        if(dest==="external"){
          // Persist the selected artifact even when it comes from another
          // schedule. Restart/retry must not silently create a new dump.
          current.state[k]={...state,status:"running",jobId:job.id,at:timestamp};
          await write(current);
          await transfer(jobs,sendExternal,job.id,current.config[k].keep);
        }
        current.state[k]={status:"completed",at:new Date(clock()).toISOString(),lastSuccess:{
          at:new Date(clock()).toISOString(),jobId:job.id,dataAt:job.manifest.completedAt}};
        await write(current);
        await jobs.rotate?.(target,"scheduled-"+dest,current.config[k].keep).catch(()=>{});
      }catch(error){
        const count=(state.failures||0)+1;
        current.state[k]={...current.state[k],...state,jobId:current.state[k]?.jobId??state.jobId,status:error.deferred||error.status===409?"deferred":"failed",
          reason:error.deferred||error.status===409?"Sicherungsauftrag verschoben":"Sicherungsauftrag nicht abgeschlossen",
          at:timestamp,failures:count,retryAt:new Date(clock()+Math.min(3600000,60000*2**Math.min(count-1,6))).toISOString()};
        await write(current);
      }
    }finally{running=false;}
  }
  function start(){if(timer)return;timer=setInterval(()=>void tick().catch(()=>{}),15000);timer.unref?.();}
  function stop(){clearInterval(timer);timer=null;}
  return {getState,saveConfig,tick,start,stop};
}
