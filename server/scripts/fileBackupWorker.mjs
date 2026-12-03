// Separate low-priority process. No secrets from the runtime environment.
import {createBackupService} from "../services/backupService.js";
const [dataDir,stage,part,kind]=process.argv.slice(2);
let finished=false;
process.once("disconnect",()=>{if(!finished){try{if(process.platform==="linux")process.kill(-process.pid,"SIGKILL");else process.exit(1);}catch{process.exit(1);}}});
try{
  const service=createBackupService({dataDir});
  const result=await service.stageFileArchive({stage,part,kind});
  process.send?.({ok:true,result});
}catch{process.send?.({ok:false});process.exitCode=1;}
finally{finished=true;process.disconnect?.();}
