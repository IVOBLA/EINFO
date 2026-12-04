// Read-only startup diagnosis. Does not create, migrate or repair anything.
import "../utils/loadEnv.mjs";
import { databaseRegistry } from "../db/runtime.mjs";
import { readDatabaseBootstrap } from "../db/registry.mjs";

try {
  readDatabaseBootstrap();
  for(const [role,check] of [
    ["Core",databaseRegistry.withCoreDbClient],
    ["Config",databaseRegistry.withConfigDbClient],
    ["Geo",databaseRegistry.withGeoDbClient],
  ]){
    await check(()=>undefined);
    console.log(`[EINFO-DB] ${role}: Identität, Schemaversion und Anmeldung geprüft.`);
  }
} catch (err) {
  console.error("[EINFO-DB] "+(err.code==="EINFO_DATABASE_UNAVAILABLE"?err.message:"Datenbankprüfung fehlgeschlagen.")+
    " Nur eine isolierte Neuinstallation mit Installer-Bootstrap starten; keine Ersatz-ID oder Altdatenmigration.");
  process.exitCode=1;
} finally {
  await databaseRegistry.pauseAndDrain();
}
