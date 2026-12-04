// Administrative allowlist. Never accept a physical DB name, DSN or schema
// from HTTP or a scheduler. Geo and confirmed web places are strictly manual.
import {coreBackupStatusEnvironment} from "../services/backupPressure.mjs";
import { readDatabaseBootstrap } from "./registry.mjs";
export const BACKUP_TARGETS=Object.freeze(["core","config","geo","webplaces"]);
export const BACKUP_KINDS=Object.freeze(["manual","scheduled-internal","scheduled-external"]);
const fail=(message,status=400)=>Object.assign(new Error(message),{status});
export function backupDatabaseTarget(target,kind,env=process.env){
  if(!BACKUP_TARGETS.includes(target)||!BACKUP_KINDS.includes(kind))throw fail("Unzulässiges Sicherungsziel oder Ausführungsart");
  if((target==="geo"||target==="webplaces")&&kind!=="manual")throw fail("Geo und bestätigte Web-Orte dürfen ausschließlich manuell gesichert werden",409);
  const role=target==="webplaces"?"geo":target;
  const cfg=readDatabaseBootstrap(env,[role])[role];
  const prefix=`EINFO_DB_BACKUP_${role.toUpperCase()}_`;
  const user=env[prefix+"USER"],password=env[prefix+"PASSWORD"];
  if(user!==`einfo_${role}_backup`||typeof password!=="string"||!password||password.includes("\0")||password===cfg.password)
    throw fail("Separate Backup-Zugangsdaten fehlen",503);
  return {...cfg,user,password,target,kind,partial:target==="webplaces"};
}

export function backupWorkerEnvironment(cfg,source=process.env){
  const allowed=["PATH","SystemRoot","WINDIR","EINFO_PG_BIN_DIR","EINFO_BACKUP_MAX_BYTES","EINFO_BACKUP_RESERVE_BYTES",
    "EINFO_BACKUP_TIMEOUT_MS","EINFO_BACKUP_MIN_RAM_MIB","EINFO_BACKUP_MAX_LOAD_PER_CPU","EINFO_BACKUP_MAX_IO_PSI","EINFO_BACKUP_MAX_LOOP_P99_MS","EINFO_BACKUP_MAX_HTTP_P95_MS","EINFO_BACKUP_MAX_ERROR_RATE","EINFO_BACKUP_MAX_DB_CONNECTIONS"];
  const env=Object.fromEntries(allowed.filter(k=>source[k]!==undefined).map(k=>[k,source[k]]));
  return {...env,...coreBackupStatusEnvironment(),EINFO_DB_INSTALLATION_ID:cfg.installationId,EINFO_DB_HOST:cfg.host,EINFO_DB_PORT:String(cfg.port),
    EINFO_DB_SSL_MODE:cfg.sslMode,[`EINFO_DB_${cfg.role.toUpperCase()}_USER`]:cfg.user,
    [`EINFO_DB_${cfg.role.toUpperCase()}_PASSWORD`]:cfg.password};
}
export function workerDatabaseTarget(target,kind,env=process.env){
  if(!BACKUP_TARGETS.includes(target)||!BACKUP_KINDS.includes(kind)||
      (["geo","webplaces"].includes(target)&&kind!=="manual"))throw fail("Unzulässiger Sicherungsauftrag");
  const role=target==="webplaces"?"geo":target;
  const cfg=readDatabaseBootstrap(env,[role])[role];
  if(cfg.user!==`einfo_${role}_backup`)throw fail("Backup-Worker benötigt separates Lesekonto",503);
  return {...cfg,target,kind,partial:target==="webplaces"};
}
