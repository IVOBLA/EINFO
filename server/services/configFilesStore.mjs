// File ACL and logical names are exclusively Config state. The caller prepares
// immutable payloads before publishing their references; a failed or ambiguous
// DB commit must never delete bytes possibly referenced by a committed row.
import {configTransaction} from "../db/runtime.mjs";
import {isDeepStrictEqual} from "node:util";
import {randomUUID} from "node:crypto";
const unavailable=cause=>Object.assign(Error("Dateimetadaten in der Config-Datenbank nicht verfügbar",{cause}),{status:503});
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
function valid(key,value){
  return typeof key==="string"&&key.length>0&&Buffer.byteLength(key)<=2000&&typeof value?.folder==="boolean"&&uuid.test(value.id)&&typeof value.at==="string"&&Number.isFinite(Date.parse(value.at))&&
    (value.folder?value.payloadId===null&&value.bytes===0&&value.sha256==="0".repeat(64):
      uuid.test(value.payloadId)&&Number.isSafeInteger(value.bytes)&&value.bytes>=0&&/^[a-f0-9]{64}$/.test(value.sha256));
}
function decode(row){
  const value={...row.attributes,id:row.id,folder:row.is_folder,payloadId:row.payload_id,bytes:Number(row.byte_count),sha256:row.sha256};
  if(!valid(row.storage_key,value))throw unavailable();
  return value;
}
export function createConfigFilesStore({transaction=configTransaction}={}){
  async function withSnapshot(fn,{actor,action}={}){
    try{return await transaction(async client=>{
      // All file operations see one committed snapshot. A competing process
      // cannot interleave a permission check and publication/removal.
      await client.query("SELECT pg_advisory_xact_lock(71363,71367)");
      const rows=(await client.query("SELECT id,storage_key,attributes,is_folder,payload_id,byte_count,sha256 FROM public.file_metadata")).rows;
      const before=Object.fromEntries(rows.map(row=>[row.storage_key,decode(row)]));
      const state=Object.assign(Object.create(null),structuredClone(before));
      const result=await fn(state);
      const ids=new Set(Object.values(state).map(x=>x.id)),changes=[],removed=[],upserts=[];
      if(ids.size!==Object.keys(state).length)throw unavailable();
      for(const [key,old] of Object.entries(before)){
        if(!ids.has(old.id)){
          removed.push(old.id);changes.push({id:old.id,operation:"remove"});
        }
      }
      // Rename/move preserve ID. New logical names never overwrite a different
      // reference; the unique storage_key constraint is the final guard.
      const oldById=new Map(Object.entries(before).map(([key,m])=>[m.id,{key,m}]));
      for(const [key,value] of Object.entries(state)){
        if(!valid(key,value)||!uuid.test(value.id))throw unavailable();
        const old=oldById.get(value.id);
        if(old?.key===key&&isDeepStrictEqual(old.m,value))continue;
        const {id,folder,payloadId,bytes,sha256,...attrs}=value;
        if(old&&(old.m.payloadId!==payloadId||old.m.bytes!==bytes||old.m.sha256!==sha256||old.m.folder!==folder))throw unavailable();
        changes.push({id,operation:old?(old.key===key?"update":"move"):"create"});
        const name=key.split("/").at(-1);
        const owner=/^[1-9][0-9]*$/.test(String(attrs.byId))?String(attrs.byId):null;
        upserts.push({id,storage_key:key,original_name:name,sha256,byte_count:bytes,owner_id:owner,payload_id:payloadId,attributes:attrs,is_folder:folder});
      }
      if(removed.length)await client.query("DELETE FROM public.file_metadata WHERE id=ANY($1::uuid[])",[removed]);
      if(upserts.length)await client.query(`INSERT INTO public.file_metadata(id,storage_key,original_name,sha256,byte_count,owner_id,payload_id,attributes,is_folder)
        SELECT id,storage_key,original_name,sha256,byte_count,owner_id,payload_id,attributes,is_folder
        FROM jsonb_to_recordset($1::jsonb) AS x(id uuid,storage_key text,original_name text,sha256 text,byte_count bigint,owner_id bigint,payload_id uuid,attributes jsonb,is_folder boolean)
        ON CONFLICT(id) DO UPDATE SET storage_key=EXCLUDED.storage_key,original_name=EXCLUDED.original_name,attributes=EXCLUDED.attributes`,
        [JSON.stringify(upserts)]);
      if(changes.length){
        const actorId=String(actor?.id??actor?.username??"");
        if(!actorId||actorId.length>200||actorId.includes("\0"))throw Object.assign(Error("Benutzer-ID fehlt"),{status:401});
        await client.query(`INSERT INTO public.system_audit(actor_id,action,target_role,result,correlation_id,metadata)
          VALUES($1,$2,'files','completed',$3,$4::jsonb)`,[actorId,"files."+action,randomUUID(),JSON.stringify({changes})]);
      }
      return {result,state};
    });}catch(e){if(Number.isInteger(e.status)&&e.status>=400&&e.status<500)throw e;throw unavailable(e);}
  }
  return {withSnapshot};
}
