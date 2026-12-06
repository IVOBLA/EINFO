import { technicalLog, technicalErrorFields } from "../utils/technicalLogger.mjs";
// Restore into a pristine database, then publish it under the configured name.
// Never run DROP DATABASE against the configured name. Only the temporary names
// generated here may be dropped. The old database remains intact until cutover.
import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import {databaseLoginNames,restoredSchemaValidation} from "../db/restoreValidation.mjs";

const ident = v => '"' + String(v).replaceAll('"', '""') + '"';
const literal = v => "'" + String(v).replaceAll("'", "''") + "'";
const conflict = (message,reason) => Object.assign(new Error(message), { status:409, reason });
const uncertain = () => Object.assign(new Error(
  "PostgreSQL-Wiederaufnahme nicht sicher. Wartungsmodus bleibt aktiv; Datenbankadministrator muss den Zustand prüfen."
), { status: 503, maintenanceRequired: true });

const infoSql = `SELECT d.oid, d.datallowconn, d.datistemplate, d.datconnlimit,
  pg_catalog.pg_get_userbyid(d.datdba) AS owner,
  pg_catalog.pg_encoding_to_char(d.encoding) AS encoding,
  d.datcollate, d.datctype, t.spcname,
  to_jsonb(d) - ARRAY['oid','datname','datallowconn','datfrozenxid','datminmxid','datacl'] AS properties,
  d.datacl IS NULL AS default_acl,
  (SELECT jsonb_agg(jsonb_build_object('grantee', CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END,
    'grantor',pg_get_userbyid(a.grantor),'privilege',a.privilege_type,'grantable',a.is_grantable)
    ORDER BY a.grantee,a.grantor,a.privilege_type)
    FROM aclexplode(COALESCE(d.datacl,acldefault('d',d.datdba))) a) AS acl,
  COALESCE((SELECT jsonb_agg(jsonb_build_object('role',setrole,'settings',setconfig) ORDER BY setrole)
    FROM pg_db_role_setting WHERE setdatabase=d.oid),'[]'::jsonb) AS settings,
  NOT EXISTS (SELECT 1 FROM pg_shdescription WHERE objoid=d.oid AND classoid='pg_database'::regclass) AS no_comment,
  NOT EXISTS (SELECT 1 FROM pg_shseclabel WHERE objoid=d.oid AND classoid='pg_database'::regclass) AS no_label,
  NOT EXISTS (SELECT 1 FROM pg_replication_slots WHERE database=d.datname) AS no_slots,
  NOT EXISTS (SELECT 1 FROM pg_subscription WHERE subdbid=d.oid) AS no_subscription
  FROM pg_database d JOIN pg_tablespace t ON t.oid=d.dattablespace WHERE d.datname=$1`;

async function exclusiveCheck(client, db, exceptPid = 0, drainClosed = false) {
  // Before closing a database, allow only explicitly identified autovacuum
  // workers a bounded grace period. Foreign clients/prepared transactions
  // reject immediately. No sessions are terminated.
  const deadline = Date.now() + 1500;
  let reason="foreign-session";
  do {
    const r = await client.query(`SELECT
    NOT EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname=$1 AND pid<>$2)
    AND NOT EXISTS (SELECT 1 FROM pg_prepared_xacts WHERE database=$1) AS idle,
    EXISTS (SELECT 1 FROM pg_prepared_xacts WHERE database=$1) AS prepared,
    EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname=$1 AND pid<>$2 AND backend_type='autovacuum worker') AS autovacuum,
    EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname=$1 AND pid<>$2 AND backend_type IS DISTINCT FROM 'autovacuum worker') AS other`,[db,exceptPid]);
    if(r.rows[0]?.idle)return;
    const vacuumOnly=r.rows[0]?.autovacuum===true&&r.rows[0]?.other===false;
    reason=r.rows[0]?.prepared?"prepared-transaction":vacuumOnly?"autovacuum":"foreign-session";
    if((!drainClosed&&!vacuumOnly)||r.rows[0]?.prepared||Date.now()>=deadline)break;
    await delay(50);
  }while(true);
  throw conflict("Zieldatenbank wird noch verwendet (Sitzungen oder vorbereitete Transaktionen); externe Dienste stoppen.",reason);
}

