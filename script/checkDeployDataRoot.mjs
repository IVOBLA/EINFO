// The live server publishes the already resolved DATA_ROOT at startup.
// Do not re-run dotenv against potentially changed configuration.
import fs from "node:fs/promises";
import path from "node:path";
import {pathToFileURL} from "node:url";

const [project,pidArg,workdir,uidArg]=process.argv.slice(2);
const fail=message=>{console.error("Deployment: "+message);process.exitCode=1;};
const errors={
  process:"Kein eindeutig laufender Serverprozess.",
  cwd:"Abweichendes Arbeitsverzeichnis des Serverdienstes.",
  root:"Abweichender Laufzeitdatenpfad; kein automatisches Code-Deployment.",
  proof:"Laufzeitdatenpfad oder Prozessidentität nicht verifizierbar. Deployment abgebrochen."
};
try {
  const stopped=pidArg==="0"&&workdir&&/^\d+$/.test(uidArg??"");
  if(!project||(!stopped&&!/^[1-9]\d*$/.test(pidArg||"")))throw Error(errors.process);
  const server=path.resolve(project,"server"),pid=Number(pidArg);
  const cwd=stopped?workdir:await fs.readlink("/proc/"+pid+"/cwd");
  if(path.resolve(cwd)!==server)throw Error(errors.cwd);
  const {DEPLOY_IDENTITY_FILE,linuxProcessIdentity}=await import(pathToFileURL(path.join(server,"utils/deployRuntimeGuard.mjs")));
  const file=path.join(server,DEPLOY_IDENTITY_FILE);
  const stat=await fs.lstat(file);
  const owner=stopped?Number(uidArg):(await fs.stat("/proc/"+pid)).uid;
  if(!stat.isFile()||stat.isSymbolicLink()||(stat.mode&0o077)!==0||stat.uid!==owner)throw Error(errors.proof);
  const record=JSON.parse(await fs.readFile(file,"utf8"));
  if(!Number.isSafeInteger(record.pid)||record.pid<1||!/^\d+$/.test(record.startTicks??"")||
     !/^[0-9a-f-]{36}$/.test(record.bootId??""))throw Error(errors.proof);
  let live;
  try{live=linuxProcessIdentity(stopped?record.pid:pid);}
  catch(error){if(!stopped||error.code!=="ENOENT")throw error;}
  const matches=live&&record.pid===live.pid&&record.startTicks===live.startTicks&&record.bootId===live.bootId;
  if(stopped?matches:!matches)throw Error(errors.proof);
  if(record.dataRoot!==path.join(server,"data"))throw Error(errors.root);
} catch(error) {
  // Never print file contents, environment assignments or raw filesystem errors.
  fail(Object.values(errors).includes(error.message)?error.message:errors.proof);
}
