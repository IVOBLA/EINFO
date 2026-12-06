// AP4 foundation: immutable bytes + transactional Core metadata. Not yet wired
// into the file-backed modules. A failed/ambiguous SQL commit must never cause
// removal of a potentially committed payload. No GC or legacy-data import.
import fs from "node:fs/promises";
import {appendOperationalAudit,attachmentColumns,columns} from "./operationalRepository.mjs";
import {operationalActorId} from "../utils/operationalActorId.mjs";
import { constants } from "node:fs";
import path from "node:path";
import { randomUUID, createHash } from "node:crypto";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const KEY = /^operational-payloads\/([0-9a-f-]{36})$/;
const attachmentFields=columns(attachmentColumns);
const PARENTS = Object.freeze({ protocol: "protocol_id", incident: "incident_id", task: "task_id" });
const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const uuid = (value, label) => {
  if (typeof value !== "string" || !UUID.test(value)) throw fail(label + " ungültig");
  return value;
};
const scenario = value => {
  if (typeof value !== "string" || !value.trim() || value.length > 200 || value.includes("\0")) throw fail("Ereignis-ID ungültig");
  return value;
};
function name(value) {
  if (typeof value !== "string" || !value.trim() || value.length > 255 ||
      /[\/\\\x00-\x1f\x7f]/.test(value) || value === "." || value === "..") throw fail("Dateiname ungültig");
  return value;
}
function parentFields(parent) {
  if (!parent || !Object.hasOwn(PARENTS, parent.kind)) throw fail("Operativer Dateibezug ungültig");
  const id = uuid(parent.id, "Bezugs-ID");
  return Object.values(PARENTS).map(column => column === PARENTS[parent.kind] ? id : null);
}
function matchesParent(row, fields) {
  return Object.values(PARENTS).every((column, index) => row[column] === fields[index]) && row.mailbox_message_id === null;
}
function number(value, label) {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < 0) throw fail(label + " ungültig", 503);
  return n;
}
function descriptor(row,{includeDeleted=false}={}) {
  const match = KEY.exec(row.storage_key);
  if (!match || !UUID.test(match[1]) || !UUID.test(row.id) || !/^[0-9a-f]{64}$/.test(row.sha256) ||
      (row.state !== "published"&&!(includeDeleted&&row.state==="delete_pending"))) throw fail("Ungültige veröffentlichte Dateireferenz", 503);
  const version = number(row.version, "Dateiversion");
  if (!version) throw fail("Ungültige Dateiversion", 503);
  return { ...row, version, byte_count: number(row.byte_count, "Dateigröße") };
}
const rowPath = row => path.join(row.storage_key, row.version + "-" + row.id);

async function syncDirectory(dir) {
  const handle = await fs.open(dir, constants.O_RDONLY);
  try { await handle.sync(); } finally { await handle.close(); }
}
async function directory(dir) {
  try {
    await fs.mkdir(dir, { mode: 0o700 });
    await syncDirectory(path.dirname(dir));
  } catch (error) { if (error.code !== "EEXIST") throw error; }
  const stat = await fs.lstat(dir);
  if (!stat.isDirectory() || stat.isSymbolicLink() || (process.platform!=="win32" && (stat.mode&0o077)!==0)) throw fail("Dateiablage ist kein geschütztes Verzeichnis", 503);
}
async function existingDirectory(dir) {
  const stat = await fs.lstat(dir);
  if (!stat.isDirectory() || stat.isSymbolicLink() || (process.platform!=="win32" && (stat.mode&0o077)!==0)) throw fail("Dateiablage ist kein geschütztes Verzeichnis", 503);
}

/**
 * The transaction adapter must expose an already verified Core connection
 * and resolve only after COMMIT. Never pass a request-controlled DB or root.
 * A caller issues an authorization/lifecycle decision before invoking this
 * storage boundary. All subsequent modules must use this boundary, not scan
 * storage directories; SQL references are the source of visibility.
 */
