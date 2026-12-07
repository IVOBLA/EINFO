import {createHash,randomUUID} from "node:crypto";
import {simpleParser} from "mailparser";
import {withConfigDbClient,configTransaction,withCoreDbClient,coreTransaction} from "../db/runtime.mjs";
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
export function createConfigMailInboxStore({read=withConfigDbClient,transaction=configTransaction,coreRead=withCoreDbClient,coreWrite=coreTransaction,env=process.env}={}){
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
      if(sourceKey(old)!==sourceKey(next)&&await coreRead(async core=>(await core.query("SELECT 1 FROM public.mail_inbox_messages WHERE source_key=$1 AND processed_at IS NULL LIMIT 1",[sourceKey(old)])).rowCount))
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
  async function tracker(config,_maxEntries=2000,scope=null){
    if(scope!==null&&(!scope||typeof scope.id!=="string"||!scope.id.trim()||scope.id.length>200||
      !(scope.generation===null||/^[a-f0-9-]{36}$/.test(scope.generation??""))))throw invalid("Mail-Arbeitsbereich ungültig");
    const source=sourceKey(config);
    const pending=new Set();
    let stagedBytes=0;
    const persist=async(keys,disposition="processed")=>{
      if(!["processed","committed","stale","unbound"].includes(disposition))throw invalid("Mail-Verarbeitungsstatus ungültig");
      if(!keys.length)return;
      await coreWrite(c=>c.query(`UPDATE public.mail_inbox_messages SET processed_at=clock_timestamp(),disposition=$3
        WHERE source_key=$1 AND message_key=ANY($2::text[]) AND processed_at IS NULL`,[source,keys,disposition]));
    };
    const isProcessed=key=>coreRead(async c=>(await c.query("SELECT 1 FROM public.mail_inbox_messages WHERE source_key=$1 AND message_key=$2 AND processed_at IS NOT NULL",[source,key])).rowCount>0);
    return {
      file:"postgresql:mail_inbox_messages",
      has(id){
        const key=digest(String(id));
        return pending.has(key)||isProcessed(key);
      },
      identity:id=>source+":"+digest(String(id)),
      mark(id){if(id)pending.add(digest(String(id)));},
      async save(){await persist([...pending]);pending.clear();},
      async acknowledge(id,disposition){await persist([digest(String(id))],disposition);},
      async stage(id,raw){
        const messageKey=digest(String(id)),bytes=Buffer.from(raw);
        if(await isProcessed(messageKey))return false;
        if(bytes.length>50*1024*1024)throw invalid("Mail zu groß; Nachricht bleibt im Postfach");
        if(stagedBytes+bytes.length>64*1024*1024)throw invalid("Abrufvolumen begrenzt; restliche Nachrichten bleiben in der Quelle");
        stagedBytes+=bytes.length;
        const rawDigest=digest(bytes);
        const parsed=await simpleParser(bytes,{skipImageLinks:true,skipTextToHtml:true});
        const text=(parsed.text??"").replaceAll("\0","");
        const message={
          headers:Object.fromEntries(parsed.headerLines.map(h=>[h.key,h.line.slice(h.line.indexOf(":")+1).trim().replaceAll("\0","")])),
          subject:parsed.subject??"",from:parsed.from?.text??"",to:parsed.to?.text??"",
          date:parsed.date?.toISOString()??null,body:text,text,snippet:text.replace(/\s+/g," ").slice(0,240),
          attachments:parsed.attachments.map(({filename,contentType,size})=>({filename,contentType,size})),
        };
        return coreWrite(async c=>{
          const inserted=await c.query(`INSERT INTO public.mail_inbox_messages(source_key,message_key,original_id,message,raw_digest,scope_id,scope_generation)
            VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING`,[source,messageKey,String(id),JSON.stringify(message),rawDigest,scope?.id??null,scope?.generation??null]);
          if(inserted.rowCount){
            await c.query("INSERT INTO public.mail_inbox_payloads(source_key,message_key,raw) VALUES($1,$2,$3)",[source,messageKey,bytes]);
          }else{
            const old=(await c.query("SELECT raw_digest FROM public.mail_inbox_messages WHERE source_key=$1 AND message_key=$2",[source,messageKey])).rows[0];
            if(old?.raw_digest!==rawDigest)throw invalid("Abweichender Mailinhalt für dieselbe ID");
          }
          return inserted.rowCount>0;
        });
      },
      async queued(limit){
        return coreRead(async c=>(await c.query(`SELECT original_id,message,queued_at,scope_id,scope_generation,
          EXISTS(SELECT 1 FROM public.mail_inbox_payloads p WHERE p.source_key=q.source_key AND p.message_key=q.message_key) AS available
          FROM (SELECT *,sum(pg_column_size(message)) OVER (ORDER BY queued_at,message_key) AS total
            FROM public.mail_inbox_messages WHERE source_key=$1 AND processed_at IS NULL) q
          WHERE total<=67108864 ORDER BY queued_at,message_key LIMIT $2`,[source,limit])).rows.map(row=>({
            id:row.original_id,mail:{...row.message,id:row.original_id,file:null,
              attachments:row.message.attachments.map(a=>({...a,available:row.available}))},
            file:null,queuedAt:new Date(row.queued_at).toISOString(),
            scope:row.scope_id===null?null:{id:row.scope_id,generation:row.scope_generation},
          })));
      },
    };
  }
  return {get,save,tracker};
}
export const mailInboxStore=createConfigMailInboxStore();
