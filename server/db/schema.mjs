// Installer/upgrade-only schema management. The client must be connected as
// schema owner, never as a runtime application login.
import { ARCHITECTURE_VERSION, assertDatabaseRole, databaseName } from "./registry.mjs";

export async function applyDatabaseMigrations(client, { role, installationId, migrations }) {
  assertDatabaseRole(role);
  if (typeof installationId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(installationId)) {
    throw new Error("Ungültige Installations-ID");
  }
  installationId = installationId.toLowerCase();
  if (!Array.isArray(migrations) || !migrations.length || migrations.some((m, i) =>
    m.version !== i + 1 || typeof m.up !== "function" || typeof m.description !== "string" || !m.description.trim())) {
    throw new Error("Migrationen müssen lückenlos und versioniert sein");
  }
  await client.query("BEGIN");
  try {
    await client.query("SELECT pg_advisory_xact_lock(71356, 301)");
    const name = await client.query("SELECT current_database() AS name");
    if (name.rows[0]?.name !== databaseName(role)) throw new Error("Falsches Schema-Installationsziel");
    const marker = await client.query("SELECT to_regclass('einfo_meta.database_identity') AS identity");
    if (!marker.rows[0]?.identity) {
      // Refuse to claim an existing/foreign DB. Non-system schemas or user
      // objects/extensions in public mean this is not an empty installation.
      const existing = await client.query(`SELECT EXISTS (
        SELECT 1 FROM pg_namespace
         WHERE nspname NOT IN ('public','pg_catalog','information_schema')
           AND nspname NOT LIKE 'pg_toast%' AND nspname NOT LIKE 'pg_temp_%'
        UNION ALL
        SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public'
        UNION ALL
        SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public'
        UNION ALL
        SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public'
        UNION ALL
        SELECT 1 FROM pg_extension WHERE extname <> 'plpgsql'
      ) AS has_objects`);
      if (existing.rows[0]?.has_objects !== false) throw new Error("Nicht leere, fremde oder unvollständig identifizierte Datenbank; keine Änderungen");
      await client.query(`CREATE SCHEMA einfo_meta;
        REVOKE ALL ON SCHEMA einfo_meta FROM PUBLIC;
        CREATE TABLE einfo_meta.database_identity (
          singleton boolean PRIMARY KEY CHECK(singleton),
          logical_role text NOT NULL CHECK(logical_role IN ('core','geo','config')),
          installation_id uuid NOT NULL,
          architecture_version integer NOT NULL CHECK(architecture_version > 0),
          schema_version integer NOT NULL CHECK(schema_version >= 0)
        );
        CREATE TABLE einfo_meta.schema_versions (
          version integer PRIMARY KEY CHECK(version > 0),
          description text NOT NULL,
          installed_at timestamptz NOT NULL DEFAULT clock_timestamp()
        );
        REVOKE ALL ON ALL TABLES IN SCHEMA einfo_meta FROM PUBLIC;`);
      await client.query(`INSERT INTO einfo_meta.database_identity
        (singleton, logical_role, installation_id, architecture_version, schema_version)
        VALUES (true, $1, $2, $3, 0)`, [role, installationId, ARCHITECTURE_VERSION]);
    }
    const identity = await client.query(`SELECT logical_role, installation_id::text,
      architecture_version, schema_version FROM einfo_meta.database_identity WHERE singleton FOR UPDATE`);
    const row = identity.rows[0];
    if (identity.rows.length !== 1 || row.logical_role !== role || row.installation_id !== installationId ||
      row.architecture_version !== ARCHITECTURE_VERSION || !Number.isInteger(row.schema_version) ||
      row.schema_version < 0 || row.schema_version > migrations.length) {
      throw new Error("Inkompatible Datenbankidentität oder Schemaversion; keine Änderungen");
    }
    const history = await client.query("SELECT version, description FROM einfo_meta.schema_versions ORDER BY version");
    if (history.rows.length !== row.schema_version || history.rows.some((v, i) =>
      v.version !== migrations[i].version || v.description !== migrations[i].description)) {
      throw new Error("Inkonsistente Schema-Versionshistorie");
    }
    for (const migration of migrations.slice(row.schema_version)) {
      await migration.up(client);
      await client.query("INSERT INTO einfo_meta.schema_versions(version, description) VALUES ($1, $2)", [migration.version, migration.description]);
      await client.query("UPDATE einfo_meta.database_identity SET schema_version=$1 WHERE singleton", [migration.version]);
    }
    await client.query("COMMIT");
    return migrations.length;
  } catch (error) {
    try { await client.query("ROLLBACK"); } catch { /* installer must close connection */ }
    throw error;
  }
}
