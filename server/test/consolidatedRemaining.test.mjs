import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {createVersionedReader} from "../utils/versionedJson.mjs";
import {writeFileAtomic,writeJsonWithBackup} from "../utils/atomicFile.mjs";
import {readTaskBoard,writeTaskBoard} from "../utils/taskBoardFile.mjs";
import {createRestoreGate} from "../utils/restoreGate.mjs";
test("Versioned user reads isolate data and recognize atomic replacement",async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),"einfo-versioned-")),file=path.join(root,"user.json");
  try{
    const read=createVersionedReader({maxEntries:4});
    await writeFileAtomic(file,'{"users":[1]}');
    const first=await read(file);first.users.push(2);
    assert.deepEqual(await read(file),{users:[1]});
    await writeFileAtomic(file,'{"users":[3]}');
    assert.deepEqual(await read(file),{users:[3]});
    read.clear();await fs.unlink(file);await assert.rejects(read(file),{code:"ENOENT"});
  }finally{await fs.rm(root,{recursive:true,force:true});}
});
test("Backup copy is independent and shared task service rejects damaged board",async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),"einfo-shared-")),file=path.join(root,"board.json");
  try{
    await writeJsonWithBackup(file,"[1]");
    await fs.writeFile(file,"[2]");
    assert.equal(await fs.readFile(file+".bak","utf8"),"[1]");
    await writeTaskBoard(file,{items:[{id:1}]});
    assert.deepEqual(await readTaskBoard(file),{items:[{id:1}]});
    await writeFileAtomic(file,"bad");await assert.rejects(readTaskBoard(file));
  }finally{await fs.rm(root,{recursive:true,force:true});}
});
test("Aborted response prevents unsafe restore even after counted request released",async()=>{
  const gate=createRestoreGate();const finish=gate.begin();
  const entering=gate.enter(1000);gate.markInterrupted();finish();
  await assert.rejects(entering,{status:409});
  assert.equal(gate.active,false);
  await assert.rejects(gate.enter(),{status:409});
});
