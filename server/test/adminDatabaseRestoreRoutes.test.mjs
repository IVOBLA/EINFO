import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import express from "express";
import createAdminBackupRoutes from "../routes/adminBackupRoutes.js";
import {initConfigStore,saveConfig} from "../services/postgisConfigStore.js";

test("PostgreSQL restore routes enforce Admin, trust, loss confirmation, exact target and operation lock",async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),"einfo-backup-http-"));
  let reserved=false, forceBusy=false, entered=0;
  const app=express();
  app.use((req,_res,next)=>{if(req.get("x-test-role")) req.user={role:req.get("x-test-role")};next();});
  const service={reserveDatabaseOperation(){
    if(reserved||forceBusy)throw Object.assign(new Error("Eine Sicherung läuft"),{status:409});
    reserved=true;return ()=>{reserved=false;};
  }};
  app.use("/backup",createAdminBackupRoutes({service,databaseQuiesce:{active:false,enter:async()=>{entered++;},leave:async()=>{}}}));
  const server=app.listen(0,"127.0.0.1");
  try{
    await new Promise(resolve=>server.once("listening",resolve));
    initConfigStore(root);
    await saveConfig({database:"einfo_http_test",user:"isolated_test"});
    const base=`http://127.0.0.1:${server.address().port}/backup`;
    const send=(suffix,role,method="GET",body)=>fetch(base+suffix,{method,headers:{...(role?{"x-test-role":role}:{}),...(body?{"content-type":"application/octet-stream"}:{})},body});
    for(const [role,status] of [[undefined,401],["S2",403]]){
      assert.equal((await send("/database/restore-target",role)).status,status);
      assert.equal((await send("/database/restore?confirm=true&trusted=true&target=einfo_http_test",role,"POST","PGDMPbad")).status,status);
      assert.equal((await send("/database/download",role)).status,status);
    }
    const response=await send("/database/restore-target","Admin");
    assert.deepEqual(await response.json(),{enabled:true,target:"einfo_http_test",maintenance:false});
    for(const query of ["?trusted=true&target=einfo_http_test","?confirm=true&target=einfo_http_test","?confirm=true&trusted=true&target=other"])
      assert.equal((await send("/database/restore"+query,"Admin","POST","PGDMPbad")).status,400);
    forceBusy=true;
    assert.equal((await send("/database/restore?confirm=true&trusted=true&target=einfo_http_test","Admin","POST","PGDMPbad")).status,409);
    assert.equal((await send("/database/download","Admin")).status,409);
    assert.equal(entered,0);
  }finally{await new Promise(resolve=>server.close(resolve));await fs.rm(root,{recursive:true,force:true});}
});
