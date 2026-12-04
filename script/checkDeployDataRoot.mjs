// Verify the same data root as the running server, without exposing any
// environment credentials. If its process environment cannot be inspected,
// refuse code deployment rather than assume a default data directory.
import fs from "node:fs/promises";
import path from "node:path";
import {pathToFileURL} from "node:url";

const [project, pid] = process.argv.slice(2);
const fail=message=>{console.error("Deployment: "+message);process.exitCode=1;};
try {
  if (!project || !/^[1-9]\d*$/.test(pid||"")) throw Error("Kein eindeutig laufender Serverprozess.");
  const server=path.resolve(project,"server");
  const cwd=await fs.readlink("/proc/"+pid+"/cwd");
  if (path.resolve(cwd)!==server) throw Error("Abweichendes Arbeitsverzeichnis des Serverdienstes.");
  const raw=await fs.readFile("/proc/"+pid+"/environ");
  const keys=new Set(["DATA_DIR","KANBAN_DATA_DIR","HOME","USERPROFILE"]);
  // Do not copy credentials from the running service. Only the variables
  // relevant to pdfPaths and the fallback dotenv working-directory lookup.
  for (const key of keys) delete process.env[key];
  for (const entry of raw.toString("utf8").split("\0")) {
    const index=entry.indexOf("=");
    const key=entry.slice(0,index);
    if (index>0&&keys.has(key)) process.env[key]=entry.slice(index+1);
  }
  raw.fill(0);
  process.chdir(server);
  const {DATA_ROOT}=await import(pathToFileURL(path.join(server,"utils/pdfPaths.mjs")));
  if (DATA_ROOT!==path.join(server,"data")) throw Error("Abweichender Laufzeitdatenpfad; kein automatisches Code-Deployment.");
} catch (error) {
  // Never print file contents, environment assignments or raw dotenv errors.
  const allowed=[
    "Kein eindeutig laufender Serverprozess.",
    "Abweichendes Arbeitsverzeichnis des Serverdienstes.",
    "Abweichender Laufzeitdatenpfad; kein automatisches Code-Deployment."
  ];
  fail(allowed.includes(error.message)?error.message:"Laufzeitdatenpfad des Serverdienstes nicht sicher ermittelbar.");
}
