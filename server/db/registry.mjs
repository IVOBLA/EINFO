// Shared, explicit PostgreSQL targets for the three-database architecture.
// No implicit PGDATABASE/PGUSER defaults, URI override or cross-role fallback.
import { createHash } from "node:crypto";

export const DATABASE_ROLES = Object.freeze(["core", "geo", "config"]);
export const ARCHITECTURE_VERSION = 1;
// Exact role-specific supported versions. Backup and restore operators must
// verify the same version as the application, not a global constant.
export const DATABASE_SCHEMA_VERSIONS = Object.freeze({core:33, config:48, geo:6});
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ROLE_NAME = /^[a-z_][a-z0-9_]{0,62}$/;

function fail(message) {
  return Object.assign(new Error(message), { code: "EINFO_DATABASE_UNAVAILABLE", status: 503 });
}

export function assertDatabaseRole(role) {
  if (!DATABASE_ROLES.includes(role)) throw new TypeError("Unbekannte logische Datenbankrolle");
  return role;
}

export function databaseName(role) {
  return `einfo_${assertDatabaseRole(role)}`;
}

function integer(value, fallback, min, max, label) {
  const n = value == null || value === "" ? fallback : Number(value);
  if (!Number.isSafeInteger(n) || n < min || n > max) throw fail(`Ungültiger Wert für ${label}`);
  return n;
}

/** Bootstrap is exclusively sourced from the process environment (systemd
 * EnvironmentFile/Windows dev). It is not read from application data or HTTP.
 * Pass a filtered env and an explicit subset of roles for dedicated workers.
 */
export function readDatabaseBootstrap(env = process.env, roles = DATABASE_ROLES) {
  const installationId = env.EINFO_DB_INSTALLATION_ID;
  if (typeof installationId !== "string" || !UUID.test(installationId)) {
    throw fail("EINFO-Datenbank-Installations-ID fehlt oder ist ungültig");
  }
  const host = env.EINFO_DB_HOST;
  if (typeof host !== "string" || !host.trim() || host.includes("\0")) throw fail("EINFO-Datenbankhost fehlt");
  const port = integer(env.EINFO_DB_PORT, 5432, 1, 65535, "Datenbankport");
  const sslMode = env.EINFO_DB_SSL_MODE || "disabled";
  if (!["disabled", "verify-full"].includes(sslMode)) throw fail("Ungültiger Datenbank-TLS-Modus");
  const targets = {};
  const users = new Set();
  for (const role of roles) {
    assertDatabaseRole(role);
    const prefix = `EINFO_DB_${role.toUpperCase()}_`;
    const user = env[prefix + "USER"];
    const password = env[prefix + "PASSWORD"];
    if (typeof user !== "string" || !ROLE_NAME.test(user) || users.has(user)) {
      throw fail(`Getrennte Runtime-Rolle für ${role} erforderlich`);
    }
    if (typeof password !== "string" || !password || password.includes("\0")) {
      throw fail(`Datenbank-Zugangsdaten für ${role} fehlen`);
    }
    users.add(user);
    targets[role] = Object.freeze({
      role, installationId: installationId.toLowerCase(), host, port,
      database: databaseName(role), user, password, sslMode,
      max: integer(env[prefix + "POOL_MAX"], role === "core" ? 8 : 4, 1, 16, `${role}-Poolgröße`),
      statementTimeoutMs: integer(env[prefix + "STATEMENT_TIMEOUT_MS"], role === "geo" ? 120000 : 5000, 100, 120000, `${role}-SQL-Timeout`),
    });
  }
  return Object.freeze(targets);
}

/** Safe status view. No password, URI, raw client error, or fingerprint. */
export function publicDatabaseTarget(target) {
  const { role, host, port, database, sslMode, max } = target;
  return { role, host, port, database, sslMode, max };
}

function fingerprint(target) {
  return createHash("sha256").update(JSON.stringify(target)).digest("hex");
}

