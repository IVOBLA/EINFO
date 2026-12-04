// Explicit opt-in for a NEW, local development PostgreSQL/PostGIS cluster.
// Never invoked by application startup. Never adopts or upgrades databases.
import pg from "pg";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { provisionDatabaseArchitecture } from "../db/provision.mjs";

let admin, output, runtimeOutput;
try {
  const [, , flag, outputPath, ...extras]=process.argv;
  const port=Number(process.env.EINFO_DEV_PG_PORT);
  const user=process.env.EINFO_DEV_PG_ADMIN_USER;
  const password=process.env.EINFO_DEV_PG_ADMIN_PASSWORD;
  if(flag!=="--fresh-local-development"||!outputPath||extras.length||
    !Number.isInteger(port)||port<1||port>65535||!user||!password)
    throw Error("Aufruf/Anmeldedaten fehlen.");
  const target=path.resolve(outputPath);
  const repo=fileURLToPath(new URL("../../",import.meta.url));
  const parent=await fs.realpath(path.dirname(target));
  const canonical=path.join(parent,path.basename(target));
  const relative=path.relative(repo,canonical);
  if(!relative.startsWith(".."+path.sep)&&relative!==".."&&!path.isAbsolute(relative))
    throw Error("Bootstrap muss außerhalb des Repositorys liegen.");
  // Reserve before doing any database work. Never overwrite a credential file.
  output=await fs.open(canonical,"wx",0o600);
  runtimeOutput=await fs.open(canonical+".runtime.env","wx",0o600);
  const options={host:"127.0.0.1",port,user,password,database:"postgres",connectionTimeoutMillis:5000};
  admin=new pg.Client(options);
  await admin.connect();
  const connectOwner=async database=>{
    const client=new pg.Client({...options,database});
    await client.connect();
    return client;
  };
  const env=await provisionDatabaseArchitecture({admin,connectOwner,port});
  // Newly generated keys are strictly installer-controlled; no admin credentials.
  await output.writeFile(Object.entries(env).map(([key,value])=>key+"="+value+"\n").join(""));
  await output.sync();
  await runtimeOutput.writeFile(Object.entries(env).filter(([key])=>!key.startsWith("EINFO_DB_IMPORT_")).map(([key,value])=>key+"="+value+"\n").join(""));
  await runtimeOutput.sync();
  console.log("[EINFO-DB] Neue lokale Entwicklungsdatenbanken angelegt. Bootstrap und separate .runtime.env geschützt aufbewahren; nur .runtime.env an die Anwendung übergeben.");
} catch {
  console.error("[EINFO-DB] Entwicklungssetup fehlgeschlagen. Ausschließlich einen neuen isolierten lokalen Cluster, explizite Administrator-Anmeldedaten und eine neue private Bootstrap-Datei verwenden. Keine automatische Reparatur.");
  process.exitCode=1;
} finally {
  await output?.close();
  await runtimeOutput?.close();
  await admin?.end().catch(()=>{});
}
