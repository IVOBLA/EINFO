import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import express from "express";
import createAdminBackupRoutes from "../routes/adminBackupRoutes.js";


test("PostgreSQL restore routes enforce Admin, trust, loss confirmation, exact target and operation lock",async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),"einfo-backup-http-"));
  let reserved=false, forceBusy=false, entered=0;
  const app=express();
  app.use((req,_res,next)=>{if(req.get("x-test-role")) req.user={role:req.get("x-test-role")};next();});
  const service={reserveDatabaseOperation(){
    if(reserved||forceBusy)throw Object.assign(new Error("Eine Sicherung läuft"),{status:409,code:"EINFO_BACKUP_BUSY"});
    reserved=true;return ()=>{reserved=false;};
  }};
  app.use("/backup",createAdminBackupRoutes({service,databaseQuiesce:{active:false,enter:async()=>{entered++;},leave:async()=>{}}}));
  const server=app.listen(0,"127.0.0.1");
  try{
    await new Promise(resolve=>server.once("listening",resolve));

    const base=`http://127.0.0.1:${server.address().port}/backup`;
    const send=(suffix,role,method="GET",body)=>fetch(base+suffix,{method,headers:{...(role?{"x-test-role":role}:{}),...(body?{"content-type":"application/octet-stream"}:{})},body});
    for(const [role,status] of [[undefined,401],["S2",403]]){
      assert.equal((await send("/database/restore-target",role)).status,status);
      assert.equal((await send("/database/restore?confirm=true&trusted=true&role=core&target=einfo_core",role,"POST","PGDMPbad")).status,status);
      assert.equal((await send("/database/download",role)).status,status);
    }
    const response=await send("/database/restore-target","Admin");
    assert.equal(response.headers.get("cache-control"),"no-store");
    const status=await response.json();
    assert.equal(status.maintenance,false);
    assert.equal(status.system.enabled,false);
    assert.deepEqual(status.targets.map(t=>t.target),["einfo_core","einfo_geo","einfo_config"]);
    assert.ok(status.targets.every(t=>!t.enabled));
    for(const query of ["?trusted=true&role=core&target=einfo_core","?confirm=true&role=core&target=einfo_core","?confirm=true&trusted=true&target=other"])
      assert.equal((await send("/database/restore"+query,"Admin","POST","PGDMPbad")).status,400);
    forceBusy=true;
    const busy=await send("/database/restore?confirm=true&trusted=true&role=core&target=einfo_core","Admin","POST","PGDMPbad");
    assert.equal(busy.status,409);
    assert.deepEqual(await busy.json(),{ok:false,error:"Eine Sicherung läuft",code:"EINFO_BACKUP_BUSY"});
    assert.equal((await send("/database/download","Admin")).status,409);
    assert.equal(entered,0);
  }finally{await new Promise(resolve=>server.close(resolve));await fs.rm(root,{recursive:true,force:true});}
});
