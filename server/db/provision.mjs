// Installer-only orchestration. Never called from an HTTP route or runtime pool.
// A partially provisioned/foreign cluster is deliberately not auto-repaired.
import { randomUUID, randomBytes, pbkdf2Sync, createHmac, createHash } from "node:crypto";
import { DATABASE_ROLES, databaseName, readDatabaseBootstrap, verifyDatabaseIdentity } from "./registry.mjs";
import { applyDatabaseMigrations } from "./schema.mjs";
import { migrationsForRole } from "./migrations.mjs";
import { grantRuntimePrivileges, grantBackupPrivileges } from "./permissions.mjs";

const accounts = Object.freeze([
  { role: "core", name: "einfo_core_runtime", prefix: "CORE" },
  { role: "geo", name: "einfo_geo_runtime", prefix: "GEO" },
  { role: "config", name: "einfo_config_runtime", prefix: "CONFIG" },
  { role: "geo", name: "einfo_geo_chatbot", prefix: "CHATBOT_GEO", chatbot: true },
  { role: "config", name: "einfo_config_chatbot", prefix: "CHATBOT_CONFIG", chatbot: true },
  { role: "geo", name: "einfo_geo_importer", prefix: "IMPORT", importer: true },
  ...DATABASE_ROLES.map(role=>({role,name:`einfo_${role}_backup`,prefix:`BACKUP_${role.toUpperCase()}`,backup:true})),
]);
const id = value => {
  if (!/^[a-z_][a-z0-9_]{0,62}$/.test(value)) throw new Error("Ungültige Installationskennung");
  return '"' + value + '"';
};
const key = (account, suffix) => `EINFO_DB_${account.prefix}_${suffix}`;
const secret = () => randomBytes(32).toString("hex");
function makeBootstrap({ host, port }) {
  const env = { EINFO_DB_INSTALLATION_ID: randomUUID(), EINFO_DB_HOST: host,
    EINFO_DB_PORT: String(port), EINFO_DB_SSL_MODE: "disabled", EINFO_DB_CONFIG_SECRET_KEY:secret() };
  for (const account of accounts) {
    env[key(account,"USER")] = account.name;
    env[key(account,"PASSWORD")] = secret();
  }
  return env;
}

export function validateProvisionedBootstrap(env,{allowMissingSecretKey=false}={}) {
  const targets = readDatabaseBootstrap(env);
  const passwords = new Set();
  for (const account of accounts) {
    const password = env[key(account,"PASSWORD")];
    if (env[key(account,"USER")] !== account.name || !/^[a-f0-9]{64}$/.test(password) || passwords.has(password))
      throw new Error("Installations-Bootstrap unvollständig oder abweichend");
    passwords.add(password);
  }
  const configSecretKey=env.EINFO_DB_CONFIG_SECRET_KEY;
  if(!(allowMissingSecretKey&&configSecretKey===undefined)&&
    (typeof configSecretKey!=="string"||!/^[a-f0-9]{64}$/.test(configSecretKey)||passwords.has(configSecretKey)))
    throw new Error("Installations-Schlüssel fehlt oder ist ungültig");
  return targets;
}

// Store a SCRAM verifier rather than include a cleartext password in role DDL.
function scramVerifier(password) {
  const salt = randomBytes(16);
  const iterations = 4096;
  const salted = pbkdf2Sync(password, salt, iterations, 32, "sha256");
  const clientKey = createHmac("sha256", salted).update("Client Key").digest();
  const storedKey = createHash("sha256").update(clientKey).digest("base64");
  const serverKey = createHmac("sha256", salted).update("Server Key").digest("base64");
  return `SCRAM-SHA-256$${iterations}:${salt.toString("base64")}$${storedKey}:${serverKey}`;
}

async function grantImporter(client, account) {
  const importer = id(account.name);
  const readers = accounts.filter(a=>a.role==="geo" && !a.importer && !a.backup).map(a=>id(a.name)).join(", ");
  // Hold the shared gate until the surrounding grant transaction commits.
  if((await client.query("SELECT einfo_meta.maintenance_idle() AS idle")).rows[0]?.idle!==true)
    throw Error("Geo-Wartung aktiv, Importberechtigungen unverändert");
  await client.query(`GRANT CONNECT ON DATABASE einfo_geo TO ${importer};
    GRANT USAGE ON SCHEMA einfo_meta TO ${importer};
    GRANT SELECT ON TABLE einfo_meta.database_identity TO ${importer};
    GRANT EXECUTE ON FUNCTION einfo_meta.maintenance_idle() TO ${importer};
    GRANT USAGE, CREATE ON SCHEMA public, einfo TO ${importer};
    GRANT SELECT ON public.spatial_ref_sys TO ${importer};
    GRANT USAGE ON SCHEMA public, einfo TO ${readers};
    ALTER DEFAULT PRIVILEGES FOR ROLE ${importer} IN SCHEMA public, einfo
      GRANT SELECT ON TABLES TO ${readers};
    ALTER DEFAULT PRIVILEGES FOR ROLE ${importer} IN SCHEMA public, einfo
      GRANT SELECT ON TABLES TO einfo_geo_backup;
    ALTER DEFAULT PRIVILEGES FOR ROLE ${importer} IN SCHEMA public, einfo
      GRANT SELECT ON SEQUENCES TO einfo_geo_backup`);
}

