import {randomUUID} from "node:crypto";
import {withConfigDbClient,configTransaction} from "../db/runtime.mjs";
import {encryptConfigSecret,decryptConfigSecret} from "../db/configSecrets.mjs";
const module="mailbox";
const fail=(message,status=503)=>Object.assign(Error(message),{status});
const rolePattern=/^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/;
const uuidPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
function validRole(role){if(typeof role!=="string"||!rolePattern.test(role)||["__proto__","constructor","prototype"].includes(role))throw fail("Ungültiges Postfach",400);}
export function createConfigMailboxStore({read=withConfigDbClient,transaction=configTransaction,env=process.env}={}){
  async function load(client){
    const policy=(await client.query("SELECT poll_seconds,revision FROM public.mailbox_policy WHERE singleton")).rows[0];
    if(!policy)throw fail("Postfach-Konfiguration nicht verfügbar");
    const rows=(await client.query(`SELECT m.role_key,m.settings,e.key_version,e.ciphertext FROM public.mailboxes m
      LEFT JOIN public.encrypted_module_secrets e ON e.module=$1 AND e.name=m.role_key WHERE m.configured ORDER BY m.role_key`,[module])).rows;
    const mailboxes={};
    for(const row of rows){
      validRole(row.role_key);
      const mb=structuredClone(row.settings);
      if(!mb?.imap||!mb?.smtp||"pass" in mb.imap||"pass" in mb.smtp)throw fail("Postfach-Konfiguration ungültig");
      const secret=row.key_version===null?{}:JSON.parse(decryptConfigSecret(row,module,row.role_key,env));
      mb.imap.pass=secret.imap||"";mb.smtp.pass=secret.smtp||"";
      mailboxes[row.role_key]=mb;
    }
    return {version:1,pollSeconds:policy.poll_seconds,revision:Number(policy.revision),mailboxes};
  }
  async function getConfig(){return transaction(async client=>{await client.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");return load(client);});}
  async function saveConfig(transform,actor){
    if(!Number.isSafeInteger(Number(actor))||Number(actor)<1)throw fail("Benutzer-ID fehlt",401);
    return transaction(async c=>{
      await c.query("SELECT pg_advisory_xact_lock(71363,hashtext($1))",[module]);
      const current=await load(c);
      const next=transform(current);
      const keys=Object.keys(next.mailboxes);
      if(keys.length>100)throw fail("Zu viele Postfächer",400);
      await c.query("UPDATE public.mailboxes SET configured=false,enabled=false,index_revision=index_revision+1 WHERE configured AND NOT(role_key=ANY($1::text[]))",[keys]);
      for(const role of keys)validRole(role);
      const roles=(await c.query("SELECT id FROM public.roles WHERE id=ANY($1::text[])",[keys])).rows;
      if(roles.length!==keys.length)throw fail("Unbekannte Postfachrolle",400);
      const settings=[],secrets=[];
      for(const [role,mb] of Object.entries(next.mailboxes)){
        const copy=structuredClone(mb);
        const pass=JSON.stringify({imap:copy.imap.pass,smtp:copy.smtp.pass});
        delete copy.imap.pass;delete copy.smtp.pass;
        const encrypted=encryptConfigSecret(pass,module,role,env);
        secrets.push({name:role,key_version:encrypted.keyVersion,ciphertext:encrypted.ciphertext.toString("base64")});
        settings.push({role_key:role,label:mb.displayName||role,settings:copy,enabled:mb.enabled});
      }
      await c.query(`INSERT INTO public.encrypted_module_secrets(module,name,key_version,ciphertext)
        SELECT $1,name,key_version,decode(ciphertext,'base64')
        FROM jsonb_to_recordset($2::jsonb) AS x(name text,key_version integer,ciphertext text)
        ON CONFLICT(module,name) DO UPDATE SET key_version=EXCLUDED.key_version,ciphertext=EXCLUDED.ciphertext,changed_at=clock_timestamp()`,
        [module,JSON.stringify(secrets)]);
      await c.query(`INSERT INTO public.mailboxes(role_key,label,settings,enabled)
        SELECT role_key,label,settings,enabled FROM jsonb_to_recordset($1::jsonb)
        AS x(role_key text,label text,settings jsonb,enabled boolean)
        ON CONFLICT(role_key) DO UPDATE SET label=EXCLUDED.label,settings=EXCLUDED.settings,enabled=EXCLUDED.enabled,configured=true,revision=mailboxes.revision+1,
        index_revision=mailboxes.index_revision+1,
        uid_validity=CASE WHEN NOT mailboxes.configured OR mailboxes.settings#>>'{imap,host}' IS DISTINCT FROM EXCLUDED.settings#>>'{imap,host}'
          OR mailboxes.settings#>>'{imap,user}' IS DISTINCT FROM EXCLUDED.settings#>>'{imap,user}'
          OR mailboxes.settings#>>'{imap,mailbox}' IS DISTINCT FROM EXCLUDED.settings#>>'{imap,mailbox}' THEN NULL ELSE mailboxes.uid_validity END`,
        [JSON.stringify(settings)]);
      const {rows:[policy]}=await c.query("UPDATE public.mailbox_policy SET poll_seconds=$1,revision=revision+1 WHERE singleton RETURNING revision",[next.pollSeconds]);
      await c.query(`INSERT INTO public.system_audit(actor_id,action,target_role,result,correlation_id,metadata)
        VALUES($1,'mailbox.update','config','completed',$2,$3::jsonb)`,[String(actor),randomUUID(),JSON.stringify({roles:keys,revision:Number(policy.revision)})]);
      return {...next,revision:Number(policy.revision)};
    });
  }
  async function readIndex(role){
    validRole(role);
    return read(async c=>{
      const row=(await c.query(`SELECT m.uid_validity,m.last_uid,m.index_revision,
        COALESCE((SELECT jsonb_agg(metadata ORDER BY id) FROM public.mailbox_messages WHERE mailbox_id=m.id),'[]'::jsonb) AS messages
        FROM public.mailboxes m WHERE role_key=$1`,[role])).rows[0];
      if(!row)throw fail("Postfach nicht vorhanden",404);
      return {uidValidity:row.uid_validity,lastUid:Number(row.last_uid),revision:row.index_revision,messages:row.messages,pending:new Map()};
    });
  }
  async function writeIndex(role,idx){
    validRole(role);
    if(!Array.isArray(idx.messages)||idx.messages.length>2030||idx.messages.some(m=>!uuidPattern.test(m.id)))throw fail("Ungültige Nachrichtenliste");
    return transaction(async c=>{
      const row=(await c.query("SELECT id,index_revision FROM public.mailboxes WHERE role_key=$1 FOR UPDATE",[role])).rows[0];
      if(!row||row.index_revision!==idx.revision)throw fail("Postfach wurde gleichzeitig geändert",409);
      const ids=idx.messages.map(m=>m.id);
      await c.query("DELETE FROM public.mailbox_messages WHERE mailbox_id=$1 AND NOT(id=ANY($2::uuid[]))",[row.id,ids]);
      const newMessages=[],attachmentIds=[],ordinals=[],contents=[];
      for(const m of idx.messages){
        const pending=idx.pending.get(m.id);
        if(!pending)continue;
        newMessages.push({id:m.id,received_at:m.date||null,metadata:m,body:pending.body});
        for(const [ordinal,content] of pending.attachments){attachmentIds.push(m.id);ordinals.push(ordinal);contents.push(content);}
      }
      if(newMessages.length)await c.query(`INSERT INTO public.mailbox_messages(id,mailbox_id,source_id,received_at,metadata,body)
        SELECT id,$1,id::text,received_at,metadata,body FROM jsonb_to_recordset($2::jsonb)
        AS x(id uuid,received_at timestamptz,metadata jsonb,body jsonb)`,[row.id,JSON.stringify(newMessages)]);
      if(contents.length)await c.query(`INSERT INTO public.mailbox_attachments(message_id,ordinal,content)
        SELECT message_id,ordinal,content FROM unnest($1::uuid[],$2::integer[],$3::bytea[]) AS x(message_id,ordinal,content)`,
        [attachmentIds,ordinals,contents]);
      await c.query(`UPDATE public.mailbox_messages m SET metadata=v.metadata FROM
        jsonb_to_recordset($2::jsonb) AS v(id uuid,metadata jsonb)
        WHERE m.mailbox_id=$1 AND m.id=v.id AND m.metadata IS DISTINCT FROM v.metadata`,[row.id,JSON.stringify(idx.messages.map(m=>({id:m.id,metadata:m})))]);
      const {rows:[updated]}=await c.query("UPDATE public.mailboxes SET uid_validity=$2,last_uid=$3,index_revision=index_revision+1 WHERE id=$1 RETURNING index_revision",[row.id,idx.uidValidity,idx.lastUid]);
      return updated.index_revision;
    }).then(revision=>{idx.revision=revision;idx.pending.clear();});
  }
  async function readBodies(role,ids){
    validRole(role);
    if(!Array.isArray(ids)||ids.some(id=>!uuidPattern.test(id)))throw fail("Nachricht nicht gefunden",404);
    const unique=[...new Set(ids)];if(!unique.length)return new Map();
    return read(async c=>{
      const rows=(await c.query("SELECT b.id,b.body FROM public.mailbox_messages b JOIN public.mailboxes m ON m.id=b.mailbox_id WHERE m.role_key=$1 AND b.id=ANY($2::uuid[])",[role,unique])).rows;
      if(rows.length!==unique.length)throw fail("Nachricht nicht gefunden",404);
      return new Map(rows.map(row=>[row.id,row.body]));
    });
  }
  async function readBody(role,id){return (await readBodies(role,[id])).get(id);}
  async function readAttachments(role,id,ordinals){
    validRole(role);
    if(!uuidPattern.test(id)||!Array.isArray(ordinals)||ordinals.some(n=>!Number.isSafeInteger(n)||n<0))throw fail("Anhang nicht gefunden",404);
    const unique=[...new Set(ordinals)];if(!unique.length)return new Map();
    return read(async c=>{
      const rows=(await c.query(`SELECT a.ordinal,a.content FROM public.mailbox_attachments a JOIN public.mailbox_messages b ON b.id=a.message_id
        JOIN public.mailboxes m ON m.id=b.mailbox_id WHERE m.role_key=$1 AND b.id=$2 AND a.ordinal=ANY($3::integer[])`,[role,id,unique])).rows;
      if(rows.length!==unique.length)throw fail("Anhang nicht gefunden",404);
      return new Map(rows.map(row=>[row.ordinal,row.content]));
    });
  }
  async function readAttachment(role,id,ordinal){return (await readAttachments(role,id,[ordinal])).get(ordinal);}
  const allRoles=()=>read(async c=>(await c.query("SELECT role_key FROM public.mailboxes")).rows.map(r=>r.role_key));
  return Object.freeze({getConfig,saveConfig,readIndex,writeIndex,readBody,readBodies,readAttachment,readAttachments,allRoles});
}
