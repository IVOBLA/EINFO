// Only on the isolated CI installer machine. Never use real installations.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import pg from "pg";
import {createDatabaseBackupJobs} from "../services/databaseBackupJobs.mjs";
import {backupDatabaseTarget} from "../db/backupTargets.mjs";
import {setStabStatus} from "../utils/stabStatus.mjs";
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
test("real custom dumps from separately provisioned read-only accounts",{
  skip:process.env.EINFO_RUN_DB_DUMP_TEST!=="1",timeout:120000
},async()=>{
  assert.equal(process.env.GITHUB_ACTIONS,"true");
  assert.equal(process.env.EINFO_DB_HOST,"127.0.0.1");
  const dir=await fs.mkdtemp("/var/tmp/einfo-db-dump-ci-");
  let reserved=false;
  try{
    await setStabStatus(dir,false);
    const jobs=createDatabaseBackupJobs({dataDir:dir,reserve:()=>{
      assert.equal(reserved,false);reserved=true;return()=>{reserved=false;};
    }});
    for(const target of ["core","config","geo","webplaces"]){
      const cfg=backupDatabaseTarget(target,"manual");
      const client=new pg.Client({host:cfg.host,port:cfg.port,database:cfg.database,user:cfg.user,password:cfg.password});
      try{
        await client.connect();
        await assert.rejects(client.query("UPDATE einfo_meta.database_identity SET schema_version=2"));
        await assert.rejects(client.query("CREATE TABLE public.backup_cannot_write(id int)"));
      }finally{await client.end();}
      const initial=await jobs.start(target);
      assert.equal(initial.status,"running");
      for(let i=0;i<300&&reserved;i++)await sleep(100);
      assert.equal(reserved,false);
      const done=await jobs.read(initial.id);
      assert.equal(done.status,"completed",`Backup ${target}: ${done.status}`);
      assert.equal(done.manifest.target,target);
      assert.equal(done.manifest.scope,target==="webplaces"?"confirmed-webplaces-only":"database-only");
      const {file}=await jobs.openDownload(done.id);
      const handle=await fs.open(file,"r");
      try{const signature=Buffer.alloc(5);await handle.read(signature,0,5,0);assert.equal(signature.toString(),"PGDMP");}
      finally{await handle.close();}
    }
  }finally{await fs.rm(dir,{recursive:true,force:true});}
});
