// Stage only the small installer dependency closure so the postgres OS login
// need not traverse a private /home/<app> directory or read app data.
import { cp, mkdir, readFile, stat } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
const root=fileURLToPath(new URL("../../",import.meta.url));
const destination=process.argv[2];
if(!destination||!(await stat(destination)).isDirectory())throw new Error("Installationsverzeichnis fehlt");
const stage=async relative=>{
  const target=path.join(destination,relative);
  await mkdir(path.dirname(target),{recursive:true});
  await cp(path.join(root,relative),target,{recursive:true,force:false,errorOnExist:true});
};
for(const name of ["server/db","server/scripts/provisionDatabases.mjs","server/utils/etbAutomation.mjs","server/utils/wmsCatalogClient.mjs",
  "server/utils/protocolCsv.mjs","server/utils/directCommunication.mjs","server/utils/atomicFile.mjs","server/utils/fileMutex.mjs"])await stage(name);
if(process.argv[3]==="--ki-benchmark"){
  for(const name of ["server/scripts/kiBenchmarkLifecycle.mjs","modules/ki-benchmark/lifecycle.mjs","modules/ki-benchmark/executionGrant.mjs","modules/ki-benchmark/installerGate.mjs","modules/ki-benchmark/migrations",
    "modules/ki-benchmark/recovery.mjs","modules/ki-benchmark/failureCatalog.mjs","modules/ki-benchmark/ollama.mjs","modules/ki-benchmark/preflight.mjs","server/utils/longWaitDispatcher.mjs","server/services/exclusiveMaintenanceRepository.mjs"])await stage(name);
}
if(process.argv[3]==="--restore-worker"){
  for(const name of ["server/package.json","server/scripts/restoreWorker.mjs",
    "server/services/postgresRestoreSwap.js","server/services/postgresRestoreTools.mjs",
    "server/services/restorePayloadValidation.mjs","server/services/restoreWorkerProtocol.mjs",
    "server/utils/technicalLogger.mjs","server/utils/logDirectories.mjs"])await stage(name);
}
const visited=new Set();
async function stageDependency(name,from){
  let entry=createRequire(from).resolve(name);
  let source=path.dirname(entry), manifest;
  while(source!==path.dirname(source)){
    try{
      const candidate=JSON.parse(await readFile(path.join(source,"package.json"),"utf8"));
      if(candidate.name===name){manifest=candidate;break;}
    }catch(error){if(error.code!=="ENOENT")throw error;}
    source=path.dirname(source);
  }
  if(!manifest)throw new Error("Installer-Abhängigkeit nicht gefunden");
  const relative=path.relative(root,source);
  if(relative.startsWith("..")||!relative.split(path.sep).includes("node_modules"))
    throw new Error("Installer-Abhängigkeit außerhalb des Workspaces");
  if(visited.has(relative))return;
  visited.add(relative);
  const target=path.join(destination,relative);
  if(!(await stat(target).catch(()=>null)))await stage(relative);
  for(const dep of Object.keys(manifest.dependencies||{}))await stageDependency(dep,path.join(source,"package.json"));
}
await stageDependency("pg",path.join(root,"server/package.json"));
