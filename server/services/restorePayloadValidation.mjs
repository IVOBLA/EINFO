// Validate payload references from the isolated restored database BEFORE
// publishing its name. The dump is not allowed to dictate arbitrary paths.
import fs from "node:fs/promises";
import {constants,createReadStream} from "node:fs";
import {createHash,randomBytes} from "node:crypto";
import path from "node:path";
import readline from "node:readline";

const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const error=()=>Object.assign(new Error("Rücksicherung abgebrochen: Referenzierte Dateien fehlen oder ihre Prüfsumme stimmt nicht. Zuerst die passende Dateisicherung bereitstellen."),{status:409});
export function payloadValidationCommand(role){
  if(!["config","core"].includes(role))return null;
  const marker="EINFO_FILES_"+randomBytes(16).toString("hex");
  // Emit only technical UUIDs, lengths and hashes; never file names, contents
  // or user data. JSON output is a bounded line-oriented manifest.
  const query=role==="config"
    ? "SELECT json_build_object('id',payload_id,'bytes',byte_count::text,'sha256',sha256)::text FROM public.file_metadata WHERE NOT is_folder ORDER BY payload_id"
    : "SELECT json_build_object('id',id,'key',storage_key,'version',version::text,'bytes',byte_count::text,'sha256',sha256)::text FROM public.attachment_references WHERE state IN ('published','delete_pending') OR EXISTS (SELECT 1 FROM public.attachment_backup_pins p WHERE p.attachment_id=attachment_references.id) ORDER BY id";
  return {marker,sql:"\nSELECT '"+marker+"_BEGIN';\n"+query+";\nSELECT '"+marker+"_END';\n"};
}
function referencePath(dataDir,role,ref){
  if(!ref||!uuid.test(ref.id)||typeof ref.bytes!=="string"||!/^(0|[1-9][0-9]*)$/.test(ref.bytes)||
    !Number.isSafeInteger(Number(ref.bytes))||!/^[a-f0-9]{64}$/.test(ref.sha256))throw error();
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
export async function verifyPayloadManifest({dataDir,role,file,marker}){
  let begin=false,end=false;
  const input=createReadStream(file);
  const lines=readline.createInterface({input,crlfDelay:Infinity});
  try{
    for await(const line of lines){
      if(line===marker+"_BEGIN"){if(begin||end)throw error();begin=true;continue;}
      if(line===marker+"_END"){if(!begin||end)throw error();end=true;continue;}
      if(!begin||end)continue;
      if(line.length>2048)throw error();
      await verifyReference(dataDir,role,JSON.parse(line));
    }
    if(!begin||!end)throw error();
  }catch{throw error();}finally{lines.close();input.destroy();}
}
