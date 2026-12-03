// Durable local record survives Config replacement; replay is idempotent.
// Only allowlisted fields are persisted: never raw errors, request bodies or credentials.
import fs from "node:fs/promises";
import {constants} from "node:fs";
import path from "node:path";
import {randomUUID} from "node:crypto";
const targets=new Set(["core","config","geo","files","webplaces","system"]);
const actions=new Set(["backup","restore","transfer","package"]);
const results=new Set(["start","completed","failed","deferred"]);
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
  async function replay(correlation){
    const names=await fs.readdir(directory).catch(e=>{if(e.code==="ENOENT")return [];throw e;});
    for(const name of names.filter(n=>/^[0-9a-f-]{36}-(backup|restore|transfer|package)-(start|completed|failed|deferred)\.json$/.test(n)&&(!correlation||n.startsWith(correlation+"-"))).sort()){
      const file=path.join(directory,name),handle=await fs.open(file,constants.O_RDONLY|constants.O_NOFOLLOW);
      try{const r=JSON.parse(await handle.readFile("utf8"));
        if(!targets.has(r.target_role)||!actions.has(r.action)||!results.has(r.result))throw Error("Ungültiger Audit-Datensatz");
        await insert(r);
      }finally{await handle.close();}
    }
  }
  async function event({id,action,target,actor,result}){
    if(!/^[0-9a-f-]{36}$/.test(id)||!actions.has(action)||!targets.has(target)||!results.has(result))throw Error("Ungültiges Audit-Ereignis");
    const record={correlation_id:id,action,target_role:target,actor_id:String(actor??"scheduler").slice(0,128),result,recorded_at:now()};
    await write(record);
    // Config may be unavailable or deliberately paused. Keep the protected
    // record; retry from next audit or explicitly after successful restore.
    await replay(id).catch(()=>{});
  }
  return {event,replay,newId:randomUUID};
}
