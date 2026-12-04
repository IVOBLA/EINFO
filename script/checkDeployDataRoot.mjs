// The live server publishes the already resolved DATA_ROOT at startup.
// Do not re-run dotenv against potentially changed configuration.
import fs from "node:fs/promises";
import path from "node:path";
import {pathToFileURL} from "node:url";

const [project,pidArg]=process.argv.slice(2);
const fail=message=>{console.error("Deployment: "+message);process.exitCode=1;};
const errors={
  process:"Kein eindeutig laufender Serverprozess.",
  cwd:"Abweichendes Arbeitsverzeichnis des Serverdienstes.",
  root:"Abweichender Laufzeitdatenpfad; kein automatisches Code-Deployment.",
  proof:"Der gestartete Server hat keinen verifizierbaren Laufzeitdatenpfad veröffentlicht. Kein Dienststopp."
};
try {
  if(!project||!/^[1-9]\d*$/.test(pidArg||""))throw Error(errors.process);
  const server=path.resolve(project,"server"),pid=Number(pidArg);
  const cwd=await fs.readlink("/proc/"+pid+"/cwd");
  if(path.resolve(cwd)!==server)throw Error(errors.cwd);
  const {DEPLOY_IDENTITY_FILE,linuxProcessIdentity}=await import(pathToFileURL(path.join(server,"utils/deployRuntimeGuard.mjs")));
  const file=path.join(server,DEPLOY_IDENTITY_FILE);
  const stat=await fs.lstat(file),procStat=await fs.stat("/proc/"+pid);
  if(!stat.isFile()||stat.isSymbolicLink()||(stat.mode&0o077)!==0||stat.uid!==procStat.uid)throw Error(errors.proof);
  const record=JSON.parse(await fs.readFile(file,"utf8"));
  const identity=linuxProcessIdentity(pid);
  if(record.pid!==identity.pid||record.startTicks!==identity.startTicks||record.bootId!==identity.bootId)throw Error(errors.proof);
  if(record.dataRoot!==path.join(server,"data"))throw Error(errors.root);
} catch(error) {
  // Never print file contents, environment assignments or raw filesystem errors.
  fail(Object.values(errors).includes(error.message)?error.message:errors.proof);
}
