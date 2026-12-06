// One authoritative role policy for all server-side authorization checks.
import {randomUUID} from "node:crypto";
import {roleApps} from "../utils/roleApps.mjs";
import {canonicalRoleId} from "../utils/protocolTaskRules.mjs";
const STAFF_ROLE_IDS=new Set(["ADMIN","LTSTB","LTSTBSTV","S1","S2","S3","S4","S5","S6","EL","MS"]);
import {withConfigDbClient,configTransaction} from "../db/runtime.mjs";
import {cachedRequestData,invalidateRequestData} from "../utils/requestDataCache.mjs";
const cacheKey="config.roles";
const fail=(message,status)=>Object.assign(Error(message),{status});
const unavailable=error=>Object.assign(Error("Rollenrichtlinie nicht verfügbar",{cause:error}),{code:"EINFO_DATABASE_UNAVAILABLE",status:503});

export function createConfigRoles({read=withConfigDbClient,transaction=configTransaction}={}){
  async function load(client){
    const rows=(await client.query({name:"config-role-permissions-v2",text:`SELECT r.id,r.label,
      COALESCE(p.apps,'{}'::jsonb) AS apps,r.passive_display AS "passiveDisplay" FROM public.roles r
      LEFT JOIN (SELECT role_id,jsonb_object_agg(app,permission) AS apps
        FROM public.role_app_permissions GROUP BY role_id) p ON p.role_id=r.id
      ORDER BY r.sort_order`})).rows;
    if(!rows.some(r=>r.id==="Admin"))throw unavailable();
    return rows;
  }
  async function get(){try{return await cachedRequestData(cacheKey,()=>read(load));}catch(error){throw unavailable(error);}}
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
      const apps=roleApps(r),passiveDisplay=r?.passiveDisplay===true;
      if(r?.passiveDisplay!==undefined&&typeof r.passiveDisplay!=="boolean")throw fail("Ungültige Anzeige-Einstellung",400);
      // Ohne Inaktivitäts-Abmeldung nur für reine Anzeige-Rollen: kein Admin, kein Schreibrecht.
      // Stabsrollen haben implizite Rechte (Bestätigen, Stab starten, Abschluss) und
      // bestimmen die Anwesenheit – sie dürfen keine Anzeige-Rolle sein.
      if(passiveDisplay&&(STAFF_ROLE_IDS.has(canonicalRoleId(id))||Object.values(apps).some(level=>level==="edit")))
        throw fail("Anzeige-Rolle "+id.trim()+" darf keine Stabsrolle sein und keine Schreibrechte haben",400);
      return {id:id.trim(),label,apps,passiveDisplay};
    });
    try{const result=await transaction(async client=>{
      await client.query("SELECT pg_advisory_xact_lock(71364,1)");
      const previous=await load(client);
      if(!roles.some(r=>r.id==="Admin"))roles.unshift(previous.find(r=>r.id==="Admin"));
      await client.query("DELETE FROM public.roles WHERE NOT(id=ANY($1::text[]))",[roles.map(r=>r.id)]);
      // Move existing order outside the destination range before reordering.
      await client.query("UPDATE public.roles SET sort_order=-sort_order-1");
      await client.query(`INSERT INTO public.roles(id,label,sort_order,passive_display)
        SELECT id,label,position,passive FROM jsonb_to_recordset($1::jsonb) AS x(id text,label text,position integer,passive boolean)
        ON CONFLICT(id) DO UPDATE SET label=EXCLUDED.label,sort_order=EXCLUDED.sort_order,passive_display=EXCLUDED.passive_display`,
        [JSON.stringify(roles.map(({id,label,passiveDisplay},position)=>({id,label,position,passive:!!passiveDisplay})))]);
      await client.query("DELETE FROM public.role_app_permissions WHERE role_id=ANY($1::text[])",[roles.map(r=>r.id)]);
      await client.query(`INSERT INTO public.role_app_permissions(role_id,app,permission)
        SELECT role_id,app,permission FROM jsonb_to_recordset($1::jsonb) AS x(role_id text,app text,permission text)`,
        [JSON.stringify(roles.flatMap(role=>Object.entries(role.apps).map(([app,permission])=>({role_id:role.id,app,permission}))))]);
      await client.query(`INSERT INTO public.system_audit(actor_id,action,target_role,result,correlation_id,metadata)
        VALUES($1,'role-policy.update','config','completed',$2,$3::jsonb)`,[actor,randomUUID(),JSON.stringify({roleIds:roles.map(r=>r.id),
          passiveDisplayRoleIds:roles.filter(r=>r.passiveDisplay).map(r=>r.id)})]);
      return load(client);
    });invalidateRequestData(cacheKey);return result;}catch(error){
      if(error?.code==="23503")throw fail("Rolle wird noch verwendet",409);
      if(error?.status===400)throw error;
      throw unavailable(error);
    }
  }
  return Object.freeze({get,save});
}
export const configRoles=createConfigRoles();
