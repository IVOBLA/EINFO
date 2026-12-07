import {dumpDatabase} from "../db/dumpDatabase.mjs";
try {
  const [target,kind,dataDir,directory,variant]=process.argv.slice(2);
  if(!target||!kind||!dataDir||!directory)throw new Error("Backup-Argumente fehlen");
  const manifest=await dumpDatabase({target,kind,dataDir,directory,excludeMailPayloads:variant==="without-mail-payloads"});
  process.send?.({ok:true,manifest});
}catch(error){
  process.send?.({ok:false,deferred:error?.code==="EINFO_BACKUP_DEFERRED",reason:["RAM-Reserve","CPU-Last","Datenträgerlast","Operative Lastspitze"].includes(error?.reason)?error.reason:null});
  process.exitCode=1;
}finally{process.disconnect?.();}
