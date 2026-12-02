// Nur manueller Admin-Download; keine periodische Ausführung, kein DB-Backup im Datenverzeichnis.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { loadConfig } from "./postgisConfigStore.js";

let busy = false;
function run(command, args, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { env, shell: false, stdio: ["ignore", "ignore", "pipe"] });
    // stderr kann vertrauliche Verbindungsdetails enthalten, nicht an den Browser geben.
    child.stderr.resume();
    const timer = setTimeout(() => child.kill("SIGKILL"), 3600000);
    child.once("error", err => { clearTimeout(timer); reject(new Error("PostgreSQL-Clientwerkzeug nicht verfügbar", { cause: err })); });
    child.once("close", code => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error("PostgreSQL-Sicherung fehlgeschlagen (Berechtigungen, Speicherplatz und Client-Version prüfen)"));
    });
  });
}
export async function createDatabaseDump() {
  if (busy) throw Object.assign(new Error("Eine Datenbanksicherung läuft bereits"), { status: 409 });
  busy = true;
  let dir;
  const cleanup = async () => {
    try { if (dir) await fs.rm(dir, { recursive: true, force: true }); }
    finally { busy = false; }
  };
  try {
    const cfg = await loadConfig();
    if (!cfg.database || !cfg.user || !cfg.host || !/^[a-zA-Z0-9_.-]+$/.test(cfg.database))
      throw new Error("PostgreSQL-Verbindung nicht vollständig konfiguriert");
    const env = { ...process.env, PGPASSWORD: cfg.password || "", PGSSLMODE: cfg.sslMode === "disabled" ? "disable" : cfg.sslMode, PGCONNECT_TIMEOUT: "10" };
    // Keine Filter für Tabellen oder Schemas. Kein Shell-Parsing.
    dir = await fs.mkdtemp(path.join(os.tmpdir(), "einfo-db-manual-"));
    await fs.chmod(dir, 0o700);
    const file = path.join(dir, "database.dump");
    await run("pg_dump", ["--no-password", "--host", String(cfg.host), "--port", String(cfg.port), "--username", String(cfg.user), "--dbname", cfg.database, "--format=custom", "--file", file], env);
    await run("pg_restore", ["--list", file], env);
    if (!(await fs.stat(file)).size) throw new Error("Datenbanksicherung ist leer");
    return { file, name: "einfo-db-" + new Date().toISOString().replace(/[:.]/g, "-") + ".dump", cleanup };
  } catch (err) { await cleanup(); throw err; }
}
