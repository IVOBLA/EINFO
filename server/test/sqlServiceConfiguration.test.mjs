import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
const root=new URL("../../",import.meta.url);
const read=relative=>fs.readFile(new URL(relative,root),"utf8");
test("fresh and existing services select scoped SQL credentials and protected bootstrap",async()=>{
  const unit=await read("script/LinuxService"),wms=await read("script/LinuxServiceWms"),fresh=await read("script/fullinstall.sh"),upgrade=await read("script/databaseSetup.sh");
  assert.match(unit,/EnvironmentFile=\/etc\/einfo\/database\/runtime.env/);
  assert.match(unit,/EnvironmentFile=-\/etc\/einfo\/database\/restore.env/);
  assert.match(unit,/EINFO_BACKUP_BOOTSTRAP_ENVELOPE=\/var\/lib\/einfo-backup\/bootstrap.gpg/);
  assert.match(wms,/EnvironmentFile=\/etc\/einfo\/database\/wms.env/);
  assert.doesNotMatch(wms,/runtime.env|restore.env/);
  assert.match(fresh,/EnvironmentFile=\/etc\/einfo\/database\/runtime.env/);
  assert.match(upgrade,/10-einfo-db-runtime.conf/);
  assert.match(upgrade,/10-einfo-wms-catalog.conf/);
  for(const file of ["server/wms-board.mjs","server/wms-board-lite.mjs"]){
    const text=await read(file);assert.match(text,/deployRuntimeGuard/);assert.match(text,/readWmsSnapshot/);
    assert.doesNotMatch(text,/board\.json|vehicles_gps\.json/);
  }
});
test("obsolete offline backup fails before reading or touching data", {skip:process.platform==="win32"},()=>{
  const script=fileURLToPath(new URL("script/backup.sh",root));
  const result=spawnSync("bash",[script,"/nonexistent"],{encoding:"utf8"});
  assert.equal(result.status,1);
  assert.match(result.stderr,/stillgelegt/);
  assert.match(result.stderr,/Adminpanel/);
});
