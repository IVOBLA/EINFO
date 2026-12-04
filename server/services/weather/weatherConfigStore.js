// Installer defaults, sparse overrides and encrypted provider credential.
// The complete configuration and its audit are changed in one DB transaction.
import { randomUUID } from "node:crypto";
import { withConfigDbClient, configTransaction } from "../../db/runtime.mjs";
import { encryptConfigSecret, decryptConfigSecret } from "../../db/configSecrets.mjs";
const module = "weather", secret = "openmeteo.apiKey";
const unavailable = cause => Object.assign(Error("Wetter-Konfiguration nicht verfügbar", {cause}), {status:503,code:"EINFO_DATABASE_UNAVAILABLE"});
const object = v => v && typeof v === "object" && !Array.isArray(v);
export function createWeatherConfigStore({read=withConfigDbClient,transaction=configTransaction,env=process.env}={}){
  async function load(c){
    const {rows:[row]}=await c.query(`SELECT d.settings AS defaults, COALESCE(s.settings,'{}'::jsonb) AS custom,
      e.key_version,e.ciphertext FROM public.module_defaults d LEFT JOIN public.module_settings s USING(module)
      LEFT JOIN public.encrypted_module_secrets e ON e.module=d.module AND e.name=$1 WHERE d.module=$2`,[secret,module]);
    if(!object(row?.defaults)||!object(row.custom)||row.custom.openmeteo?.apiKey!==undefined)throw unavailable();
    if(row.key_version!==null){
      const value=decryptConfigSecret(row,module,secret,env);
      if(value)row.custom.openmeteo={...row.custom.openmeteo,apiKey:value};
    }
    return {defaults:row.defaults,custom:row.custom};
  }
  async function get(){try{return await read(load);}catch(e){throw unavailable(e);}}
  async function update(transform,actor){
    if(Number.isSafeInteger(actor)&&actor>0)actor=String(actor);
    if(typeof actor!=="string"||!actor.trim()||actor.length>200||actor.includes("\0"))throw Object.assign(Error("Benutzer-ID fehlt"),{status:401});
    try{return await transaction(async c=>{
      await c.query("SELECT pg_advisory_xact_lock(71363,hashtext($1))",[module]);
      const state=await load(c);
      const oldKey=state.custom.openmeteo?.apiKey||"";
      const next=await transform(structuredClone(state.custom),state.defaults);
      if(!object(next))throw Object.assign(Error("Ungültige Wetter-Konfiguration"),{status:400});
      const key=next.openmeteo?.apiKey||"";
      if(typeof key!=="string"||key.length>300||key.includes("\0"))throw Object.assign(Error("Ungültiger API-Schlüssel"),{status:400});
      if(next.openmeteo){
        delete next.openmeteo.apiKey;
        if(!Object.keys(next.openmeteo).length)delete next.openmeteo;
      }
      if(key!==oldKey){
        const encoded=encryptConfigSecret(key,module,secret,env);
        await c.query(`INSERT INTO public.encrypted_module_secrets(module,name,key_version,ciphertext) VALUES($1,$2,$3,$4)
          ON CONFLICT(module,name) DO UPDATE SET key_version=EXCLUDED.key_version,ciphertext=EXCLUDED.ciphertext,changed_at=clock_timestamp()`,
          [module,secret,encoded.keyVersion,encoded.ciphertext]);
      }
      const json=JSON.stringify(next);
      if(Buffer.byteLength(json)>65536)throw Object.assign(Error("Wetter-Konfiguration zu groß"),{status:400});
      const {rows:[row]}=await c.query(`INSERT INTO public.module_settings(module,revision,settings,changed_by) VALUES($1,1,$2::jsonb,$3)
        ON CONFLICT(module) DO UPDATE SET settings=EXCLUDED.settings,revision=module_settings.revision+1,
        changed_by=EXCLUDED.changed_by,changed_at=clock_timestamp() RETURNING revision`,[module,json,actor]);
      await c.query(`INSERT INTO public.system_audit(actor_id,action,target_role,result,correlation_id,metadata)
        VALUES($1,'weather.update','config','completed',$2,$3::jsonb)`,[actor,randomUUID(),JSON.stringify({module,revision:Number(row.revision),apiKeyChanged:key!==oldKey})]);
      if(key)next.openmeteo={...next.openmeteo,apiKey:key};
      return {defaults:state.defaults,custom:next};
    });}catch(e){if([400,401].includes(e.status))throw e;throw unavailable(e);}
  }
  return Object.freeze({get,update});
}
