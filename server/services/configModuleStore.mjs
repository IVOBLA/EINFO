// Configuration modules have installer-owned defaults, one current revision and
// an atomic technical audit. No runtime JSON fallback or legacy data import.
import {randomUUID} from "node:crypto";
import {withConfigDbClient,configTransaction} from "../db/runtime.mjs";

import {cachedRequestDataMany,invalidateRequestData} from "../utils/requestDataCache.mjs";
const supported = new Set(["printCopies","autoImport","autoPrint","assetProxy","mailSchedule","apiSchedule","postgisOptions","worker","aiAnalysis","filteringRules","webSearch","databaseBackupSchedule","fileBackup","textInput","speech","pegel","llmTasks","promptTemplates","experimentalScenarioConfig","scenarioPacks","thesaurus","operationalPolicy","learnedFilters","chatbotBehavior","regionalEtb","scanner","aiActions","aiMemoryLearning","workplaces"]);
const arrayModules=new Set(["mailSchedule","apiSchedule"]);
const validSettings=(module,value)=>!!value&&typeof value==="object"&&Array.isArray(value)===arrayModules.has(module);
const unavailable=(module,cause)=>Object.assign(new Error("Config-Modul nicht verfügbar: "+module,{cause}),{code:"EINFO_DATABASE_UNAVAILABLE",status:503});
function actorId(value){
  if(Number.isSafeInteger(value)&&value>0)value=String(value);
  if(typeof value!=="string"||!value.trim()||value.length>200||value.includes("\0"))
    throw Object.assign(new Error("Benutzer-ID fehlt"),{status:401});
  return value;
}
const cachePrefix="config.module.";
export async function loadConfigModules(client,modules){
  const rows=(await client.query({name:"config-module-settings-v1",text:`SELECT d.module,COALESCE(s.settings,d.settings) AS settings
    FROM public.module_defaults d LEFT JOIN public.module_settings s ON s.module=d.module
    WHERE d.module=ANY($1::text[])`,values:[modules]})).rows;
  const result=Object.fromEntries(rows.map(row=>[row.module,row.settings]));
  for(const module of modules)if(!validSettings(module,result[module]))throw unavailable(module);
  return result;
}
export async function getConfigModules(modules,{read=withConfigDbClient}={}){
  const names=[...new Set(modules)];
  if(names.some(module=>!supported.has(module)))throw Error("Unbekanntes Config-Modul");
  try{
    const values=await cachedRequestDataMany(names.map(module=>cachePrefix+module),async missing=>{
      const result=await read(client=>loadConfigModules(client,missing.map(key=>key.slice(cachePrefix.length))));
      return Object.fromEntries(Object.entries(result).map(([module,settings])=>[cachePrefix+module,settings]));
    });
    return Object.fromEntries(names.map(module=>[module,values[cachePrefix+module]]));
  }catch(err){if(err?.code==="EINFO_DATABASE_UNAVAILABLE")throw err;throw unavailable(names.join(", "),err);}
}
export const lockConfigModule=(client,module)=>client.query("SELECT pg_advisory_xact_lock(71363,hashtext($1))",[module]);
export const invalidateConfigModules=modules=>invalidateRequestData(...modules.map(module=>cachePrefix+module));
// Schreibt ein Modul in einer bereits offenen Config-Transaktion (Einzelspeicherung und KI-Einstellungsimport).
export async function writeConfigModule(client,module,transform,actor){
  if(!supported.has(module))throw new Error("Unbekanntes Config-Modul");
  actor=actorId(actor);
  // Serialize read-modify-write even before the first override exists.
  // The seed/default remains read-only for the runtime role.
  await lockConfigModule(client,module);
  const current=(await loadConfigModules(client,[module]))[module];
  const next=transform(current);
  if(!validSettings(module,next))
    throw Object.assign(new Error("Ungültige Moduleinstellung"),{status:400});
  const encoded=JSON.stringify(next);
  if(Buffer.byteLength(encoded)>(module==="thesaurus"?8*1024*1024:["promptTemplates","scenarioPacks"].includes(module)?1048576:65536))
    throw Object.assign(new Error("Moduleinstellung zu groß"),{status:400});
  const row=(await client.query(`INSERT INTO public.module_settings(module,revision,settings,changed_by)
    VALUES($1,1,$2::jsonb,$3) ON CONFLICT(module) DO UPDATE SET settings=EXCLUDED.settings,
    revision=module_settings.revision+1,changed_by=EXCLUDED.changed_by,changed_at=clock_timestamp()
    RETURNING settings,revision`,[module,encoded,actor])).rows[0];
  await client.query(`INSERT INTO public.system_audit(actor_id,action,target_role,result,correlation_id,metadata)
    VALUES($1,$2,'config','completed',$3,$4::jsonb)`,[actor,module+".update",randomUUID(),JSON.stringify({module,revision:Number(row.revision)})]);
  return row.settings;
}
export function createConfigModuleStore(module,{read=withConfigDbClient,transaction=configTransaction}={}){
  if(!supported.has(module))throw new Error("Unbekanntes Config-Modul");
  async function get(){return (await getConfigModules([module],{read}))[module];}
  async function getDefaults(){
    try {
      const settings=await read(async client=>(await client.query({
        name:"config-module-default-v1",text:"SELECT settings FROM public.module_defaults WHERE module=$1",values:[module]
      })).rows[0]?.settings);
      if(!validSettings(module,settings))throw unavailable(module);
      return settings;
    } catch(err){if(err?.code==="EINFO_DATABASE_UNAVAILABLE")throw err;throw unavailable(module,err);}
  }
  async function update(transform,actor){
    actor=actorId(actor);
    try{const result=await transaction(client=>writeConfigModule(client,module,transform,actor));
      invalidateRequestData(cachePrefix+module);return result;}catch(err){
      if([400,401,404,409].includes(err?.status)||err?.code==="EINFO_DATABASE_UNAVAILABLE")throw err;
      throw unavailable(module,err);
    }
  }
  return Object.freeze({get,getDefaults,update});
}
