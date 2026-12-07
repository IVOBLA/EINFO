// Validate payload references from the isolated restored database BEFORE
// publishing its name. The dump is not allowed to dictate arbitrary paths.
import fs from "node:fs/promises";
import {constants,createReadStream} from "node:fs";
import {createHash,randomBytes} from "node:crypto";
import path from "node:path";
import readline from "node:readline";

const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const error=()=>Object.assign(new Error("Rücksicherung abgebrochen: Referenzierte Dateien fehlen oder ihre Prüfsumme stimmt nicht. Zuerst die passende Dateisicherung bereitstellen."),{status:409});
export function payloadValidationQueries(role){
  if(role==="config")return ["SELECT json_build_object('id',payload_id,'bytes',byte_count::text,'sha256',sha256)::text AS ref FROM public.file_metadata WHERE NOT is_folder AND attributes->'coreMail' IS DISTINCT FROM 'true'::jsonb ORDER BY payload_id"];
  if(role==="core")return [
    "SELECT json_build_object('id',id,'key',storage_key,'version',version::text,'bytes',byte_count::text,'sha256',sha256)::text AS ref FROM public.attachment_references WHERE state IN ('published','delete_pending') OR EXISTS (SELECT 1 FROM public.attachment_backup_pins p WHERE p.attachment_id=attachment_references.id) ORDER BY id",
    "SELECT json_build_object('kind','archive','id',substring(archive_name from 6 for 36),'name',archive_name,'bytes',archive_bytes::text,'sha256',archive_sha256)::text AS ref FROM public.initialsetup_history ORDER BY archive_name",
    "SELECT json_build_object('kind','archive','id',substring(archive_name from 6 for 36),'name',archive_name,'bytes',archive_bytes::text,'sha256',archive_sha256)::text AS ref FROM public.manual_archive_history ORDER BY archive_name",
  ];
  return [];
}
export function payloadValidationCommand(role){
  const queries=payloadValidationQueries(role);
  if(!queries.length)return null;
  const marker="EINFO_FILES_"+randomBytes(16).toString("hex");
  // Technical UUIDs, lengths and hashes only, never user file names or data.
  return {marker,sql:"\nSELECT '"+marker+"_BEGIN';\n"+queries.join(";\n")+";\nSELECT '"+marker+"_END';\n"};
}
function referencePath(dataDir,role,ref){
  if(!ref||!uuid.test(ref.id)||typeof ref.bytes!=="string"||!/^(0|[1-9][0-9]*)$/.test(ref.bytes)||
    !Number.isSafeInteger(Number(ref.bytes))||!/^[a-f0-9]{64}$/.test(ref.sha256))throw error();
  if(role==="core"&&ref.kind==="archive"){
    if(ref.name!=="core-"+ref.id+".zip")throw error();
    return {dirs:[path.join(dataDir,"archive"),path.join(dataDir,"archive","operational-core")],name:ref.name};
  }
  if(role==="config")return {dirs:[path.join(dataDir,"files"),path.join(dataDir,"files",".objects")],name:ref.id};
  if(role!=="core"||typeof ref.key!=="string"||!ref.key.startsWith("operational-payloads/")||
    !uuid.test(ref.key.slice("operational-payloads/".length))||
    typeof ref.version!=="string"||!/^[1-9][0-9]*$/.test(ref.version)||!Number.isSafeInteger(Number(ref.version)))throw error();
  return {dirs:[path.join(dataDir,"operational-payloads"),path.join(dataDir,ref.key)],name:ref.version+"-"+ref.id};
}
async function verifyReference(dataDir,role,ref){
  let handle;
  try{
    const {dirs,name}=referencePath(dataDir,role,ref);
    for(const dir of dirs){
      const st=await fs.lstat(dir);
      if(!st.isDirectory()||st.isSymbolicLink())throw error();
    }
    const file=path.join(dirs.at(-1),name);
    if(!(await fs.lstat(file)).isFile())throw error();
    handle=await fs.open(file,constants.O_RDONLY|(constants.O_NOFOLLOW||0)|(constants.O_NONBLOCK||0));
    const st=await handle.stat();
    if(!st.isFile()||st.size!==Number(ref.bytes))throw error();
    const hash=createHash("sha256"),buf=Buffer.allocUnsafe(65536);
    let size=0;
    for(;;){
      const {bytesRead}=await handle.read(buf,0,buf.length,size);
      if(!bytesRead)break;
      size+=bytesRead;if(size>st.size)throw error();
      hash.update(buf.subarray(0,bytesRead));
    }
    if(size!==st.size||hash.digest("hex")!==ref.sha256)throw error();
  }catch{throw error();}finally{await handle?.close().catch(()=>{});}
}
export async function verifyPayloadRows({dataDir,role,rows}){
  for(const row of rows){
    if(typeof row.ref!=="string"||row.ref.length>2048)throw error();
    await verifyReference(dataDir,role,JSON.parse(row.ref));
  }
}
// Yield only bounded, parsed technical rows after the generated marker.
// The consumer may be the web process on the other side of a privilege boundary.
export async function* readPayloadManifest({file,marker}){
  let begin=false,end=false;
  const input=createReadStream(file);
  const lines=readline.createInterface({input,crlfDelay:Infinity});
  try{
    for await(const line of lines){
      if(line===marker+"_BEGIN"){if(begin||end)throw error();begin=true;continue;}
      if(line===marker+"_END"){if(!begin||end)throw error();end=true;continue;}
      if(!begin||end)continue;
      if(line.length>2048)throw error();
      JSON.parse(line); // reject malformed data before sending a batch
      yield {ref:line};
    }
    if(!begin||!end)throw error();
  }catch{throw error();}finally{lines.close();input.destroy();}
}

export async function verifyPayloadManifest({dataDir,role,file,marker}){
  for await(const row of readPayloadManifest({file,marker}))await verifyPayloadRows({dataDir,role,rows:[row]});
}
