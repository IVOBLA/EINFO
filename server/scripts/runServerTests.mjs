// Run ordinary server tests on persistent temporary storage. The production
// backup/restore code deliberately rejects tmpfs and ramfs as backup targets.
// Do not turn that safeguard off for tests; put the temporary fixtures on disk.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {fileURLToPath,pathToFileURL} from "node:url";
import {spawn} from "node:child_process";

const RAM_FILESYSTEMS=new Set([0x01021994,0x858458f6]);
export async function chooseTestTempBase({platform=process.platform,temp=os.tmpdir(),checkout=fileURLToPath(new URL("../../",import.meta.url)),statfs=fs.statfs}={}){
  if(platform!=="linux")return temp;
  for(const candidate of [temp,checkout]){
    const stat=await statfs(candidate);
    if(!RAM_FILESYSTEMS.has(Number(stat.type)>>>0))return candidate;
  }
  throw Error("Servertests brauchen ein festplattenbasiertes temporäres Verzeichnis (TMPDIR).");
}

async function main(){
  const base=await chooseTestTempBase();
  const root=await fs.mkdtemp(path.join(base,"ei-test-"));
  try{
    await fs.chmod(root,0o700);
    // Test fixtures with standalone executables must not inherit server/package.json (type: module).
    await fs.writeFile(path.join(root,"package.json"),'{"type":"commonjs"}\n',{flag:"wx",mode:0o600});
    const child=spawn(process.execPath,["--test","test/**/*.test.js","test/**/*.test.mjs",...process.argv.slice(2)],{
      cwd:fileURLToPath(new URL("../",import.meta.url)),
      env:{...process.env,TMPDIR:root,TMP:root,TEMP:root},
      stdio:"inherit",
    });
    const result=await new Promise((resolve,reject)=>{
      child.once("error",reject);
      child.once("exit",(code,signal)=>resolve({code,signal}));
    });
    process.exitCode=result.code??1;
  }finally{await fs.rm(root,{recursive:true,force:true});}
}
if(process.argv[1]&&pathToFileURL(path.resolve(process.argv[1])).href===import.meta.url){
  main().catch(error=>{console.error(error.message);process.exitCode=1;});
}
