// Used by fullinstall as the application OS user; only read-only PostgreSQL queries.
// stdout is redirected to a root-only temporary EnvironmentFile by the installer.
import fs from "node:fs/promises";
import { pathToFileURL } from "node:url";

const localHosts = new Set(["127.0.0.1", "::1", "localhost"]);
const fail = message => new Error(message);

export function operatorConfig(input, cfg) {
  // Keep EnvironmentFile syntax unambiguous. Generate a strong random hex password.
  if (!input || typeof input.user !== "string" || !/^[a-zA-Z_][a-zA-Z0-9_]{0,62}$/.test(input.user) ||
      typeof input.password !== "string" || !/^[a-zA-Z0-9_@%+=:,.~-]{1,256}$/.test(input.password))
    throw fail("Operator-Datei muss Benutzername und Passwort im dokumentierten JSON-Format enthalten.");
  if (input.user === cfg.user || input.user === "postgres")
    throw fail("Einen separaten Restore-Operator verwenden, nicht den EINFO-Login oder postgres.");
  const host = cfg.host ?? "127.0.0.1";
  const port = Number(cfg.port ?? 5432);
  if (!localHosts.has(host) || !Number.isInteger(port) || port < 1 || port > 65535 ||
      typeof cfg.database !== "string" || !/^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,62}$/.test(cfg.database) ||
      ["postgres", "template0", "template1"].includes(cfg.database.toLowerCase()))
    throw fail("Fullsetup unterstützt nur eine lokal konfigurierte EINFO-Zieldatenbank.");
  return {host, port, database:cfg.database, user:input.user, password:input.password,
    sslMode:cfg.sslMode ?? "disabled"};
}

export async function checkOperator(config, connect) {
  const admin = connect(config, "postgres");
  let target;
  try {
    await admin.connect();
    const {rows:[rights]} = await admin.query(`SELECT
      (r.rolsuper OR r.rolcreatedb) AS can_create,
      (r.rolsuper OR pg_has_role(current_user,d.datdba,'USAGE')) AS can_own,
      (r.rolsuper OR pg_has_role(current_user,d.datdba,'MEMBER')) AS can_set_owner,
      r.rolsuper AS superuser
      FROM pg_catalog.pg_database d
      JOIN pg_catalog.pg_roles r ON r.rolname=current_user
      WHERE d.datname=$1 AND d.datallowconn AND NOT d.datistemplate AND d.datconnlimit <> 0`, [config.database]);
    if (!rights?.can_create || !rights.can_own || !rights.can_set_owner)
      throw fail("Restore-Operator benötigt CREATEDB und Eigentümerrechte der Ziel-DB.");
    // PG16+ can grant membership WITHOUT SET; require SET explicitly.
    const {rows:[version]} = await admin.query("SHOW server_version_num");
    if (!rights.superuser && Number(version.server_version_num) >= 160000) {
      const {rows:[permission]} = await admin.query(`SELECT pg_has_role(current_user,datdba,'SET') AS allowed
        FROM pg_catalog.pg_database WHERE datname=$1`,[config.database]);
      if (!permission?.allowed) throw fail("Restore-Operator benötigt SET ROLE auf den Datenbankeigentümer.");
    }
    target = connect(config, config.database);
    await target.connect();
    const {rows:[extensions]} = await target.query(`SELECT COALESCE(bool_or(v.superuser AND NOT v.trusted), false) AS needs_superuser,
      COALESCE(bool_or(v.name IS NULL), false) AS missing_extension
      FROM pg_catalog.pg_extension e
      LEFT JOIN pg_catalog.pg_available_extension_versions v ON v.name=e.extname AND v.version=e.extversion`);
    if (extensions?.missing_extension) throw fail("Installierte Erweiterungsversion fehlt im PostgreSQL-Server.");
    if (extensions?.needs_superuser && !rights.superuser)
      throw fail("Installierte Erweiterungen (z. B. PostGIS) benötigen einen entsprechend autorisierten Restore-Operator.");
    return {superuser:rights.superuser};
  } finally {
    await target?.end().catch(()=>{});
    await admin.end().catch(()=>{});
  }
}

export function environmentFile(config) {
  return [
    ["EINFO_DB_RESTORE_USER",config.user],
    ["EINFO_DB_RESTORE_PASSWORD",config.password],
    ["EINFO_DB_RESTORE_HOST",config.host],
    ["EINFO_DB_RESTORE_PORT",config.port],
    ["EINFO_DB_RESTORE_DATABASE",config.database]
  ].map(([key,value])=>`${key}=${value}\n`).join("");
}

async function main() {
  let config;
  try {
    const chunks=[];
    for await (const chunk of process.stdin) {
      chunks.push(chunk);
      if (chunks.reduce((sum,c)=>sum+c.length,0)>8192) throw fail("Operator-Datei zu groß.");
    }
    config = operatorConfig(JSON.parse(Buffer.concat(chunks).toString("utf8")), JSON.parse(await fs.readFile(process.argv[2], "utf8")));
  } catch {
    console.error("Restore-Operator: ungültige Operator-Datei oder lokale Datenbank-Konfiguration (siehe Dokumentation).");
    process.exitCode=1; return;
  }
  try {
    const {default:pg}=await import("pg");
    const result=await checkOperator(config,(cfg,database)=>new pg.Client({
      host:cfg.host,port:cfg.port,database,user:cfg.user,password:cfg.password,
      ssl:cfg.sslMode==="disabled"?false:{rejectUnauthorized:cfg.sslMode==="verify-full"},
      connectionTimeoutMillis:10000,query_timeout:10000
    }));
    if (result.superuser) console.error("WARN: Restore-Operator ist Cluster-Superuser; nur im kontrollierten Wartungsfenster aktivieren!");
    process.stdout.write(environmentFile(config));
  } catch (e) {
    // Never print raw driver messages or connection parameters.
    const known = ["Installierte Erweiterungsversion fehlt im PostgreSQL-Server.", "Restore-Operator benötigt CREATEDB und Eigentümerrechte der Ziel-DB.",
      "Restore-Operator benötigt SET ROLE auf den Datenbankeigentümer.",
      "Installierte Erweiterungen (z. B. PostGIS) benötigen einen entsprechend autorisierten Restore-Operator."];
    console.error(known.includes(e?.message)?e.message:"Restore-Operator: Verbindung oder Rechteprüfung fehlgeschlagen.");
    process.exitCode=1;
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv[2] === "--data-root") {
    const {DATA_ROOT}=await import("../utils/pdfPaths.mjs");
    process.stdout.write(DATA_ROOT+"\n");
  } else await main();
}