export function assertSupportedArchive(toc) {
  // Database-level/replication definitions are not portable within this workflow.
  if (/^\s*\d+;\s+\d+\s+\d+\s+(?:DATABASE\b|SUBSCRIPTION\b)/m.test(toc))
    throw conflict("Dump enthält nicht unterstützte Datenbank- oder Replikationsdefinitionen.");
}

export async function replaceDatabase({ cfg, file, dir, connect, run, restoreSql, env, journal, expected, retainPrevious=false }) {
  const target = cfg.database;
  const nonce = randomBytes(12).toString("hex");
  const staging = "einfo_restore_" + nonce;
  const previous = "einfo_old_" + nonce;
  const q = ident(target), s = ident(staging), o = ident(previous);
  const admin = connect(cfg, "postgres");
  let locked = false, created = false, frozen = false, swapped = false, oldRemoved = false, unknown = false;
  let targetOid, stagingOid, phase="operator";
  const record = next => {phase=next;return journal?.({target, staging, previous, targetOid, stagingOid, phase,...(expected?{role:expected.role,installationId:expected.installationId,host:expected.host,port:expected.port,architectureVersion:1}:{} )});};
  const clear = () => journal?.(null);
  const definite = e => typeof e.code === "string" && /^[0-9A-Z]{5}$/.test(e.code) &&
    !e.code.startsWith("08") && !e.code.startsWith("57");
  async function change(sql) {
    unknown = true;
    try { await admin.query(sql); unknown = false; }
    catch(e) { if (definite(e)) unknown = false; throw e; }
  }
  try {
    await admin.connect();
    await admin.query("SET search_path = pg_catalog");
    await admin.query("SET standard_conforming_strings = on");
    await admin.query("SET lock_timeout = '5s'");
    const lock = await admin.query("SELECT pg_try_advisory_lock(hashtext('einfo-full-restore'), hashtext($1)) AS locked", [target]);
    if (!lock.rows[0]?.locked) throw conflict("Eine PostgreSQL-Rücksicherung läuft bereits.","lock-held");
    locked = true;
    const original = (await admin.query(infoSql, [target])).rows[0];
    targetOid = original?.oid;
    if (!original || !original.datallowconn || original.datistemplate || original.datconnlimit === 0)
      throw conflict("Ziel muss eine freigegebene EINFO-Datenbank sein.","database-unavailable");
    const rights = (await admin.query(`SELECT (rolsuper OR rolcreatedb) AS can_create,
      (rolsuper OR pg_has_role(current_user,$1,'USAGE')) AS can_own
      FROM pg_roles WHERE rolname=current_user`,[original.owner])).rows[0];
    if (!rights?.can_create || !rights.can_own)
      throw conflict("Restore-Operator benötigt vorhandenes CREATEDB und Eigentümerrechte der Ziel-DB; keine Rechte werden automatisch vergeben.","restore-rights");
    const checks = ["no_comment","no_label","no_slots","no_subscription"];
    if(!expected)checks.push("default_acl"); // Legacy tests exercise original default-ACL algorithm only.
    if(expected){
      const allowed=databaseLoginNames(expected.role);
      const acl=original.acl||[];
      if(!acl.length||acl.some(a=>a.grantor!==original.owner||
        (a.grantee!==original.owner&&(!allowed.includes(a.grantee)||a.privilege!=="CONNECT"||a.grantable)))||
        allowed.some(user=>!acl.some(a=>a.grantee===user&&a.privilege==="CONNECT")))
        throw conflict("Zieldatenbank-Berechtigungen weichen von der vorgesehenen Architektur ab.","database-acl");
    }
    const unsupported = checks.filter(key=>original[key]!==true);
    if (unsupported.length) throw conflict("Nicht unterstützte Datenbank-Eigenschaften: "+unsupported.join(", "),"unsupported-db-properties");
    // A separate connection lock is necessary even with all EINFO pools drained.
    // ALLOW_CONNECTIONS blocks reconnects, including privileged clients.
    await exclusiveCheck(admin, target);
    await record("freeze");
    await change(`ALTER DATABASE ${q} ALLOW_CONNECTIONS false`);
    frozen = true;
    await exclusiveCheck(admin, target);
    await record("create");
    await change(`CREATE DATABASE ${s} OWNER ${ident(original.owner)} TEMPLATE template0 ENCODING ${literal(original.encoding)}
      LC_COLLATE ${literal(original.datcollate)} LC_CTYPE ${literal(original.datctype)}
      TABLESPACE ${ident(original.spcname)} CONNECTION LIMIT ${original.datconnlimit}`);
    created = true;
    const fresh = (await admin.query(infoSql, [staging])).rows[0];
    stagingOid = fresh?.oid;
    if (!fresh || checks.some(key=>fresh[key]!==true) || fresh.settings.length !== 0 || JSON.stringify(fresh.properties) !== JSON.stringify(original.properties))
      throw conflict("Zieldatenbank-Eigenschaften sind nicht exakt reproduzierbar (Locale, Provider, Tabellenbereich oder Eigentümer).","database-properties");
    if(expected){
      await change(`REVOKE ALL ON DATABASE ${s} FROM PUBLIC`);

    }
    // Produce SQL from the trusted custom archive. This is not a backup of the target.
    // psql is needed to keep the same connection after closing the staging database.
    const sql = path.join(dir, "restore.sql");
    await fs.writeFile(sql, "", { mode: 0o600, flag: "wx" });
    await run("pg_restore", ["--single-transaction", "--exit-on-error", "--file", sql, file], env);
    await record("restore");
    await restoreSql(cfg, staging, sql, env, async pid => {
      await change(`ALTER DATABASE ${s} ALLOW_CONNECTIONS false`);
      await exclusiveCheck(admin, staging, pid);
      const active = await admin.query("SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname=$1 AND pid=$2) AS present",[staging,pid]);
      if (!active.rows[0]?.present) throw conflict("Restore-Verbindung nicht nachweisbar.","staging-session");
    },expected?restoredSchemaValidation(expected):"");
    if(expected){
      for(const user of databaseLoginNames(expected.role))
        await change(`GRANT CONNECT ON DATABASE ${s} TO ${ident(user)}`);
      // Only the provisioned read-only backup session setting is copied.
      await change(`ALTER ROLE ${ident("einfo_"+expected.role+"_backup")} IN DATABASE ${s} SET default_transaction_read_only=on`);
    }
    const restored = (await admin.query(infoSql,[staging])).rows[0];
    // Some extensions (e.g. PostGIS raster) create database-local GUCs on
    // installation. They must be recreated by the dump, not copied blindly.
    // Do not silently drop target-specific settings which a dump cannot encode.
    if (!restored || restored.datallowconn || checks.some(key=>restored[key]!==true) ||
      JSON.stringify(restored.properties)!==JSON.stringify(original.properties) ||
      (expected && JSON.stringify(restored.acl)!==JSON.stringify(original.acl)) ||
      (original.settings.length && JSON.stringify(restored.settings)!==JSON.stringify(original.settings)))
      throw conflict("Dump reproduziert die Datenbank-Eigenschaften oder DB-spezifischen Einstellungen nicht vollständig.","database-properties");
    // Both DBs must be disconnected. RENAME itself acquires a database-exclusive
    // lock and refuses concurrent sessions; both renames commit together.
    phase="cutover";
    await exclusiveCheck(admin, target, 0, true);
    await exclusiveCheck(admin, staging, 0, true);
    await record("cutover");
    await admin.query("BEGIN");
    try {
      await admin.query(`ALTER DATABASE ${q} RENAME TO ${o}`);
      await admin.query(`ALTER DATABASE ${s} RENAME TO ${q}`);
      unknown = true;
      await admin.query("COMMIT");
      unknown = false;
      swapped = true;
    } catch (e) {
      if (!unknown) await admin.query("ROLLBACK");
      throw e;
    }
    // In a system-package restore the coordinator owns final activation.
    // Both names remain closed; keep the old database until every database
    // and the referenced file set have passed their joint verification.
    if(retainPrevious){
      await record("retained");
      return {target,previous,staging,targetOid,stagingOid};
    }
    // Keep the new target closed until the old database has been removed.
    await record("cleanup");
    try {
      unknown = true;
      await admin.query(`DROP DATABASE ${o}`);
      unknown = false; oldRemoved = true;
    } catch (e) {
      // If DROP definitely failed, recover by atomically reversing the switch.
      // Connection loss/timeout is ambiguous; never guess.
      if (!e.code || !/^[0-9A-Z]{5}$/.test(e.code) || e.code.startsWith("08") || e.code.startsWith("57")) throw e;
      unknown = false;
      await admin.query("BEGIN");
      try {
        await admin.query(`ALTER DATABASE ${q} RENAME TO ${s}`);
        await admin.query(`ALTER DATABASE ${o} RENAME TO ${q}`);
        unknown = true;
        await admin.query("COMMIT");
        unknown = false; swapped = false;
      } catch (reverseError) {
        unknown = true;
        throw reverseError;
      }
      throw e;
    }
    await record("resume");
    unknown = true;
    await admin.query(`ALTER DATABASE ${q} ALLOW_CONNECTIONS true`);
    unknown = false; frozen = false;
    if(expected)await record("verification");else await clear();
  } catch (e) {
    technicalLog("restore","failed",{phase,role:expected?.role,...technicalErrorFields(e)});
    if (unknown || swapped || oldRemoved) throw uncertain();
    try {
      if (created) await admin.query(`DROP DATABASE ${s}`);
      if (frozen) await admin.query(`ALTER DATABASE ${q} ALLOW_CONNECTIONS true`);
      if (locked) await clear();
      technicalLog("restore","rollback");
    } catch { throw uncertain(); }
    // Do not disclose server SQL/errors, credentials, or dump data.
    if (e.status) throw e;
    throw conflict("PostgreSQL-Rücksicherung abgebrochen. Altbestand unverändert. Rechte, Datenbank-Eigenschaften, Speicher und Dump prüfen.");
  } finally {
    await admin.end().catch(() => {});
  }
}


