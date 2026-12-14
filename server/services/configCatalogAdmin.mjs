// Authoritative Config catalogs. Explicit allowlist, optimistic version token,
// common lock with automatic incident-type learning, and transactional audit.
import {createHash,randomUUID} from "node:crypto";
import {withConfigDbClient,configTransaction} from "../db/runtime.mjs";
import {loadCatalogItems as load} from "./configCatalogRepository.mjs";
import {cachedRequestData,invalidateRequestData} from "../utils/requestDataCache.mjs";
const invalid=(message,status=400)=>Object.assign(Error(message),{status});
const unavailable=cause=>Object.assign(Error("Stammdaten nicht verfügbar"),{cause,status:503,code:"EINFO_DATABASE_UNAVAILABLE"});
const names=new Set(["incidentTypes","disasterCategories","groupLocations","weatherCategories","unitTemplates"]);
const revision=items=>createHash("sha256").update(JSON.stringify(items)).digest("hex");
function name(value,max=500){
  if(typeof value!=="string"||!value.trim()||value.trim().length>max||/[\u0000-\u001f\u007f]/.test(value))throw invalid("Bezeichnung ungültig");
  return value.trim();
}
function catalog(key){if(!names.has(key))throw invalid("Unbekannter Stammdatenkatalog",404);return key;}
export function validateCatalogItems(key,value){
  catalog(key);
  if(!Array.isArray(value)||value.length>500)throw invalid("Ungültige Stammdatenliste (maximal 500 Einträge)");
  const items=value.map(item=>{
    if(key==="unitTemplates"){
      if(!item||typeof item!=="object"||Array.isArray(item)||Object.keys(item).length!==4||
        !Number.isSafeInteger(item.mannschaft)||item.mannschaft<0||item.mannschaft>2147483647)
        throw invalid("Ungültige Mannschaftsstärke");
      const id=name(item.id,200);
      if(Object.hasOwn(Object.prototype,id)||id==="prototype"||!/^[a-zA-Z0-9_ -]+$/.test(id))throw invalid("Fahrzeug-ID: nur Buchstaben, Ziffern, Leerzeichen, Bindestrich und Unterstrich");
      return {id,label:name(item.label),ort:name(item.ort),mannschaft:item.mannschaft};
    }
    if(key!=="groupLocations")return name(item);
    if(!item||typeof item!=="object"||Array.isArray(item)||Object.keys(item).length!==3||
       !Number.isFinite(item.lat)||!Number.isFinite(item.lon)||Math.abs(item.lat)>90||Math.abs(item.lon)>180)
      throw invalid("Ungültiger Gruppenstandort (Breite -90 bis 90, Länge -180 bis 180)");
    return {name:name(item.name),lat:item.lat,lon:item.lon};
  });
  if(key==="disasterCategories"&&items.some(v=>["__stabsbeginn__","unbekannt","stabsbeginn"].includes(v.toLowerCase())))throw invalid("Reservierte Katastrophenkategorie");
  const keys=items.map(item=>(typeof item==="string"?item:key==="unitTemplates"?item.id:item.name).toLowerCase());
  if(new Set(keys).size!==keys.length)throw invalid("Doppelte Bezeichnung");
  return items;
}
export function createConfigCatalogAdmin({read=withConfigDbClient,transaction=configTransaction,beforeUpdate=async()=>{}}={}){
  const state=items=>({items,revision:revision(items)});
  async function get(key){
    catalog(key);
    try{return state(await cachedRequestData("config.catalog."+key,()=>read(client=>load(client,key))));}catch(error){throw unavailable(error);}
  }
  async function update(key,input,actor,{beforeUpdate:check=beforeUpdate}={}){
    catalog(key);
    const next=validateCatalogItems(key,input?.items);
    if(typeof input?.revision!=="string"||!(/^[a-f0-9]{64}$/).test(input.revision))throw invalid("Versionsstand fehlt");
    if(Number.isSafeInteger(actor)&&actor>0)actor=String(actor);
    if(typeof actor!=="string"||!actor.trim()||actor.length>200)throw invalid("Benutzer-ID fehlt",401);
    try{const result=await transaction(async client=>{
      if(key==="incidentTypes")await client.query("SELECT pg_advisory_xact_lock(71362,1)");
      else if(key==="disasterCategories")await client.query("SELECT pg_advisory_xact_lock(71362,3)");
      else if(key==="groupLocations")await client.query("SELECT pg_advisory_xact_lock(71362,2)");
      else await client.query("SELECT pg_advisory_xact_lock(71363,hashtext($1))",[key]);
      const current=await load(client,key);
      if(revision(current)!==input.revision)throw invalid("Stammdaten wurden bereits geändert. Bitte neu laden.",409);
      await check(key,current,next);
      if(key==="unitTemplates"){
        await client.query("DELETE FROM public.unit_templates");
        await client.query(`INSERT INTO public.unit_templates(id,label,organization,crew,sort_order)
          SELECT id,label,ort,mannschaft,position FROM jsonb_to_recordset($1::jsonb)
          AS x(id text,label text,ort text,mannschaft integer,position integer)`,[JSON.stringify(next.map((item,position)=>({...item,position})))]);
      }else if(key==="incidentTypes"){
        await client.query("DELETE FROM public.incident_types");
        await client.query(`INSERT INTO public.incident_types(name,sort_order)
          SELECT name,(position-1)::integer FROM unnest($1::text[]) WITH ORDINALITY AS x(name,position)`,[next]);
      }else if(key==="disasterCategories"){
        await client.query("DELETE FROM public.disaster_categories");
        await client.query(`INSERT INTO public.disaster_categories(name,sort_order)
          SELECT name,(position-1)::integer FROM unnest($1::text[]) WITH ORDINALITY AS x(name,position)`,[next]);
      }else if(key==="groupLocations"){
        await client.query("DELETE FROM public.group_locations");
        await client.query(`INSERT INTO public.group_locations(name,lat,lon)
          SELECT name,lat,lon FROM jsonb_to_recordset($1::jsonb) AS x(name text,lat double precision,lon double precision)`,[JSON.stringify(next)]);
      }else{
        await client.query(`INSERT INTO public.module_settings(module,revision,settings,changed_by) VALUES($1,1,$2::jsonb,$3)
          ON CONFLICT(module) DO UPDATE SET settings=EXCLUDED.settings,revision=module_settings.revision+1,
          changed_at=clock_timestamp(),changed_by=EXCLUDED.changed_by`,[key,JSON.stringify(next),actor]);
      }
      const saved=await load(client,key);
      await client.query(`INSERT INTO public.system_audit(actor_id,action,target_role,result,correlation_id,metadata)
        VALUES($1,$2,'config','completed',$3,$4::jsonb)`,[actor,"catalog."+key+".update",randomUUID(),JSON.stringify({before:current,after:saved,revision:revision(saved)})]);
      return state(saved);
    });invalidateRequestData("config.catalog."+key,...(key==="unitTemplates"?["operational.vehicles"]:[]));return result;}catch(error){if([400,401,404,409].includes(error?.status))throw error;throw unavailable(error);}
  }
  return Object.freeze({get,update});
}
export const configCatalogAdmin=createConfigCatalogAdmin();
