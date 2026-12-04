// An interrupted Git deployment can leave a disposable checkout in data/.
// Refuse to start runtime processes until the original directory has been
// restored; never initialize a new user store on top of an incomplete update.
import { readdirSync, readFileSync, writeFileSync, renameSync, unlinkSync } from "node:fs";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const DEPLOY_IDENTITY_FILE=".deploy-runtime-identity.json";
export function assertDeployRuntimeRestored(serverDir) {
  if (readdirSync(serverDir).some(name => name.startsWith(".deploy-runtime."))) {
    throw new Error("Unterbrochenes Deployment: Laufzeitdaten vor Dienststart wiederherstellen.");
  }
}

// PID alone is insufficient: a later unrelated process can reuse a PID.
export function linuxProcessIdentity(pid) {
  if (!Number.isSafeInteger(pid)||pid<=0) throw Error("Ungültige Prozess-ID");
  const stat=readFileSync("/proc/"+pid+"/stat","utf8");
  const fields=stat.slice(stat.lastIndexOf(")")+2).trim().split(/\s+/);
  const startTicks=fields[19];
  if (!/^\d+$/.test(startTicks||"")) throw Error("Prozessidentität nicht lesbar");
  const bootId=readFileSync("/proc/sys/kernel/random/boot_id","utf8").trim();
  if(!/^[0-9a-f-]{36}$/.test(bootId))throw Error("Boot-ID nicht lesbar");
  return {pid,startTicks,bootId};
}

// Called by the actual server after resolving DATA_ROOT at startup. Never
// reconstruct a running process's resolved path from mutable dotenv files.
export function publishDeployRuntimeIdentity(serverDir,dataRoot) {
  if(process.platform!=="linux")return;
  const target=path.join(serverDir,DEPLOY_IDENTITY_FILE);
  const temp=target+"."+randomUUID()+".tmp";
  try{
    const record={...linuxProcessIdentity(process.pid),dataRoot};
    writeFileSync(temp,JSON.stringify(record),{flag:"wx",mode:0o600});
    renameSync(temp,target);
  }catch{
    // Application availability is not dependent on deploy automation. Without
    // a valid identity later deployments must abort, not assume a data path.
    try{unlinkSync(temp);}catch{}
    console.warn("[deploy] Laufzeitdatenpfad konnte nicht für sicheres Deployment registriert werden.");
  }
}

assertDeployRuntimeRestored(fileURLToPath(new URL("../", import.meta.url)));
