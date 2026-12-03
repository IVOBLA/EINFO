import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import {writeRestoreJournal} from "../services/postgresRestoreJournal.js";
test("recovery marker is private, replaces phase and is removed only explicitly",async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),"einfo-journal-"));
  const file=path.join(dir,"restore.json");
  try {
    const record={target:"einfo",staging:"einfo_restore_test",previous:"einfo_old_test",targetOid:101,phase:"freeze"};
    await writeRestoreJournal(file,record);
    assert.equal((await fs.stat(file)).mode&0o777,0o600);
    assert.deepEqual(JSON.parse(await fs.readFile(file)),record);
    const cutover={...record,stagingOid:202,phase:"cutover"};
    await writeRestoreJournal(file,cutover);
    assert.deepEqual(await fs.readdir(dir),["restore.json"]);
    assert.deepEqual(JSON.parse(await fs.readFile(file)),cutover);
    await writeRestoreJournal(file,null);
    assert.deepEqual(await fs.readdir(dir),[]);
  } finally {await fs.rm(dir,{recursive:true,force:true});}
});