// Only operate on the exact OIDs from a successful retained replacement.
// Names alone cannot prove that a previous restore or operator did not
// replace one of the databases while an operation was interrupted.
export async function finishRetainedReplacement({cfg, replacement, connect, action}){
  const {target,previous,stagingOid,targetOid}=replacement;
  if(target!==cfg.database||!/^einfo_old_[a-f0-9]{24}$/.test(previous)||
     !Number.isSafeInteger(Number(stagingOid))||!Number.isSafeInteger(Number(targetOid))||stagingOid===targetOid||
     !["open","discard"].includes(action))throw uncertain();
  const admin=connect(cfg,"postgres");
  try{
    await admin.connect();
    await admin.query("SET search_path = pg_catalog");
    await admin.query("SET lock_timeout = '5s'");
    const lock=await admin.query("SELECT pg_try_advisory_lock(hashtext('einfo-full-restore'), hashtext($1)) AS locked",[target]);
    if(!lock.rows[0]?.locked)throw uncertain();
    const current=(await admin.query(infoSql,[target])).rows[0];
    const old=(await admin.query(infoSql,[previous])).rows[0];
    if(String(current?.oid)!==String(stagingOid)||String(old?.oid)!==String(targetOid)||old.datallowconn||
       current.datallowconn!==(action==="discard"))throw uncertain();
    await exclusiveCheck(admin,previous,0,true);
    if(action==="open"){
      await exclusiveCheck(admin,target,0,true);
      await admin.query(`ALTER DATABASE ${ident(target)} ALLOW_CONNECTIONS true`);
    }else await admin.query(`DROP DATABASE ${ident(previous)}`);
  }catch(error){
    technicalLog("restore","failed",{phase:action==="open"?"open":"cleanup",...technicalErrorFields(error)});
    throw uncertain();
  }
  finally{await admin.end().catch(()=>{});}
}

// A single-target restore needs the same retention guarantee as a coordinated
// package: no deletion of the original until application verification passes.
// Every transition is recorded before the potentially ambiguous SQL operation.
export async function verifyRetainedReplacement({cfg,replacement,connect,verify,record,finish=finishRetainedReplacement}){
  try{
    await record("open");
    await finish({cfg,replacement,connect,action:"open"});
    await record("verification");
    await verify();
    await record("cleanup");
    await finish({cfg,replacement,connect,action:"discard"});
    await record("resume");
  }catch{throw uncertain();}
}
