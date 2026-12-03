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
    await writeRestoreJournal(file,{target:"einfo",phase:"freeze"});
    assert.equal((await fs.stat(file)).mode&0o777,0o600);
    assert.deepEqual(JSON.parse(await fs.readFile(file)),{target:"einfo",phase:"freeze"});
    await writeRestoreJournal(file,{target:"einfo",phase:"cutover"});
    assert.deepEqual(await fs.readdir(dir),["restore.json"]);
    assert.equal(JSON.parse(await fs.readFile(file)).phase,"cutover");
    await writeRestoreJournal(file,null);
    assert.deepEqual(await fs.readdir(dir),[]);
  } finally {await fs.rm(dir,{recursive:true,force:true});}
});