export function createOperationalPayloads({ dataDir, transaction, maxBytes = 200 * 1024 * 1024 }) {
  if (!path.isAbsolute(dataDir) || typeof transaction !== "function" || !Number.isSafeInteger(maxBytes) || maxBytes < 1) throw new TypeError("Invalid payload configuration");
  const root = path.join(dataDir, "operational-payloads");
  const staging = path.join(root, ".staging");

  async function stage(source, id) {
    await directory(root);
    await directory(staging);
    const file = path.join(staging, id);
    const handle = await fs.open(file, "wx", 0o600);
    try {
      let bytes = 0;
      const hash = createHash("sha256");
      for await (const chunk of source) {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        bytes += buffer.length;
        if (bytes > maxBytes) throw fail("Datei zu groß", 413);
        hash.update(buffer);
        let offset = 0;
        while (offset < buffer.length) {
          const { bytesWritten } = await handle.write(buffer, offset, buffer.length - offset, null);
          if (!bytesWritten) throw fail("Datei konnte nicht geschrieben werden", 503);
          offset += bytesWritten;
        }
      }
      await handle.chmod(0o400);
      await handle.sync();
      await handle.close();
      return { file, bytes, sha256: hash.digest("hex") };
    } catch (error) {
      await handle.close().catch(() => {});
      await fs.unlink(file).catch(() => {});
      throw error;
    }
  }

  async function verifiedFile(ref) {
    let handle;
    try {
      await existingDirectory(root);
      await existingDirectory(path.join(dataDir, ref.storage_key));
      handle = await fs.open(path.join(dataDir, rowPath(ref)), constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
      const stat = await handle.stat();
      if (!stat.isFile() || stat.size !== ref.byte_count) throw fail("Datei beschädigt oder unvollständig", 503);
      const hash = createHash("sha256");
      const buffer = Buffer.allocUnsafe(64 * 1024);
      let offset = 0;
      for (;;) {
        const { bytesRead } = await handle.read(buffer, 0, buffer.length, offset);
        if (!bytesRead) break;
        offset += bytesRead;
        hash.update(buffer.subarray(0, bytesRead));
      }
      if (offset !== ref.byte_count) throw fail("Datei beschädigt oder unvollständig", 503);
      if (hash.digest("hex") !== ref.sha256) throw fail("Dateiprüfsumme stimmt nicht", 503);
      return { ref, handle };
    } catch (error) {
      await handle?.close().catch(() => {});
      if (error.status) throw error;
      throw fail("Referenzierte Datei nicht lesbar", 503);
    }
  }
  async function publish({ scenarioId, parent, originalName, source, requestId, previousId = null, actor=null, roleId=null, parentLabel=null }) {
    scenario(scenarioId);
    name(originalName);
    const fields = parentFields(parent);
    if (previousId !== null) uuid(previousId, "Vorherige Dateiversion");
    const id = uuid(requestId, "Upload-ID");
    const staged = await stage(source, randomUUID());
    try {
      return await transaction(async db => {
        // The request UUID is the durable reference ID, allowing safe retry
        // even if the client never received the COMMIT acknowledgement.
        await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,71358))", [id]);
        let key = "operational-payloads/" + id, version = 1;
        // Read both requested IDs in one indexed statement. The revision
        // guard below still rechecks the newest version under its own lock.
        const refs = (await db.query(`SELECT ${attachmentFields} FROM public.attachment_references WHERE id=ANY($1::uuid[])`,
          [[...new Set([id,previousId].filter(Boolean))]])).rows;
        const byId = new Map(refs.map(row=>[row.id,row]));
        if (previousId) {
          const prior = byId.get(previousId);
          if (!prior || prior.scenario_id!==scenarioId || !matchesParent(prior, fields)) throw fail("Dateiversion nicht gefunden", 404);
          const previous = descriptor(prior);
          key = previous.storage_key;
          version = previous.version + 1;
          if (!Number.isSafeInteger(version)) throw fail("Dateiversion erschöpft", 409);
        }
        const existing = byId.get(id);
        if (existing) {
          const ref = descriptor(existing);
          if (ref.scenario_id !== scenarioId || !matchesParent(ref, fields) ||
              ref.storage_key !== key || ref.version !== version || ref.original_name !== originalName ||
              ref.sha256 !== staged.sha256 || ref.byte_count !== staged.bytes) {
            throw fail("Upload-ID bereits für andere Dateidaten verwendet", 409);
          }
          const opened = await verifiedFile(ref);
          await opened.handle.close();
          return ref;
        }
        if (previousId) {
          // Serialize competing revisions of this logical file, not unrelated
          // uploads. Re-read latest after lock; a stale version cannot win.
          await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,71356))", [key]);
          const latest = (await db.query(`SELECT ${attachmentFields} FROM public.attachment_references WHERE storage_key=$1 ORDER BY version DESC LIMIT 1`, [key])).rows[0];
          if (!latest || latest.id !== previousId) throw fail("Dateiversion wurde bereits geändert", 409);
        }
        const dir = path.join(dataDir, key);
        await directory(dir);
        const dest = path.join(dir, version + "-" + id);
        // link, not rename: no existing version can ever be overwritten.
        // An earlier failed transaction may have left this same immutable
        // file. Reuse only after exact verification; conflicting bytes fail.
        try { await fs.link(staged.file, dest); }
        catch(error) {
          if (error.code !== "EEXIST") throw error;
          const opened = await verifiedFile({id,storage_key:key,version,sha256:staged.sha256,byte_count:staged.bytes});
          await opened.handle.close();
        }
        await syncDirectory(dir);
        // A failure after link may leave an orphan. Keep the immutable bytes:
        // the commit may have succeeded even when the caller saw an error.
        const inserted = (await db.query(`INSERT INTO public.attachment_references
          (id,scenario_id,storage_key,version,sha256,byte_count,original_name,state,protocol_id,incident_id,task_id)
          VALUES($1,$2,$3,$4,$5,$6,$7,'published',$8,$9,$10) RETURNING ${attachmentFields}`,
          [id, scenarioId, key, version, staged.sha256, staged.bytes, originalName, ...fields])).rows[0];
        if(actor)await appendOperationalAudit(db,scenarioId,"attachment",[operationalActorId(actor.id),actor.label],[{
          entity_id:id,action:"upload",snapshot:{parent,parentLabel,role_id:roleId,name:originalName,size:staged.bytes}
        }]);
        return descriptor(inserted);
      });
    } finally {
      await fs.unlink(staged.file).catch(() => {});
    }
  }

  async function auditInvite({scenarioId,parent,actor,expiresAt,parentLabel}){
    scenario(scenarioId);parentFields(parent);
    if(parent.kind!=="incident"||!Number.isFinite(Number(expiresAt)))throw fail("Upload-Einladung ungültig");
    return transaction(db=>appendOperationalAudit(db,scenarioId,"attachment",[operationalActorId(actor.id),actor.label],[{
      entity_id:parent.id,action:"invite",snapshot:{parent,parentLabel,expiresAt:new Date(expiresAt).toISOString()}
    }]));
  }
  // Return only the latest visible version of each logical file. A deleted
  // latest version must never reveal an older published version.
  async function list({scenarioId,parent}){
    scenario(scenarioId);parentFields(parent);
    const column=PARENTS[parent.kind];
    const rows=await transaction(async db=>(await db.query(`SELECT ${attachmentFields} FROM (
      SELECT DISTINCT ON(storage_key) ${attachmentFields} FROM public.attachment_references
      WHERE scenario_id=$1 AND ${column}=$2 AND mailbox_message_id IS NULL
      ORDER BY storage_key,version DESC
    ) latest WHERE state='published' ORDER BY created_at DESC,id`,[scenarioId,parent.id])).rows);
    return rows.map(descriptor);
  }
  async function remove({scenarioId,parent,id,actor=null,roleId=null}){
    scenario(scenarioId);uuid(id,"Datei-ID");const fields=parentFields(parent);
    return transaction(async db=>{
      const row=(await db.query(`SELECT ${attachmentFields} FROM public.attachment_references WHERE scenario_id=$1 AND id=$2`,[scenarioId,id])).rows[0];
      if(!row||!matchesParent(row,fields))throw fail("Datei nicht gefunden",404);
      await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,71356))",[row.storage_key]);
      const latest=(await db.query(`SELECT ${attachmentFields} FROM public.attachment_references WHERE storage_key=$1 ORDER BY version DESC LIMIT 1`,[row.storage_key])).rows[0];
      if(latest?.id!==id)throw fail("Dateiversion wurde bereits geändert",409);
      if(latest.state==="delete_pending")return {removed:false};
      descriptor(latest);
      // Retain immutable bytes and metadata for existing backup pins. No GC
      // or physical unlink occurs within this request.
      await db.query("UPDATE public.attachment_references SET state='delete_pending' WHERE id=$1 AND scenario_id=$2",[id,scenarioId]);
      if(actor)await appendOperationalAudit(db,scenarioId,"attachment",[operationalActorId(actor.id),actor.label],[{
        entity_id:id,action:"delete",snapshot:{parent,role_id:roleId,name:row.original_name,size:Number(row.byte_count)}
      }]);
      return {removed:true};
    });
  }

  // Metadata and association are retrieved from SQL, never inferred from a
  // path or filename. Return an open, verified descriptor; the caller owns
  // closing it or piping handle.createReadStream({start:0}).
  async function openVerified({ scenarioId, parent, id }) {
    scenario(scenarioId);
    uuid(id, "Datei-ID");
    const fields = parentFields(parent);
    const row = await transaction(async db => (await db.query(
      `SELECT ${attachmentFields} FROM public.attachment_references WHERE id=$1 AND scenario_id=$2 AND state='published'`, [id, scenarioId])).rows[0]);
    if (!row || !matchesParent(row, fields)) throw fail("Datei nicht gefunden", 404);
    const ref = descriptor(row);
    return verifiedFile(ref);
  }

  // Pins capture the exact immutable references in one SQL statement.
  // No file cleanup is enabled; future GC must respect pins (even during
  // partial backup/recovery). Empty scenarios have no pins/bytes to protect.
  async function pinScenario({ scenarioId, backupId, expiresAt }) {
    scenario(scenarioId);
    uuid(backupId, "Backup-ID");
    const deadline = Date.parse(expiresAt);
    const now = Date.now();
    if (!Number.isFinite(deadline) || deadline <= now || deadline > now + 24 * 60 * 60 * 1000) throw fail("Ungültige Pin-Gültigkeit");
    return transaction(async db => {
      await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,71357))", [backupId]);
      if ((await db.query("SELECT 1 FROM public.attachment_backup_sets WHERE backup_id=$1", [backupId])).rowCount) throw fail("Backup-ID bereits verwendet", 409);
      if (!(await db.query("SELECT 1 FROM public.scenarios WHERE id=$1", [scenarioId])).rowCount) throw fail("Ereignis nicht gefunden", 404);
      await db.query("INSERT INTO public.attachment_backup_sets(backup_id,scenario_id,expires_at) VALUES($1,$2,$3)",[backupId,scenarioId,new Date(deadline).toISOString()]);
      const rows = (await db.query(`WITH pinned AS (
        INSERT INTO public.attachment_backup_pins(backup_id,attachment_id,expires_at)
        SELECT $1,id,$3 FROM public.attachment_references WHERE scenario_id=$2 AND state IN ('published','delete_pending')
        RETURNING attachment_id)
        SELECT ${columns(attachmentColumns,"a")} FROM pinned p JOIN public.attachment_references a ON a.id=p.attachment_id
        ORDER BY a.storage_key,a.version`, [backupId, scenarioId, new Date(deadline).toISOString()])).rows;
      return rows.map(row => {
        const ref = descriptor(row,{includeDeleted:true});
        return { ...ref, relativePath: rowPath(ref).split(path.sep).join("/") };
      });
    });
  }

  return Object.freeze({ publish, openVerified, pinScenario, list, remove, auditInvite });
}
