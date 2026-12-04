// Separate low-priority process. No secrets from the runtime environment.
import {createBackupService} from "../services/backupService.js";
const [dataDir,stage,part,kind]=process.argv.slice(2);
let finished=false;
process.once("disconnect",()=>{if(!finished){try{if(process.platform==="linux")process.kill(-process.pid,"SIGKILL");else process.exit(1);}catch{process.exit(1);}}});
// Request the supervisor's lock only for the two-file snapshot. The supervisor
// retains it until the snapshot is complete or this process is confirmed dead.
async function withBoardSnapshotLock(fn){
  await new Promise((resolve,reject)=>{
    process.once("message",message=>message?.boardLock==="granted"?resolve():reject(Error("Board-Dateisperre belegt")));
    process.send({boardLock:"acquire"},error=>{if(error)reject(error);});
  });
  try{return await fn();}
  finally{if(process.connected)process.send({boardLock:"release"});}
}
try{
  const service=createBackupService({dataDir});
  const result=await service.stageFileArchive({stage,part,kind,withBoardSnapshotLock});
  process.send?.({ok:true,result});
}catch{process.send?.({ok:false});process.exitCode=1;}
finally{finished=true;process.disconnect?.();}
