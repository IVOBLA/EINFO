// Config is authoritative for the installed incident, group-location and weather catalogs.
// No legacy JSON fallback; an unavailable catalog is not an empty catalog.
import {randomUUID} from "node:crypto";
import {withConfigDbClient,configTransaction} from "../db/runtime.mjs";
const unavailable=(message,cause)=>Object.assign(new Error(message,{cause}),{code:"EINFO_DATABASE_UNAVAILABLE",status:503});
export function createConfigCatalogs({read=withConfigDbClient,transaction=configTransaction}={}){
  async function readCatalog(name,fn){
    try { return await read(fn); }
    catch (error) {
      if(error?.code==="EINFO_DATABASE_UNAVAILABLE")throw error;
      // Acquisition can succeed but the SQL statement itself can time out
      // or disconnect. Consumers must see a catalog outage in either case.
      throw unavailable("Config-Katalog nicht verfügbar: "+name,error);
    }
  }
  async function unitTemplates(){
    return readCatalog("unitTemplates",async client=>(await client.query("SELECT id,label,organization AS ort,crew AS mannschaft FROM public.unit_templates ORDER BY sort_order,id")).rows);
  }
  async function incidentTypes(){
    return readCatalog("incidentTypes",async client=>(await client.query("SELECT name FROM public.incident_types ORDER BY sort_order,name")).rows.map(r=>r.name));
  }
  async function rememberIncidentType(value,actorId){
    const name=typeof value==="string"?value.trim():"";
    if(!name)return false;
    if(name.length>500||name.includes("\0"))throw Object.assign(new Error("Einsatztyp ungültig"),{status:400});
    if(typeof actorId!=="string"||!actorId.trim()||actorId.length>200)throw Object.assign(new Error("Benutzer-ID fehlt"),{status:401});
    return transaction(async client=>{
      // Serialize duplicate detection and append ordering across processes.
      await client.query("SELECT pg_advisory_xact_lock(71362,1)");
      const existing=(await client.query("SELECT name,sort_order FROM public.incident_types")).rows;
      if(existing.some(row=>row.name.trim().toLowerCase()===name.toLowerCase()))return false;
      const order=existing.reduce((max,row)=>Math.max(max,row.sort_order),-1)+1;
      await client.query("INSERT INTO public.incident_types(name,sort_order) VALUES($1,$2)",[name,order]);
      await client.query(`INSERT INTO public.system_audit(actor_id,action,target_role,result,correlation_id,metadata)
        VALUES($1,'incident-type.add','config','completed',$2,$3::jsonb)`,[actorId,randomUUID(),JSON.stringify({name,sortOrder:order})]);
      return true;
    });
  }
  async function groupLocations(){
    return readCatalog("groupLocations",async client=>Object.fromEntries((await client.query("SELECT name,lat,lon FROM public.group_locations ORDER BY name")).rows.map(r=>[r.name,{lat:r.lat,lon:r.lon}])));
  }
  async function weatherCategories(){
    return readCatalog("weatherCategories",async client=>{
      const row=(await client.query(`SELECT COALESCE(s.settings,d.settings) AS settings FROM public.module_defaults d
        LEFT JOIN public.module_settings s ON s.module=d.module WHERE d.module='weatherCategories'`)).rows[0];
      if(!Array.isArray(row?.settings)||row.settings.some(v=>typeof v!=="string"||!v.trim()))throw unavailable("Wetterkategorien fehlen oder sind ungültig");
      return row.settings.map(v=>v.trim());
    });
  }
  return Object.freeze({unitTemplates,incidentTypes,rememberIncidentType,weatherCategories,groupLocations});
}
export const configCatalogs=createConfigCatalogs();
