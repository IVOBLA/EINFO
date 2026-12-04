import {createHash,randomUUID} from "node:crypto";
import {withConfigDbClient,configTransaction} from "../db/runtime.mjs";
import {encryptConfigSecret,decryptConfigSecret} from "../db/configSecrets.mjs";
const moduleName="mailInbox";
const invalid=message=>Object.assign(Error(message),{status:400});
const unavailable=cause=>Object.assign(Error("Automatischer Mailabruf: Config-Datenbank nicht verfügbar",{cause}),{status:503});
const digest=value=>createHash("sha256").update(value).digest("hex");
const sourceKey=config=>digest(JSON.stringify([config.mode,config[config.mode]?.host??"",config[config.mode]?.user??"",config[config.mode]?.mailbox??"",config[config.mode]?.port??0]));
const bool=(value,label)=>{if(typeof value!=="boolean")throw invalid(label+" ungültig");return value;};
const int=(v,min,max,label)=>{if(!Number.isInteger(v)||v<min||v>max)throw invalid(label+" ungültig");return v;};
const str=(v,label,max=1024)=>{if(typeof v!=="string"||v.length>max||/[\r\n\0]/.test(v))throw invalid(label+" ungültig");return v.trim();};
function connection(x,kind){
  const out={host:str(x?.host,kind+" Host",253),port:int(x?.port,1,65535,kind+" Port"),secure:bool(x?.secure,kind+" TLS"),
    user:str(x?.user,kind+" Benutzer"),rejectUnauthorized:bool(x?.rejectUnauthorized,kind+" Zertifikatsprüfung")};
  if(kind==="imap")out.mailbox=str(x?.mailbox,"IMAP Ordner")||"INBOX";
  return out;
}
export function validateMailInbox(input){
  const mode=input?.mode;
  if(!["filesystem","imap","pop3"].includes(mode))throw invalid("Abrufmodus ungültig");
  if(!Array.isArray(input.allowedFrom)||input.allowedFrom.length>500)throw invalid("Absenderliste ungültig");
  const allowedFrom=[...new Set(input.allowedFrom.map(v=>str(v,"Absender",254).toLowerCase()))];
  if(allowedFrom.some(v=>!/^[^\s@]+@[^\s@]+$/.test(v)))throw invalid("Absenderadresse ungültig");
  return {enabled:bool(input.enabled,"Automatik"),mode,pollSeconds:int(input.pollSeconds,5,86400,"Abrufintervall"),limit:int(input.limit,1,500,"Abruflimit"),
    allowedFrom,deleteAfterRead:bool(input.deleteAfterRead,"Nach Abruf löschen"),quietLogMinutes:int(input.quietLogMinutes,0,1440,"Log-Intervall"),
    imap:connection(input.imap,"imap"),pop3:connection(input.pop3,"pop3")};
}
export function publicMailInbox(value){
  const result=structuredClone(value);
  for(const kind of ["imap","pop3"]){result[kind].passwordSet=!!result[kind].pass;delete result[kind].pass;}
  return result;
}
export function createConfigMailInboxStore({read=withConfigDbClient,transaction=configTransaction,env=process.env}={}){
  async function load(client){
    const row=(await client.query(`SELECT COALESCE(s.settings,d.settings) AS settings,
      i.key_version AS imap_version,i.ciphertext AS imap_ciphertext,p.key_version AS pop3_version,p.ciphertext AS pop3_ciphertext
      FROM public.module_defaults d LEFT JOIN public.module_settings s USING(module)
      LEFT JOIN public.encrypted_module_secrets i ON i.module=d.module AND i.name='imap'
      LEFT JOIN public.encrypted_module_secrets p ON p.module=d.module AND p.name='pop3' WHERE d.module=$1`,[moduleName])).rows[0];
    if(!row)throw unavailable();
    const value=validateMailInbox(row.settings);
    for(const kind of ["imap","pop3"]){
      value[kind].pass=row[kind+"_version"]===null?"":decryptConfigSecret({key_version:row[kind+"_version"],ciphertext:row[kind+"_ciphertext"]},moduleName,kind,env);
    }
    return value;
  }
  async function get(){try{return await read(load);}catch(e){throw unavailable(e);}}
  async function save(input,actor){
    const id=String(actor??"");if(!id||id.length>200||id.includes("\0"))throw Object.assign(Error("Benutzer-ID fehlt"),{status:401});
    const next=validateMailInbox(input);
    try{return await transaction(async c=>{
      await c.query("SELECT pg_advisory_xact_lock(71363,hashtext($1))",[moduleName]);
      const old=await load(c);
      if(sourceKey(old)!==sourceKey(next)&&(await c.query("SELECT 1 FROM public.mail_inbox_pending WHERE source_key=$1 LIMIT 1",[sourceKey(old)])).rowCount)
        throw Object.assign(Error("Mail-Warteschlange zuerst vollständig verarbeiten, bevor die Quelle geändert wird"),{status:409});
      for(const kind of ["imap","pop3"]){
        const pass=input[kind].pass;
        if(pass!==undefined&&(typeof pass!=="string"||Buffer.byteLength(pass)>16384||/[\r\n\0]/.test(pass)))throw invalid("Passwort ungültig");
        if(input[kind].clearPassword===true){
          // The Config runtime cannot DELETE encrypted_module_secrets; replace with encrypted empty value.
          const encoded=encryptConfigSecret("",moduleName,kind,env);
          await c.query("INSERT INTO public.encrypted_module_secrets(module,name,key_version,ciphertext) VALUES($1,$2,$3,$4) ON CONFLICT(module,name) DO UPDATE SET key_version=EXCLUDED.key_version,ciphertext=EXCLUDED.ciphertext,changed_at=clock_timestamp()",[moduleName,kind,encoded.keyVersion,encoded.ciphertext]);
          next[kind].pass="";
        }else if(pass){
          const encoded=encryptConfigSecret(pass,moduleName,kind,env);
          await c.query("INSERT INTO public.encrypted_module_secrets(module,name,key_version,ciphertext) VALUES($1,$2,$3,$4) ON CONFLICT(module,name) DO UPDATE SET key_version=EXCLUDED.key_version,ciphertext=EXCLUDED.ciphertext,changed_at=clock_timestamp()",[moduleName,kind,encoded.keyVersion,encoded.ciphertext]);
          next[kind].pass=pass;
        }else next[kind].pass=old[kind].pass;
      }
      if(next.mode!=="filesystem"&&(!next[next.mode].host||!next[next.mode].user||!next[next.mode].pass))throw invalid("Mailserver, Benutzer und Passwort erforderlich");
      const stored=structuredClone(next);for(const kind of ["imap","pop3"])delete stored[kind].pass;
      const row=(await c.query("INSERT INTO public.module_settings(module,revision,settings,changed_by) VALUES($1,1,$2::jsonb,$3) ON CONFLICT(module) DO UPDATE SET settings=EXCLUDED.settings,revision=module_settings.revision+1,changed_by=EXCLUDED.changed_by,changed_at=clock_timestamp() RETURNING revision",[moduleName,JSON.stringify(stored),id])).rows[0];
      await c.query("INSERT INTO public.system_audit(actor_id,action,target_role,result,correlation_id,metadata) VALUES($1,'mailInbox.update','config','completed',$2,$3::jsonb)",[id,randomUUID(),JSON.stringify({revision:Number(row.revision)})]);
      return next;
    });}catch(e){if([400,401,409].includes(e.status))throw e;throw unavailable(e);}
  }
  async function tracker(config,maxEntries=2000,scope=null){
    if(scope!==null&&(!scope||typeof scope.id!=="string"||!scope.id.trim()||scope.id.length>200||
      !(scope.generation===null||/^[a-f0-9-]{36}$/.test(scope.generation??""))))throw invalid("Mail-Arbeitsbereich ungültig");
    const source=sourceKey(config);
    let rows;
    try{rows=await read(async c=>(await c.query("SELECT message_key FROM public.mail_inbox_processed WHERE source_key=$1 ORDER BY processed_at DESC LIMIT $2",[source,maxEntries])).rows);}catch(e){throw unavailable(e);}
    const seen=new Set(rows.map(r=>r.message_key)),pending=new Set();
    let stagedBytes=0;
    const persist=async(keys,disposition="processed")=>{
      if(!["processed","committed","stale","unbound"].includes(disposition))throw invalid("Mail-Verarbeitungsstatus ungültig");
      if(!keys.length)return;
      try{await transaction(async c=>{
        await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,71368))",[source]);
        await c.query(`INSERT INTO public.mail_inbox_processed(source_key,message_key,original_id,raw,scope_id,scope_generation,disposition)
          SELECT $1,k.key,p.original_id,p.raw,p.scope_id,p.scope_generation,$3 FROM unnest($2::text[]) AS k(key)
          LEFT JOIN public.mail_inbox_pending p ON p.source_key=$1 AND p.message_key=k.key
          ON CONFLICT(source_key,message_key) DO UPDATE SET processed_at=clock_timestamp(),
          original_id=COALESCE(EXCLUDED.original_id,mail_inbox_processed.original_id),raw=COALESCE(EXCLUDED.raw,mail_inbox_processed.raw)`,[source,keys,disposition]);
        await c.query("DELETE FROM public.mail_inbox_pending WHERE source_key=$1 AND message_key=ANY($2::text[])",[source,keys]);
        await c.query("DELETE FROM public.mail_inbox_processed WHERE source_key=$1 AND message_key IN (SELECT message_key FROM public.mail_inbox_processed WHERE source_key=$1 ORDER BY processed_at DESC OFFSET $2)",[source,maxEntries]);
      });}catch(e){throw unavailable(e);}
    };
    return {file:"postgresql:mail_inbox_processed",has:id=>seen.has(digest(String(id))),
      identity:id=>source+":"+digest(String(id)),
      mark(id){if(id){const key=digest(String(id));seen.add(key);pending.add(key);}},
      async save(){await persist([...pending]);pending.clear();},
      async acknowledge(id,disposition){const key=digest(String(id));await persist([key],disposition);seen.add(key);},
      async stage(id,raw){
        const messageKey=digest(String(id)),bytes=Buffer.from(raw,"utf8");
        if(bytes.length>50*1024*1024)throw invalid("Mail zu groß; Nachricht bleibt im Postfach");
        if(stagedBytes+bytes.length>64*1024*1024)throw invalid("Abrufvolumen begrenzt; restliche Nachrichten bleiben in der Quelle");
        stagedBytes+=bytes.length;
        try{await transaction(async c=>{
          await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,71368))",[source]);
          if((await c.query("SELECT 1 FROM public.mail_inbox_processed WHERE source_key=$1 AND message_key=$2",[source,messageKey])).rowCount)return;
          const inserted=await c.query("INSERT INTO public.mail_inbox_pending(source_key,message_key,original_id,raw,scope_id,scope_generation) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING",[source,messageKey,String(id),bytes,scope?.id??null,scope?.generation??null]);
          if(!inserted.rowCount){
            const old=(await c.query("SELECT raw FROM public.mail_inbox_pending WHERE source_key=$1 AND message_key=$2",[source,messageKey])).rows[0];
            if(!old?.raw.equals(bytes))throw invalid("Abweichender Mailinhalt für dieselbe ID");
          }
        });}catch(e){if(e.status===400)throw e;throw unavailable(e);}
      },
      async queued(limit){
        try{return await read(async c=>(await c.query("SELECT original_id,raw,queued_at,scope_id,scope_generation FROM (SELECT original_id,raw,queued_at,scope_id,scope_generation,message_key,sum(octet_length(raw)) OVER (ORDER BY queued_at,message_key) AS total FROM public.mail_inbox_pending WHERE source_key=$1) q WHERE total<=67108864 ORDER BY queued_at,message_key LIMIT $2",[source,limit])).rows.map(row=>({id:row.original_id,raw:row.raw.toString("utf8"),file:null,queuedAt:new Date(row.queued_at).toISOString(),scope:row.scope_id===null?null:{id:row.scope_id,generation:row.scope_generation}})));}catch(e){throw unavailable(e);}
      }
    };

  }
  return {get,save,tracker};
}
export const mailInboxStore=createConfigMailInboxStore();
