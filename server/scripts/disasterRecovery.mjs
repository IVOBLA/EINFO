import fs from "node:fs/promises";
import path from "node:path";
import { stageDisasterRecovery } from "../services/disasterRecoveryPreflight.mjs";
import { restoreSystemPackageUpload } from "../services/manualDatabaseBackup.js";
import { writeRestoreJournal } from "../services/postgresRestoreJournal.js";
import { databaseRegistry } from "../db/runtime.mjs";
import { createConfigIdentityStore } from "../services/configIdentityStore.mjs";
import { createOperationalProtocolLocks } from "../services/operationalProtocolLocks.mjs";
import { readDatabaseBootstrap } from "../db/registry.mjs";
import { assertSupportedArchive } from "../services/postgresRestoreSwap.js";
import { databaseClient, readRestoreArchiveToc } from "../services/postgresRestoreTools.mjs";
import { decryptConfigSecret } from "../db/configSecrets.mjs";

async function preflight([file,sha256,bootstrapFile,stagingRoot,envelopeFile,verifiedBootstrap]) {
  const staged=await stageDisasterRecovery({file,sha256,bootstrapFile,stagingRoot});
  try {
    const required=staged.manifest.items.filter(item=>item.type==="database")
      .reduce((total,item)=>total+Math.max(item.databaseBytes??0,item.bytes),512*1024**2);
    const postgresDisk=await fs.statfs("/var/lib/postgresql");
    if(!Number.isSafeInteger(required)||Number(postgresDisk.bavail)*Number(postgresDisk.bsize)<required)
      throw Object.assign(new Error("Zu wenig Speicherplatz für die PostgreSQL-Wiederherstellung."),{status:400});
    for(const dump of Object.values(staged.databases)){
      const toc=await readRestoreArchiveToc(dump,{PATH:process.env.PATH,LC_ALL:"C"});
      assertSupportedArchive(toc);
      if(!/^\s*\d+;\s+\d+\s+\d+\s+TABLE DATA einfo_meta database_identity /m.test(toc))
        throw Object.assign(new Error("Vollpaket enthält einen unvollständigen EINFO-Datenbankdump."),{status:400});
    }
    console.error(`Vollpaket geprüft (Softwarestand: ${staged.manifest.software?.gitCommit??"älteres Manifest"}).`);
    if(staged.bootstrapEnvelope)await fs.copyFile(staged.bootstrapEnvelope,envelopeFile);
    const target=await fs.lstat(verifiedBootstrap);
    if(!target.isFile()||target.uid!==0||(target.mode&0o777)!==0o600)
      throw new Error("Ungeschütztes Bootstrap-Ziel.");
    await fs.writeFile(verifiedBootstrap,JSON.stringify(staged.bootstrap,null,2)+"\n");
  } finally { await staged.cleanup(); }
}

async function restore([sha256,bytes,dataDir]) {
  const journalFile=path.join(dataDir,"conf","postgres-restore-recovery.json");
  try {
    await fs.lstat(journalFile);
    throw new Error("Eine unterbrochene Rücksicherung erfordert die Kontrolle des Wiederaufnahmeprotokolls.");
  } catch(error) {
    if(error.code!=="ENOENT")throw error;
  }
  const registry=databaseRegistry;
  const {core}=readDatabaseBootstrap();
  async function readStatus(){
    const client=databaseClient(core,core.database);
    try {
      await client.connect();
      const result=await client.query("SELECT active FROM public.scenario_state WHERE singleton");
      return {active:result.rows[0]?.active};
    } finally { await client.end(); }
  }
  const configIdentity=createConfigIdentityStore({read:registry.withConfigDbClient,transaction:registry.configTransaction});
  const protocolLocks=createOperationalProtocolLocks({transaction:registry.coreTransaction});
  const quiesce={
    active:false,
    async enter(){await registry.pauseAndDrain();this.active=true;},
    async verify(){
      await registry.resume();
      await registry.withConfigDbClient(async client=>{
        const {rows}=await client.query("SELECT module,name,key_version,ciphertext FROM public.encrypted_module_secrets");
        for (const row of rows) decryptConfigSecret(row,row.module,row.name);
      });
      await configIdentity.revokeAll();
      await protocolLocks.clearForRestore();
    },
    async leave(beforeRelease){await beforeRelease?.();this.active=false;},
  };
  try {
    const result=await restoreSystemPackageUpload(process.stdin,{
      contentLength:Number(bytes),sha256,trusted:true,dataDir,quiesce,readStatus,
      journal:async record=>{
        await writeRestoreJournal(journalFile,record);
        if(record)console.log(`Recovery: ${record.phase}`);
      },
    });
    console.log(`Recovery: ${result.restoredRoles.join(", ")} und ${result.restoredFiles} Dateien wiederhergestellt.`);
  } finally { await registry.pauseAndDrain(); }
}

const [mode,...args]=process.argv.slice(2);
try {
  if(mode==="preflight")await preflight(args);
  else if(mode==="restore")await restore(args);
  else throw new Error("Unbekannter Recovery-Schritt.");
} catch(error) {
  console.error(error.status===400?error.message:"Recovery-Schritt fehlgeschlagen. Paket, Bootstrap, Speicherplatz und Wiederaufnahmeprotokoll prüfen.");
  process.exitCode=1;
}
