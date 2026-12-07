import {randomUUID} from "node:crypto";
import {configTransaction,withCoreDbClient,coreTransaction} from "../db/runtime.mjs";
import {encryptConfigSecret,decryptConfigSecret} from "../db/configSecrets.mjs";
const module="mailbox";
const fail=(message,status=503)=>Object.assign(Error(message),{status});
const rolePattern=/^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/;
const uuidPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
function validRole(role){if(typeof role!=="string"||!rolePattern.test(role)||["__proto__","constructor","prototype"].includes(role))throw fail("Ungültiges Postfach",400);}
export function createConfigMailboxStore({transaction=configTransaction,coreRead=withCoreDbClient,coreWrite=coreTransaction,env=process.env}={}){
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
      await c.query("UPDATE public.mailboxes SET configured=false,enabled=false WHERE configured AND NOT(role_key=ANY($1::text[]))",[keys]);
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
        ON CONFLICT(role_key) DO UPDATE SET label=EXCLUDED.label,settings=EXCLUDED.settings,enabled=EXCLUDED.enabled,configured=true,revision=mailboxes.revision+1`,
        [JSON.stringify(settings)]);
      const {rows:[policy]}=await c.query("UPDATE public.mailbox_policy SET poll_seconds=$1,revision=revision+1 WHERE singleton RETURNING revision",[next.pollSeconds]);
      await c.query(`INSERT INTO public.system_audit(actor_id,action,target_role,result,correlation_id,metadata)
        VALUES($1,'mailbox.update','config','completed',$2,$3::jsonb)`,[String(actor),randomUUID(),JSON.stringify({roles:keys,revision:Number(policy.revision)})]);
      return {...next,revision:Number(policy.revision)};
    });
  }
  async function readIndex(role){
    validRole(role);
    return coreRead(async c=>{
      const row=(await c.query(`SELECT m.uid_validity,m.last_uid,m.index_revision,m.source_key,
        COALESCE((SELECT jsonb_agg(metadata ORDER BY id) FROM public.mailbox_messages WHERE role_key=m.role_key),'[]'::jsonb) AS messages
        FROM public.mailbox_state m WHERE role_key=$1`,[role])).rows[0];
      return {uidValidity:row?.uid_validity??null,lastUid:Number(row?.last_uid??0),revision:row?.index_revision??"0",
        sourceKey:row?.source_key??null,messages:row?.messages??[],pending:new Map(),receipts:new Set()};
    });
  }
  async function hasReceipt(role,source,id){
    return coreRead(async c=>(await c.query("SELECT 1 FROM public.mailbox_receipts WHERE role_key=$1 AND source_key=$2 AND message_id=$3",[role,source,id])).rowCount>0);
  }
  async function writeIndex(role,idx){
    validRole(role);
    if(!Array.isArray(idx.messages)||idx.messages.length>2030||idx.messages.some(m=>!uuidPattern.test(m.id)))throw fail("Ungültige Nachrichtenliste");
    return coreWrite(async c=>{
      await c.query("INSERT INTO public.mailbox_state(role_key) VALUES($1) ON CONFLICT DO NOTHING",[role]);
      const row=(await c.query("SELECT index_revision FROM public.mailbox_state WHERE role_key=$1 FOR UPDATE",[role])).rows[0];
      if(row.index_revision!==idx.revision)throw fail("Postfach wurde gleichzeitig geändert",409);
      const ids=idx.messages.map(m=>m.id);
      await c.query("DELETE FROM public.mailbox_messages WHERE role_key=$1 AND NOT(id=ANY($2::uuid[]))",[role,ids]);
      const messages=[],attachmentIds=[],ordinals=[],contents=[];
      for(const m of idx.messages){
        const pending=idx.pending.get(m.id);
        if(!pending)continue;
        messages.push({id:m.id,metadata:m,body:pending.body});
        for(const [ordinal,content] of pending.attachments){attachmentIds.push(m.id);ordinals.push(ordinal);contents.push(content);}
      }
      if(messages.length)await c.query(`INSERT INTO public.mailbox_messages(id,role_key,metadata,body)
        SELECT id,$1,metadata,body FROM jsonb_to_recordset($2::jsonb) AS x(id uuid,metadata jsonb,body jsonb)`,[role,JSON.stringify(messages)]);
      if(contents.length)await c.query(`INSERT INTO public.mailbox_attachments(message_id,ordinal,content)
        SELECT message_id,ordinal,content FROM unnest($1::uuid[],$2::integer[],$3::bytea[]) AS x(message_id,ordinal,content)`,
        [attachmentIds,ordinals,contents]);
      if(idx.receipts.size)await c.query(`INSERT INTO public.mailbox_receipts(role_key,source_key,message_id)
        SELECT $1,$2,unnest($3::text[]) ON CONFLICT DO NOTHING`,[role,idx.sourceKey,[...idx.receipts]]);
      await c.query(`UPDATE public.mailbox_messages m SET metadata=v.metadata FROM
        jsonb_to_recordset($2::jsonb) AS v(id uuid,metadata jsonb)
        WHERE m.role_key=$1 AND m.id=v.id AND m.metadata IS DISTINCT FROM v.metadata`,[role,JSON.stringify(idx.messages.map(m=>({id:m.id,metadata:m})))]);
      const {rows:[updated]}=await c.query("UPDATE public.mailbox_state SET uid_validity=$2,last_uid=$3,index_revision=index_revision+1,source_key=$4 WHERE role_key=$1 RETURNING index_revision",[role,idx.uidValidity,idx.lastUid,idx.sourceKey]);
      return updated.index_revision;
    }).then(revision=>{idx.revision=revision;idx.pending.clear();idx.receipts.clear();});
  }
  async function deleteMessages(role,idx,folder,ids,actor){
    validRole(role);
    return coreWrite(async c=>{
      const updated=await c.query(`UPDATE public.mailbox_state SET index_revision=index_revision+1
        WHERE role_key=$1 AND index_revision=$2`,[role,idx.revision]);
      if(!updated.rowCount)throw fail("Postfach wurde gleichzeitig geändert",409);
      const deleted=await c.query(`DELETE FROM public.mailbox_messages
        WHERE role_key=$1 AND metadata->>'folder'=$2 AND id=ANY($3::uuid[])`,[role,folder,ids]);
      if(deleted.rowCount!==ids.length)throw fail("Nachrichtenauswahl ist nicht mehr aktuell",409);
      await c.query(`INSERT INTO public.mailbox_deletion_audit(role_key,actor_id,folder,message_ids)
        VALUES($1,$2,$3,$4)`,[role,actor,folder,ids]);
    });
  }
  async function readBodies(role,ids){
    validRole(role);
    if(!Array.isArray(ids)||ids.some(id=>!uuidPattern.test(id)))throw fail("Nachricht nicht gefunden",404);
    const unique=[...new Set(ids)];if(!unique.length)return new Map();
    return coreRead(async c=>{
      const rows=(await c.query("SELECT b.id,b.body,convert_from(a.content,'UTF8') AS inline_html FROM public.mailbox_messages b LEFT JOIN public.mailbox_attachments a ON a.message_id=b.id AND a.ordinal=2147483647 WHERE b.role_key=$1 AND b.id=ANY($2::uuid[])",[role,unique])).rows;
      if(rows.length!==unique.length)throw fail("Nachricht nicht gefunden",404);
      return new Map(rows.map(({id,body,inline_html})=>{
        if(body.hasInlineImages){
          body.inlineAvailable=inline_html!==null;
          if(body.inlineAvailable){body.html=inline_html;if(body.out)body.out.html=inline_html;}
        }
        return [id,body];
      }));
    });
  }
  async function readBody(role,id){return (await readBodies(role,[id])).get(id);}
  async function readAttachments(role,id,ordinals){
    validRole(role);
    if(!uuidPattern.test(id)||!Array.isArray(ordinals)||ordinals.some(n=>!Number.isSafeInteger(n)||n<0))throw fail("Anhang nicht gefunden",404);
    const unique=[...new Set(ordinals)];if(!unique.length)return new Map();
    return coreRead(async c=>{
      const rows=(await c.query(`SELECT a.ordinal,a.content FROM public.mailbox_attachments a JOIN public.mailbox_messages b ON b.id=a.message_id
        WHERE b.role_key=$1 AND b.id=$2 AND a.ordinal=ANY($3::integer[])`,[role,id,unique])).rows;

      return new Map(rows.map(row=>[row.ordinal,row.content]));
    });
  }
  async function readAttachment(role,id,ordinal){
    const content=(await readAttachments(role,id,[ordinal])).get(ordinal);
    if(content!==undefined)return content;
    const index=await readIndex(role);
    if(index.messages.some(m=>m.id===id&&m.attachments?.some(a=>a.n===ordinal)))throw fail("Anhang nicht verfügbar",410);
    throw fail("Anhang nicht gefunden",404);
  }
  async function availableAttachments(role,id){
    validRole(role);
    if(!uuidPattern.test(id))throw fail("Nachricht nicht gefunden",404);
    return coreRead(async c=>new Set((await c.query(`SELECT a.ordinal FROM public.mailbox_attachments a
      JOIN public.mailbox_messages b ON b.id=a.message_id WHERE b.role_key=$1 AND b.id=$2`,[role,id])).rows.map(r=>r.ordinal)));
  }
  const allRoles=()=>coreRead(async c=>(await c.query("SELECT role_key FROM public.mailbox_state")).rows.map(r=>r.role_key));
  return Object.freeze({getConfig,saveConfig,readIndex,writeIndex,deleteMessages,readBody,readBodies,readAttachment,readAttachments,availableAttachments,hasReceipt,allRoles});
}