export async function verifyDatabaseIdentity(client, target, { minSchemaVersion = DATABASE_SCHEMA_VERSIONS[assertDatabaseRole(target.role)], maxSchemaVersion = minSchemaVersion } = {}) {
  let result;
  try {
    result = await client.query(`SELECT current_database() AS database, logical_role,
      architecture_version, installation_id::text, schema_version
      FROM einfo_meta.database_identity WHERE singleton = true`);
  } catch {
    throw fail(`Datenbankidentität für ${target.role} konnte nicht geprüft werden`);
  }
  const row = result.rows[0];
  if (result.rows.length !== 1 || row.database !== target.database ||
      row.logical_role !== target.role || row.architecture_version !== ARCHITECTURE_VERSION ||
      row.installation_id !== target.installationId ||
      !Number.isInteger(row.schema_version) || row.schema_version < minSchemaVersion ||
      row.schema_version > maxSchemaVersion) {
    throw fail(`Falsche oder inkompatible Datenbankidentität für ${target.role}`);
  }
  return row.schema_version;
}

/** Transaction helper. A failed rollback must discard the physical connection. */
async function runTransaction(client, fn, discard, rollbackOnly=false) {
  try { await client.query("BEGIN"); }
  catch (error) { discard(); throw error; }
  if(rollbackOnly){
    let result, failure, failed=false;
    try{result=await fn(client);}catch(error){failed=true;failure=error;}
    try{await client.query("ROLLBACK");}
    catch(error){discard();throw Object.assign(Error("Core-Rollback nicht bestätigt",{cause:error}),{code:"EINFO_ROLLBACK_UNCONFIRMED",status:503});}
    if(failed)throw failure;
    return result;
  }
  try {
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    try { await client.query("ROLLBACK"); }
    catch { discard(); }
    throw error;
  }
}

/** One bounded pool per logical role; independent identities and credentials.
 * Pool is injected so the server and stand-alone chatbot can use their own pg
 * package. Registry owns all connections and supports explicit maintenance.
 */
