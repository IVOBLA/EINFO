import {normalizeOperationalStart,insertOperationalStart} from "./operationalScenarios.mjs";
import {registerOperationalTemplatesInTransaction} from "./operationalUnitTemplates.mjs";
import {operationalActorId} from "../utils/operationalActorId.mjs";
// AP6 coordinator for the SQL domain only. Enable at HTTP cutover, never
// alongside legacy file authorities. Archive is durable before row deletion;
// a transaction failure may retain an extra archive, never discard evidence.
import fs from "node:fs/promises";
import {constants,createReadStream,createWriteStream} from "node:fs";
import {pipeline} from "node:stream/promises";
import {Transform} from "node:stream";
import path from "node:path";
import {randomUUID,createHash} from "node:crypto";
import archiver from "archiver";
import {execFile} from "node:child_process";
import {promisify} from "node:util";
const run=promisify(execFile);
const fail=(message,status=400)=>Object.assign(new Error(message),{status});
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const sha256=/^[0-9a-f]{64}$/;
const hash=value=>createHash("sha256").update(value).digest("hex");
// Child-before-parent deletion. The snapshot also contains the singleton
// and installed board columns, which are not deleted.
export const OPERATIVE_TABLES=Object.freeze([
  "attachment_backup_pins","attachment_backup_sets","attachment_references",
  "einfo_etb_candidates","einfo_etb","task_protocol_links","task_history","tasks",
  "protocol_edit_locks","protocol_actions","protocol_recipients","protocol_print_history","protocol_history","protocol_entries",
  "vehicle_positions","unit_assignments","group_status","unit_status",
  "incident_assignments","incident_sections","incident_history","incidents",
  "staff_assignments","operational_audit","scenario_sequences","scenarios",
]);
const snapshotTables=Object.freeze(["scenario_state","board_columns",...OPERATIVE_TABLES]);
function text(value,label,max=200){
  if(typeof value!=="string"||!value.trim()||value.includes("\0")||value.length>max)throw fail(label+" ungültig");
  return value;
}
async function syncDir(dir){
  if(process.platform==="win32")return;
  const h=await fs.open(dir,constants.O_RDONLY);try{await h.sync();}finally{await h.close();}
}
async function checkedDir(dir,privateDir=false){
  const s=await fs.lstat(dir);
  if(!s.isDirectory()||s.isSymbolicLink()||(privateDir&&process.platform!=="win32"&&(s.mode&0o077)!==0))
    throw fail("Unsicheres Archivverzeichnis",503);
}
async function shaFile(file){
  const h=createHash("sha256");for await(const chunk of createReadStream(file))h.update(chunk);return h.digest("hex");
}
// Verify the ZIP structure and CRC of every entry before deleting any Core rows.
// unzip is an existing full-install prerequisite; absence/failure is fail-closed.
export async function validateOperationalArchive(file){
  try{await run("unzip",["-tqq",file],{timeout:300000,maxBuffer:65536});}
  catch(cause){throw Object.assign(fail("Core-Archiv konnte nicht vollständig geprüft werden",503),{cause});}
}
async function writeJson(file,obj){
  const h=await fs.open(file,"wx",0o600);
  try{await h.writeFile(JSON.stringify(obj,null,2)+"\n");await h.sync();}finally{await h.close();}
}
async function copyReference(dataDir,stage,row){
  if(!uuid.test(row.id)||!sha256.test(row.sha256)||!/^operational-payloads\/[0-9a-f-]{36}$/.test(row.storage_key)||
    !uuid.test(row.storage_key.split("/")[1])||!Number.isSafeInteger(Number(row.version))||Number(row.version)<1||
    !Number.isSafeInteger(Number(row.byte_count))||Number(row.byte_count)<0||!["published","delete_pending"].includes(row.state))throw fail("Ungültige oder unveröffentlichte Dateireferenz im Archiv",503);
  const name=row.version+"-"+row.id;
  await checkedDir(path.join(dataDir,"operational-payloads"),true);
  await checkedDir(path.join(dataDir,row.storage_key),true);
  const h=await fs.open(path.join(dataDir,row.storage_key,name),constants.O_RDONLY|(constants.O_NOFOLLOW??0));
  const destination=path.join(stage,"payloads",row.id);
  const digest=createHash("sha256");let bytes=0;
  const pass=new Transform({transform(chunk,_enc,cb){bytes+=chunk.length;digest.update(chunk);cb(null,chunk);}});
  try{
    if(!(await h.stat()).isFile())throw fail("Archivdatei fehlt",503);
    await pipeline(h.createReadStream({autoClose:false}),pass,createWriteStream(destination,{flags:"wx",mode:0o600}));
    if(bytes!==Number(row.byte_count)||digest.digest("hex")!==row.sha256)throw fail("Archivdatei beschädigt",503);
  }finally{await h.close();}
}
async function publishArchive(client,dataDir,requestId){
  const parent=path.join(dataDir,"archive"),root=path.join(parent,"operational-core");
  await fs.mkdir(parent,{recursive:true,mode:0o700});await checkedDir(parent);
  await fs.mkdir(root,{recursive:true,mode:0o700});await checkedDir(root,true);
  const stage=await fs.mkdtemp(path.join(root,".stage-"));
  const archiveName="core-"+randomUUID()+".zip",part=path.join(root,archiveName+".part"),published=path.join(root,archiveName);
  let partCreated=false;
  try{
    await fs.mkdir(path.join(stage,"tables"),{mode:0o700});
    await fs.mkdir(path.join(stage,"payloads"),{mode:0o700});
    const marker=(await client.query("SELECT logical_role,installation_id,architecture_version,schema_version FROM einfo_meta.database_identity WHERE singleton")).rows[0];
    if(marker?.logical_role!=="core")throw fail("Falsche Archivdatenbank",503);
    const counts={},files={};
    // Fixed table allowlist, stable row order and bounded pages. The caller
    // holds state/table locks, so OFFSET pages cannot shift during export.
    for(const table of snapshotTables){
      const relative="tables/"+table+".jsonl";
      const h=await fs.open(path.join(stage,relative),"wx",0o600);
      const digest=createHash("sha256");let bytes=0,offset=0;
      try{
        for(;;){
          const rows=(await client.query(`SELECT row_to_json(t)::text AS json FROM public.${table} t ORDER BY t.ctid LIMIT 500 OFFSET $1`,[offset])).rows;
          for(const {json} of rows){
            const line=Buffer.from(json+"\n");
            await h.writeFile(line);digest.update(line);bytes+=line.length;
          }
          offset+=rows.length;
          if(rows.length<500)break;
        }
        await h.sync();
      }finally{await h.close();}
      counts[table]=offset;files[relative]={bytes,sha256:digest.digest("hex")};
    }
    // Preserve published and logically deleted versions; deletion does not unlink bytes.
    for(const row of (await client.query("SELECT * FROM public.attachment_references ORDER BY id")).rows){
      await copyReference(dataDir,stage,row);
      files["payloads/"+row.id]={bytes:Number(row.byte_count),sha256:row.sha256};
    }
    await writeJson(path.join(stage,"manifest.json"),{format:"einfo-core-archive-v2",requestId,createdAt:new Date().toISOString(),marker,rowCounts:counts,files});
    const out=await fs.open(part,"wx",0o600);partCreated=true;await out.close();
    const zip=archiver("zip",{zlib:{level:1}});
    zip.on("warning",error=>zip.destroy(error));
    const result=pipeline(zip,createWriteStream(part,{flags:"w",mode:0o600}));
    zip.directory(stage,false);
    await Promise.all([zip.finalize(),result]);
    const file=await fs.open(part,"r+");try{await file.sync();}finally{await file.close();}
    const size=(await fs.stat(part)).size;
    if(!Number.isSafeInteger(size)||size<=0)throw fail("Leeres Archiv",503);
    await validateOperationalArchive(part);
    const digest=await shaFile(part);
    // Exclusive publication. Keep a complete archive even if COMMIT fails.
    await fs.link(part,published);await syncDir(root);
    if(await shaFile(published)!==digest)throw fail("Archivprüfung fehlgeschlagen",503);
    return {archive_name:archiveName,archive_sha256:digest,archive_bytes:size,row_counts:counts};
  }finally{
    if(partCreated)await fs.unlink(part).catch(()=>{});
    await fs.rm(stage,{recursive:true,force:true}).catch(()=>{});
  }
}
export function createOperationalInitialSetup({dataDir,transaction}){
  if(!path.isAbsolute(dataDir)||typeof transaction!=="function")throw new TypeError("Core archive configuration required");
  async function reset({requestId,expectedScope,newWorkspace,actor,start=null,templates=[]}){
    if(!uuid.test(requestId||""))throw fail("Initialsetup-Auftrags-ID ungültig");
    if(!expectedScope||!Object.hasOwn(expectedScope,"id")||!Object.hasOwn(expectedScope,"generation"))throw fail("Erwarteter Arbeitsbereich fehlt");
    const oldId=expectedScope.id===null?null:text(expectedScope.id,"Arbeitsbereich-ID");
    const oldGen=expectedScope.generation;
    if(oldGen!==null&&!uuid.test(oldGen||""))throw fail("Startgeneration ungültig");
    const id=text(newWorkspace?.id,"Neuer Arbeitsbereich"),title=text(newWorkspace?.title,"Titel",1000),stab=text(newWorkspace?.stab,"Dienststelle");
    const actorId=text(operationalActorId(actor?.id),"Benutzer-ID"),actorLabel=text(actor?.label,"Benutzername");
    // Same receipt format for normal reset; archive-and-start binds the entire
    // start command, including generation and authorizing roles, to the request.
    const command=start===null?null:normalizeOperationalStart({...start,id,title,stab,actor});
    const digest=hash(JSON.stringify({oldId,oldGen,id,title,stab,actorId,actorLabel,...(command?{start:command}:{} )}));
    return transaction(async client=>{
      const current=(await client.query("SELECT active,scenario_id,generation FROM public.scenario_state WHERE singleton FOR UPDATE")).rows[0];
      if(!current)throw fail("Stabsstatus fehlt",503);
      const previous=(await client.query("SELECT * FROM public.initialsetup_history WHERE request_id=$1",[requestId])).rows[0];
      if(previous){
        if(previous.request_digest!==digest||current.scenario_id!==id||previous.new_generation!==(command?.generation??null)||current.generation!==(command?.generation??null))throw fail("Abweichender oder veralteter Initialsetup-Auftrag",409);
        if(!/^core-[0-9a-f-]{36}\.zip$/.test(previous.archive_name))throw fail("Archivbeleg ungültig",503);
        const dir=path.join(dataDir,"archive","operational-core");
        await checkedDir(path.join(dataDir,"archive"));await checkedDir(dir,true);
        const archive=path.join(dir,previous.archive_name),stat=await fs.lstat(archive);
        if(!stat.isFile()||stat.isSymbolicLink()||stat.size!==Number(previous.archive_bytes)||await shaFile(archive)!==previous.archive_sha256)
          throw fail("Initialsetup-Archiv nicht verfügbar oder beschädigt",503);
        return {...previous,replayed:true,...(command?{active:current.active,generation:current.generation}:{})};
      }
      if(current.active)throw fail("Initialsetup während Stabsarbeit gesperrt",409);
      if(current.scenario_id!==oldId||current.generation!==oldGen)throw fail("Arbeitsbereich inzwischen geändert",409);
      // Defense in depth until all domain writers share the lifecycle lock.
      // No table DML lock is taken while the Stab is active.
      await client.query("LOCK TABLE "+[...OPERATIVE_TABLES].sort().map(t=>"public."+t).join(",")+" IN SHARE ROW EXCLUSIVE MODE");
      if((await client.query("SELECT 1 FROM public.attachment_backup_sets WHERE expires_at>clock_timestamp() LIMIT 1")).rowCount)throw fail("Laufende Dateisicherung verhindern Initialsetup",409);
      if((await client.query("SELECT 1 FROM public.scenarios WHERE id=$1 UNION ALL SELECT 1 FROM public.initialsetup_history WHERE previous_scenario_id=$1 OR new_scenario_id=$1 UNION ALL SELECT 1 FROM public.archived_scope_ids WHERE kind='scenario' AND value=$1",[id])).rowCount)throw fail("Arbeitsbereich-ID bereits vergeben",409);
      if(command&&(await client.query("SELECT 1 FROM public.operational_audit WHERE entity_type='scenario' AND action='start' AND correlation_id=$1 UNION ALL SELECT 1 FROM public.initialsetup_history WHERE previous_generation=$1 OR new_generation=$1 UNION ALL SELECT 1 FROM public.archived_scope_ids WHERE kind='generation' AND value=$1::uuid::text",[command.generation])).rowCount)
        throw fail("Startgeneration bereits vergeben",409);
      const archive=await publishArchive(client,dataDir,requestId);
      // Reserve every archived scenario, not merely the current scope. These
      // reservations survive row deletion and are committed with the receipt.
      await client.query(`INSERT INTO public.archived_scope_ids(kind,value)
        SELECT 'scenario',id FROM public.scenarios
        UNION SELECT 'generation',correlation_id::text FROM public.operational_audit
          WHERE entity_type='scenario' AND action='start' AND correlation_id IS NOT NULL
        ON CONFLICT DO NOTHING`);
      await client.query("UPDATE public.scenario_state SET scenario_id=NULL,active=false,generation=NULL,changed_at=clock_timestamp() WHERE singleton");
      for(const table of OPERATIVE_TABLES)await client.query("DELETE FROM public."+table);
      if(command){
        // The archived old workspace, new active scenario, ETB start row,
        // numbering and reset receipt form one Core commit. No active period
        // without its ETB start, nor separate file publication.
        await insertOperationalStart(client,command);
      }else{
        await client.query("INSERT INTO public.scenarios(id,title,stab,exercise,status) VALUES($1,$2,$3,false,'planned')",[id,title,stab]);
        await client.query("INSERT INTO public.scenario_sequences(scenario_id) VALUES($1)",[id]);
        await client.query("UPDATE public.scenario_state SET scenario_id=$1,changed_at=clock_timestamp() WHERE singleton",[id]);
      }
      await registerOperationalTemplatesInTransaction(client,id,templates,actor);
      const receipt=(await client.query(`INSERT INTO public.initialsetup_history(request_id,previous_scenario_id,previous_generation,new_scenario_id,
        actor_id,actor_label,archive_name,archive_sha256,archive_bytes,row_counts,request_digest,new_generation)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11,$12) RETURNING *`,
        [requestId,oldId,oldGen,id,actorId,actorLabel,archive.archive_name,archive.archive_sha256,archive.archive_bytes,JSON.stringify(archive.row_counts),digest,command?.generation??null])).rows[0];
      return {...receipt,replayed:false,...(command?{active:true,generation:command.generation}:{})};
    });
  }
  async function resetAndStart(input){
    if(!input?.start)throw fail("Stabsstart-Auftrag fehlt");
    return reset(input);
  }
  return Object.freeze({reset,resetAndStart});
}
