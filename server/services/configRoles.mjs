// One authoritative role policy for all server-side authorization checks.
import {randomUUID} from "node:crypto";
import {roleApps} from "../utils/roleApps.mjs";
import {withConfigDbClient,configTransaction} from "../db/runtime.mjs";
const fail=(message,status)=>Object.assign(Error(message),{status});
const unavailable=error=>Object.assign(Error("Rollenrichtlinie nicht verfügbar",{cause:error}),{code:"EINFO_DATABASE_UNAVAILABLE",status:503});

export function createConfigRoles({read=withConfigDbClient,transaction=configTransaction}={}){
  async function load(client){
    const rows=(await client.query(`SELECT r.id,r.label,
      COALESCE((SELECT jsonb_object_agg(p.app,p.permission) FROM public.role_app_permissions p
      WHERE p.role_id=r.id),'{}'::jsonb) AS apps FROM public.roles r ORDER BY r.sort_order`)).rows;
    if(!rows.some(r=>r.id==="Admin"))throw unavailable();
    return rows;
  }
  async function get(){try{return await read(load);}catch(error){throw unavailable(error);}}
  async function save(input,actor){
    if(Number.isSafeInteger(actor)&&actor>0)actor=String(actor);
    if(typeof actor!=="string"||!actor.trim()||actor.length>200)throw fail("Benutzer-ID fehlt",401);
    if(!Array.isArray(input)||input.length>100)throw fail("Ungültige Rollenliste",400);
    const ids=new Set(),roles=input.map(raw=>{
      const r=typeof raw==="string"?{id:raw,label:raw}:raw;
      const id=r?.id??r?.label,label=r?.label??id;
      if(typeof id!=="string"||!id.trim()||id.length>100||id.includes("\0")||
         typeof label!=="string"||!label.trim()||label.length>200||label.includes("\0")||
         ids.has(id.trim().toUpperCase())||(id.trim().toUpperCase()==="ADMIN"&&id.trim()!=="Admin"))
        throw fail("Ungültige oder doppelte Rolle",400);
      ids.add(id.trim().toUpperCase());
      return {id:id.trim(),label,apps:roleApps(r)};
    });
    try{return await transaction(async client=>{
      await client.query("SELECT pg_advisory_xact_lock(71364,1)");
      const previous=await load(client);
      if(!roles.some(r=>r.id==="Admin"))roles.unshift(previous.find(r=>r.id==="Admin"));
      await client.query("DELETE FROM public.roles WHERE NOT(id=ANY($1::text[]))",[roles.map(r=>r.id)]);
      // Move existing order outside the destination range before reordering.
      await client.query("UPDATE public.roles SET sort_order=-sort_order-1");
      for(const [position,role] of roles.entries()){
        await client.query(`INSERT INTO public.roles(id,label,sort_order) VALUES($1,$2,$3)
          ON CONFLICT(id) DO UPDATE SET label=EXCLUDED.label,sort_order=EXCLUDED.sort_order`,[role.id,role.label,position]);
        await client.query("DELETE FROM public.role_app_permissions WHERE role_id=$1",[role.id]);
        for(const [app,level] of Object.entries(role.apps))await client.query(
          "INSERT INTO public.role_app_permissions(role_id,app,permission) VALUES($1,$2,$3)",[role.id,app,level]);
      }
      await client.query(`INSERT INTO public.system_audit(actor_id,action,target_role,result,correlation_id,metadata)
        VALUES($1,'role-policy.update','config','completed',$2,$3::jsonb)`,[actor,randomUUID(),JSON.stringify({roleIds:roles.map(r=>r.id)})]);
      return load(client);
    });}catch(error){
      if(error?.code==="23503")throw fail("Rolle wird noch verwendet",409);
      if(error?.status===400)throw error;
      throw unavailable(error);
    }
  }
  return Object.freeze({get,save});
}
export const configRoles=createConfigRoles();
