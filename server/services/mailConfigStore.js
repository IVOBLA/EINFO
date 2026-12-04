// System SMTP settings are exclusively authoritative in Config.
// Password changes and the audit/revision are committed atomically.
import {randomUUID} from "node:crypto";
import {withConfigDbClient,configTransaction} from "../db/runtime.mjs";
import {encryptConfigSecret,decryptConfigSecret} from "../db/configSecrets.mjs";
const module="smtp";
const fields=["host","port","secure","starttls","user","from","replyTo","clientId","timeoutMs","rejectUnauthorized"];
const unavailable=cause=>Object.assign(new Error("SMTP-Konfiguration nicht verfügbar",{cause}),{code:"EINFO_DATABASE_UNAVAILABLE",status:503});
const invalid=()=>Object.assign(new Error("Ungültige SMTP-Konfiguration"),{status:400});
function normalize(input){
  const result={};
  for(const field of fields){
    const value=input[field];
    if(["secure","starttls","rejectUnauthorized"].includes(field)){
      if(typeof value!=="boolean")throw invalid();
    }else if(["port","timeoutMs"].includes(field)){
      if(!Number.isInteger(value)||value<(field==="port"?1:1000)||value>(field==="port"?65535:300000))throw invalid();
    }else if(typeof value!=="string"||value.length>1024||/[\r\n\0]/.test(value))throw invalid();
    result[field]=value;
  }
  return result;
}
async function load(client){
  const row=(await client.query(`SELECT COALESCE(s.settings,d.settings) AS settings,e.key_version,e.ciphertext
    FROM public.module_defaults d LEFT JOIN public.module_settings s USING(module)
    LEFT JOIN public.encrypted_module_secrets e ON e.module=d.module AND e.name='password'
    WHERE d.module=$1`,[module])).rows[0];
  if(!row)throw unavailable();
  return {...normalize(row.settings),pass:row.key_version===null?"":decryptConfigSecret(row,module,"password")};
}
export async function loadMailConfig(){
  try{return await withConfigDbClient(load);}
  catch(err){throw unavailable(err);}
}
export async function saveMailConfig(partial,actor){
  if(Number.isSafeInteger(actor)&&actor>0)actor=String(actor);
  if(typeof actor!=="string"||!actor.trim()||actor.length>200||actor.includes("\0"))
    throw Object.assign(new Error("Benutzer-ID fehlt"),{status:401});
  if(!partial||typeof partial!=="object"||Array.isArray(partial))throw invalid();
  const {pass}=partial;
  if(pass!==undefined&&(typeof pass!=="string"||Buffer.byteLength(pass)>16384||pass.includes("\0")))throw invalid();
  try{return await configTransaction(async client=>{
    await client.query("SELECT pg_advisory_xact_lock(71363,hashtext($1))",[module]);
    const current=await load(client);
    const next=normalize({...current,...partial});
    if(pass){
      const encoded=encryptConfigSecret(pass,module,"password");
      await client.query(`INSERT INTO public.encrypted_module_secrets(module,name,key_version,ciphertext)
        VALUES($1,'password',$2,$3) ON CONFLICT(module,name) DO UPDATE SET
        key_version=EXCLUDED.key_version,ciphertext=EXCLUDED.ciphertext,changed_at=clock_timestamp()`,
        [module,encoded.keyVersion,encoded.ciphertext]);
    }
    const row=(await client.query(`INSERT INTO public.module_settings(module,revision,settings,changed_by)
      VALUES($1,1,$2::jsonb,$3) ON CONFLICT(module) DO UPDATE SET settings=EXCLUDED.settings,
      revision=module_settings.revision+1,changed_by=EXCLUDED.changed_by,changed_at=clock_timestamp() RETURNING revision`,
      [module,JSON.stringify(next),actor])).rows[0];
    await client.query(`INSERT INTO public.system_audit(actor_id,action,target_role,result,correlation_id,metadata)
      VALUES($1,'smtp.update','config','completed',$2,$3::jsonb)`,[actor,randomUUID(),JSON.stringify({module,revision:Number(row.revision),passwordChanged:!!pass})]);
    return {...next,pass:pass||current.pass};
  });}catch(err){
    if(err.status===400||err.status===401)throw err;
    throw unavailable(err);
  }
}
export async function isMailConfigured(){
  const cfg=await loadMailConfig();
  return Boolean(cfg.host&&cfg.port&&cfg.from);
}
export function sanitizeMailConfigForFrontend(config){
  const {pass,...rest}=config;
  return {...rest,passwordSet:!!pass};
}