/** admin: dedicated installer connection to maintenance DB
 * connectOwner: opens a separate privileged client to the fixed named DB.
 * A fresh cluster accepts a supplied bootstrap only in explicit recovery mode.
 */
export async function provisionDatabaseArchitecture({admin, connectOwner, suppliedBootstrap=null,
    host="127.0.0.1", port=5432, allowFresh=true, recovery=false, resumeRecovery=false}) {
  await admin.query("SELECT pg_advisory_lock(71356, 399)");
  try {
    const version = Number((await admin.query("SHOW server_version_num")).rows[0]?.server_version_num);
    if (!Number.isInteger(version) || version<150000) throw new Error("PostgreSQL 15 oder neuer erforderlich");
    const names = DATABASE_ROLES.map(databaseName);
    const found = (await admin.query("SELECT datname FROM pg_database WHERE datname=ANY($1::text[])", [[...names,"einfo_osm"]])).rows.map(row=>row.datname);
    const roles = (await admin.query("SELECT rolname FROM pg_roles WHERE rolname=ANY($1::text[])", [accounts.map(a=>a.name)])).rows.map(row=>row.rolname);
    if (found.includes("einfo_osm")) throw new Error("Altdatenbank gefunden; keine automatische Umstellung");
    const fresh = !found.length && !roles.length;
    if (!fresh && recovery && !resumeRecovery) throw new Error("Recovery benötigt einen leeren EINFO-Datenbankcluster.");
    if (!fresh && (!suppliedBootstrap || found.length!==names.length || roles.length!==accounts.length))
      throw new Error("Fremdes oder unvollständiges Installationsziel; keine Änderungen");
    if (fresh && !allowFresh) throw new Error("Upgrade benötigt eine vorhandene Drei-Datenbank-Installation");
    if (fresh && suppliedBootstrap && !recovery) throw new Error("Bootstrap ohne zugehörige Datenbanken; keine automatische Neuanlage");
    if (recovery && !suppliedBootstrap) throw new Error("Recovery-Bootstrap erforderlich");
    const env = suppliedBootstrap ? {...suppliedBootstrap} : makeBootstrap({host,port});
    const targets = validateProvisionedBootstrap(env,{allowMissingSecretKey:!fresh&&!recovery});
    if (!fresh) {
      // Check all identities before changing any database or grant.
      for (const role of DATABASE_ROLES) {
        const owner = await connectOwner(databaseName(role));
        try { await verifyDatabaseIdentity(owner,targets[role],{minSchemaVersion:1,maxSchemaVersion:migrationsForRole(role).length}); }
        finally { await owner.end(); }
      }
      if(env.EINFO_DB_CONFIG_SECRET_KEY===undefined){
        // Only an already identified pre-secret installation can receive its first key.
        // Never replace a missing key if existing ciphertext needs it.
        const owner=await connectOwner("einfo_config");
        try {
          const hasSecrets=(await owner.query("SELECT EXISTS(SELECT 1 FROM public.encrypted_module_secrets) AS present")).rows[0].present;
          if(hasSecrets)throw Error("Config-Schlüssel fehlt bei vorhandenen Secrets");
        } finally { await owner.end(); }
        env.EINFO_DB_CONFIG_SECRET_KEY=secret();
      }
    } else {
      // No automatic destructive rollback on failure. A partial setup stays
      // unready and must be investigated by the installer operator.
      for (const account of accounts) {
        await admin.query(`CREATE ROLE ${id(account.name)} LOGIN PASSWORD '${scramVerifier(env[key(account,"PASSWORD")])}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS`);
      }
      for (const name of names) {
        await admin.query(`CREATE DATABASE ${id(name)} TEMPLATE template0`);
        await admin.query(`REVOKE CONNECT, TEMPORARY ON DATABASE ${id(name)} FROM PUBLIC`);
      }
    }
    for (const role of DATABASE_ROLES) {
      const owner = await connectOwner(databaseName(role));
      try {
        await applyDatabaseMigrations(owner,{role,installationId:env.EINFO_DB_INSTALLATION_ID,migrations:migrationsForRole(role)});
        await owner.query("BEGIN");
        try {
          for (const account of accounts.filter(a=>a.role===role && !a.importer && !a.backup)) {
            await grantRuntimePrivileges(owner,{role,user:account.name,chatbot:!!account.chatbot});
          }
          await grantBackupPrivileges(owner,{role,user:accounts.find(a=>a.role===role&&a.backup).name});
          if(role==="geo") await grantImporter(owner,accounts.find(a=>a.importer));
          await owner.query("COMMIT");
        } catch(error) {
          await owner.query("ROLLBACK");
          throw error;
        }
      } finally { await owner.end(); }
    }
    return env;
  } finally {
    await admin.query("SELECT pg_advisory_unlock(71356, 399)");
  }
}
