// Durable local record survives Config replacement; replay is idempotent.
// Only allowlisted fields are persisted: never raw errors, request bodies or credentials.
import fs from "node:fs/promises";
import {constants} from "node:fs";
import path from "node:path";
import {randomUUID} from "node:crypto";
const targets=new Set(["core","config","geo","files","webplaces","system"]);
const actions=new Set(["backup","restore","transfer","package","delete"]);
const results=new Set(["start","completed","failed","deferred"]);
// Both the file-backup service and the administrative routes use this store.
// Serialize writes/replays by directory so no replay can read a partial JSON.
const queues=new Map();
const deliveredByDirectory=new Map();
function serial(directory,fn){
  const run=(queues.get(directory)||Promise.resolve()).then(fn);
  const tail=run.catch(()=>{});
  queues.set(directory,tail);
  void tail.finally(()=>{if(queues.get(directory)===tail)queues.delete(directory);});
  return run;
}
export function createDatabaseAudit(dataDir,{query,now=()=>new Date().toISOString()}={}){
  const directory=path.join(path.resolve(dataDir),"conf","backup-audit");
  const sql=query??(async(...args)=>(await import("../db/runtime.mjs")).configPool.query(...args));
  async function write(record){
    await fs.mkdir(directory,{recursive:true,mode:0o700});
    const st=await fs.lstat(directory);
    if(!st.isDirectory()||st.isSymbolicLink()||(st.mode&0o077))throw Error("Audit-Verzeichnis nicht geschützt");
    const file=path.join(directory,record.correlation_id+"-"+record.action+"-"+record.result+".json");
    try{
      const handle=await fs.open(file,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);
      try{await handle.writeFile(JSON.stringify(record));await handle.sync();}finally{await handle.close();}
    }catch(e){if(e.code!=="EEXIST")throw e;}
    return file;
  }
  const insert=r=>sql(`INSERT INTO public.system_audit(recorded_at,actor_id,action,target_role,result,correlation_id)
    VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(correlation_id,action,result) DO NOTHING`,
    [r.recorded_at,r.actor_id,r.action,r.target_role,r.result,r.correlation_id]);
  const delivered=deliveredByDirectory.get(directory)||new Set();
  deliveredByDirectory.set(directory,delivered);
  async function replayRecords(correlation,pendingOnly=false){
    const names=await fs.readdir(directory).catch(e=>{if(e.code==="ENOENT")return [];throw e;});
    let invalidRecord=false;
    for(const name of names.filter(n=>/^[0-9a-f-]{36}-(backup|restore|transfer|package)-(start|completed|failed|deferred)\.json$/.test(n)&&(!correlation||n.startsWith(correlation+"-"))).sort()){
      if(pendingOnly&&delivered.has(name))continue;
      let r;
      try{
        const file=path.join(directory,name),handle=await fs.open(file,constants.O_RDONLY|constants.O_NOFOLLOW);
        try{r=JSON.parse(await handle.readFile("utf8"));}finally{await handle.close();}
        if(!targets.has(r.target_role)||!actions.has(r.action)||!results.has(r.result)||
          name!==r.correlation_id+"-"+r.action+"-"+r.result+".json")throw Error("Ungültiger Audit-Datensatz");
      }catch{
        // Keep the invalid local record for investigation; it must not
        // prevent independent valid audit events from reaching SQL.
        invalidRecord=true;continue;
      }
      await insert(r);
      delivered.add(name);
    }
    if(invalidRecord)throw Error("Ungültiger Audit-Datensatz");
  }
  // An explicit replay (e.g. after Config restore) always re-checks all
  // historical events against the current database, irrespective of cache.
  const replay=correlation=>serial(directory,()=>{
    if(!correlation)delivered.clear();
    else for(const name of delivered)if(name.startsWith(correlation+"-"))delivered.delete(name);
    return replayRecords(correlation);
  });
  async function event({id,action,target,actor,result}){
    if(!/^[0-9a-f-]{36}$/.test(id)||!actions.has(action)||!targets.has(target)||!results.has(result))throw Error("Ungültiges Audit-Ereignis");
    const record={correlation_id:id,action,target_role:target,actor_id:String(actor??"scheduler").slice(0,128),result,recorded_at:now()};
    await serial(directory,async()=>{
      await write(record);
      // Retry all pending correlations after a connection outage; retain
      // the protected history for replays following a database replacement.
      await replayRecords(undefined,true).catch(()=>{});
    });
  }
  return {event,replay,newId:randomUUID};
}
