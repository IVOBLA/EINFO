import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import {randomUUID,createHash} from "node:crypto";
import {execFile} from "node:child_process";
import {promisify} from "node:util";
import {checkBackupPressure} from "../services/backupPressure.mjs";
import {runProtectedTransfer} from "../services/databaseExternal.mjs";
const exec=promisify(execFile),hash=b=>createHash("sha256").update(b).digest("hex");
test("real encrypted SSH transfer, pinned host key, remote hash, reuse and active deferral",{skip:process.env.EINFO_RUN_TRANSFER_TEST!=="1",timeout:300000},async()=>{
  assert.equal(process.env.GITHUB_ACTIONS,"true");
  const base=process.env.EINFO_TRANSFER_TEST_DIR,root=path.join(base,"data"),dir=path.join(base,"artifact"),remote=path.join(base,"remote");
  await fs.mkdir(path.join(root,"conf"),{recursive:true,mode:0o700});await fs.mkdir(dir,{mode:0o700});
  await fs.copyFile(path.join(base,"known_hosts"),path.join(root,"conf","backup_known_hosts"));
  await fs.writeFile(path.join(root,"conf","stab_status.json"),'{"active":false}');
  const data=Buffer.from("isolated CI payload "+randomUUID()),file=path.join(dir,"database.dump");
  await fs.writeFile(file,data,{mode:0o600});
  const id=randomUUID(),options={dataDir:root,directory:dir,sourceFile:file,job:{id,target:"core",manifest:{sha256:hash(data),bytes:data.length}},config:{enabled:true,host:"127.0.0.1",port:22222,user:process.env.USER,keyFile:path.join(base,"id"),remoteDir:remote}};
  for(let i=0;;i++){try{await checkBackupPressure(root);break;}catch(e){if(i>=90)throw e;await new Promise(r=>setTimeout(r,2000));}}
  assert.equal((await runProtectedTransfer(options)).ok,true);
  const name="einfo-manual-core-"+id;
  const artifact=path.join(remote,name+".dump.gpg"),manifest=JSON.parse(await fs.readFile(path.join(remote,name+".json"),"utf8"));
  assert.notDeepEqual(await fs.readFile(artifact),data);
  assert.equal(hash(await fs.readFile(artifact)),manifest.sha256);
  const {stdout}=await exec("gpg",["--batch","--decrypt",artifact],{encoding:"buffer"});
  assert.deepEqual(stdout,data);
  assert.equal((await runProtectedTransfer(options)).reused,true);
  await fs.writeFile(path.join(root,"conf","stab_status.json"),'{"active":true}');
  // Config wartet auf ruhigen Stab; die operative Core-Sicherung wird nicht verschoben.
  await assert.rejects(runProtectedTransfer({...options,job:{...options.job,target:"config"}}),{status:409});
  assert.equal((await runProtectedTransfer(options)).reused,true);
});
