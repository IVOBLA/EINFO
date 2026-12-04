import { config } from "dotenv";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const serverRoot = path.resolve(__dirname, "..");
// A Fullsetup-managed operator is supplied by systemd, not the app-owned
// dotenv files. Preserve the entire credential/binding tuple, even if partial
// (the restore validator then fails closed rather than mixing credentials).
const restoreKeys = ["EINFO_DB_RESTORE_USER","EINFO_DB_RESTORE_PASSWORD","EINFO_DB_RESTORE_HOST",
  "EINFO_DB_RESTORE_PORT","EINFO_DB_RESTORE_DATABASE"];
const managedRestore = restoreKeys.slice(2).some(key=>process.env[key]!==undefined)
  ? restoreKeys.map(key=>[key,process.env[key]]) : null;

// A managed DB binding is indivisible; dotenv must not override or complete it.
const managedDatabase = (process.env.EINFO_DB_INSTALLATION_ID !== undefined ||
  process.env.EINFO_WMS_CATALOG_TOKEN !== undefined)
  ? Object.fromEntries(Object.entries(process.env).filter(([key]) => key.startsWith("EINFO_DB_"))) : null;
// Managed Linux services must honor the installed .env rather than the
// checkout's development defaults (notably DATA_DIR and HTTPS cookies).
// Keep the historical order for unmanaged development installations.
const managedService = managedDatabase !== null || process.env.NODE_ENV === "production" ||
  process.env.EINFO_WMS_CATALOG_TOKEN !== undefined;
const serviceBinding = managedService ? new Map(
  ["NODE_ENV", "EINFO_WMS_CATALOG_TOKEN", "EINFO_BACKUP_BOOTSTRAP_ENVELOPE"]
    .map(key => [key, process.env[key]])
) : null;
const envFiles = managedService ? ["dot.env", ".ENV", ".env"] : [".env", ".ENV", "dot.env"];
let loaded = false;

for (const file of envFiles) {
  const envPath = path.join(serverRoot, file);
  if (existsSync(envPath)) {
    config({ path: envPath, override: true });
    loaded = true;
  }
}

if (!loaded) {
  config();
}

if (managedRestore) {
  for (const [key,value] of managedRestore) {
    if (value===undefined) delete process.env[key];
    else process.env[key]=value;
  }
}

if (managedDatabase) {
  for (const key of Object.keys(process.env)) {
    if (key.startsWith("EINFO_DB_")) delete process.env[key];
  }
  Object.assign(process.env, managedDatabase);
}

if (serviceBinding) {
  for (const [key, value] of serviceBinding) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}