export function createDatabaseRegistry({ Pool, loadTargets, roles = DATABASE_ROLES, schemaVersions = {}, onConfigCacheInvalidation = null }) {
  const allowed = new Set(roles.map(assertDatabaseRole));
  const targets = loadTargets ?? (() => readDatabaseBootstrap(process.env, [...allowed]));
  const active = new Map();
  const draining = new Set();
  const subscriptions=new WeakSet();
  let paused = false;
  let generation = 0;

  function drain(entry) {
    const pending = Promise.resolve().then(() => entry.pool.end());
    draining.add(pending);
    // Keep failed drains visible; maintenance must not silently reopen.
    pending.then(() => draining.delete(pending), () => {});
    return pending;
  }

  function getEntry(role) {
    assertDatabaseRole(role);
    if (!allowed.has(role)) throw fail(`Datenbankrolle ${role} nicht freigegeben`);
    if (paused) throw fail("Datenbankwartung aktiv");
    const target = targets()[role];
    if (!target || target.role !== role || target.database !== databaseName(role)) {
      throw fail(`Ungültiges Datenbankziel für ${role}`);
    }
    const key = fingerprint(target);
    let entry = active.get(role);
    if (entry?.key === key) return entry;
    if (entry) {
      active.delete(role);
      drain(entry).catch(() => {});
    }
    const pool = new Pool({
      host: target.host, port: target.port, database: target.database, user: target.user,
      password: target.password, ssl: target.sslMode === "verify-full" ? { rejectUnauthorized: true } : false,
      max: target.max, idleTimeoutMillis: 30000, connectionTimeoutMillis: 5000,
      statement_timeout: target.statementTimeoutMs, application_name: `einfo-${role}`,
      // Never inherit a user-controlled PostgreSQL search_path.
      // Kurze Abfragen: Die JIT-Übersetzung der Board-Abfrage dauerte 4,3 s statt 0,06 s und lief unter Last
      // in das SQL-Zeitlimit. Nur lange Geodaten-Abfragen dürfen sie weiterhin nutzen.
      options: "-c search_path=pg_catalog,public"+(role==="geo"?"":" -c jit=off"),
    });
    // pg emits errors on idle clients; avoid leaking secrets or crashing the worker.
    pool.on("error", () => {if(role==="config"&&onConfigCacheInvalidation)onConfigCacheInvalidation?.();});
    const clients=new Set();
    pool.on("remove",client=>{
      clients.delete(client);
      if(role==="config")onConfigCacheInvalidation?.();
    });
    entry = { pool, target, key, clients };
    active.set(role, entry);
    return entry;
  }

  // Explicit lease for existing services with multi-query transactions.
  // It is never an unchecked pg.Pool and cannot select a target dynamically.
  async function acquire(role) {
    const entry = getEntry(role);
    const epoch = generation;
    let client;
    let discard = false;
    try {
      try { client = await entry.pool.connect(); }
      catch { throw fail(`Datenbank ${role} nicht erreichbar`); }
      if (paused || generation !== epoch || active.get(role) !== entry) {
        throw fail("Datenbankverbindung wurde während der Anforderung gewechselt");
      }
      entry.clients.add(client);
      const schemaVersion = schemaVersions[role] ?? DATABASE_SCHEMA_VERSIONS[role];
      try {
        await verifyDatabaseIdentity(client, entry.target, {
          minSchemaVersion: schemaVersion, maxSchemaVersion: schemaVersion,
        });
        if(role==="config"&&onConfigCacheInvalidation&&!subscriptions.has(client)){
          // Use existing verified pooled connections, not a separate listener
          // that would survive maintenance or block a database restore.
          client.on("notification",event=>{if(event.channel==="einfo_config_cache")onConfigCacheInvalidation?.(event.payload);});
          await client.query("LISTEN einfo_config_cache");
          subscriptions.add(client);
        }
      } catch (error) { discard = true; throw error; }
      if (paused || generation !== epoch || active.get(role) !== entry) {
        throw fail("Datenbankwartung aktiv");
      }
      return client;
    } catch (error) {
      client?.release(discard);
      throw error;
    }
  }

  async function withClient(role, fn, transactional = false) {
    const client = await acquire(role);
    let discard = false;
    try {
      return transactional
        ? await runTransaction(client, fn, () => { discard = true; }, transactional==="rollback")
        : await fn(client);
    } finally { client.release(discard); }
  }

  function facade(role) {
    return Object.freeze({
      connect: () => acquire(role),
      query: (...args) => withClient(role, client => client.query(...args)),
    });
  }

  let shutdown;
  async function pauseAndDrain() {
    if (shutdown) return shutdown;
    paused = true;
    onConfigCacheInvalidation?.();
    generation++;
    // Block new acquisitions before draining the current and retired pools.
    const entries = [...active.values()];
    active.clear();
    for (const entry of entries) drain(entry);
    shutdown = Promise.all([...draining]);
    return shutdown;
  }

  async function resume() {
    if (!paused) return;
    await shutdown; // Failed drain is fail-closed.
    shutdown = undefined;
    onConfigCacheInvalidation?.();
    paused = false;
  }

  // Admission snapshot only. The persistent SQL barriers remain responsible
  // for writes by connections that arrive after this check. Pool membership
  // comes from the actual clients, never from a caller-selected application_name.
  async function noForeignSessions(){
    if(paused||draining.size||!DATABASE_ROLES.every(role=>allowed.has(role)))return false;
    const epoch=generation;
    const checks=await Promise.all(DATABASE_ROLES.map(role=>withClient(role,async client=>{
      const entry=active.get(role);
      if(!entry?.clients.has(client))return false;
      const ids=[...entry.clients].map(c=>c.processID);
      if(!ids.length||ids.some(id=>!Number.isSafeInteger(id)||id<=0))return false;
      // Other roles can have masked backend_type. Treat unknown as busy.
      const {rows}=await client.query(`SELECT pg_backend_pid() AS own,
        NOT EXISTS (SELECT 1 FROM pg_catalog.pg_stat_activity
          WHERE datname=current_database() AND NOT (pid=ANY($1::int[]))
          AND (backend_type IS NULL OR backend_type NOT IN ('autovacuum worker','parallel worker'))) AS idle`,[ids]);
      return rows.length===1&&rows[0].own===client.processID&&rows[0].idle===true&&
        entry===active.get(role)&&entry.clients.has(client);
    })));
    return !paused&&!draining.size&&epoch===generation&&checks.every(ok=>ok===true);
  }

  return Object.freeze({
    corePool: facade("core"),
    geoPool: facade("geo"),
    configPool: facade("config"),
    withCoreDbClient: fn => withClient("core", fn),
    withGeoDbClient: fn => withClient("geo", fn),
    withConfigDbClient: fn => withClient("config", fn),
    coreTransaction: fn => withClient("core", fn, true),
    coreRollbackTransaction: fn => withClient("core", fn, "rollback"),
    geoTransaction: fn => withClient("geo", fn, true),
    configTransaction: fn => withClient("config", fn, true),
    pauseAndDrain, resume, noForeignSessions,
  });
}
