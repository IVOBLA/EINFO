import test from "node:test";
import assert from "node:assert/strict";
import {backupInventory,filterBackupInventory} from "../src/components/backupInventory.mjs";

test("backup inventory combines sources and filters without dropping unfinished jobs",()=>{
  const rows=backupInventory({
    jobs:[{id:"core",target:"core",startedAt:"2026-12-07T10:00:00Z",kind:"scheduled-external",status:"completed",
      manifest:{completedAt:"2026-12-07T10:01:00Z",bytes:100},external:{status:"completed"}}],
    files:[{name:"files",createdAt:"2026-12-07T11:00:00Z",size:140,kind:"manual"}],
    packages:[{id:"full",type:"full",startedAt:"2026-12-07T12:00:00Z",status:"failed"}],
    archives:[{id:"archive",createdAt:"2026-12-07T09:00:00Z",bytes:77}],
    externalJob:{id:"upload",startedAt:"2026-12-07T13:00:00Z",status:"running"},
  });
  assert.deepEqual(filterBackupInventory(rows).map(row=>row.id),["upload","full","files","core","archive"]);
  assert.deepEqual(filterBackupInventory(rows,{location:"external",descending:false}).map(row=>row.id),["core","upload"]);
  assert.deepEqual(filterBackupInventory(rows,{location:"internal",type:"files"}).map(row=>row.id),["files"]);
  assert.equal(rows.find(row=>row.id==="core").dataAt,"2026-12-07T10:01:00Z");
});

test("remote scan associates known copies with local backups and retains externally held archives",()=>{
  const date="2026-12-07T10:00:00Z";
  const rows=backupInventory({
    files:[{name:"files.tar.gz",remoteId:"files-id",createdAt:date}],
    jobs:[{id:"old",target:"core",status:"completed",external:{status:"completed"}}],
    remote:[{id:"files-id",name:"file.json",target:"files",date,dataAt:date},
      {id:"package-id",name:"package.json",target:"package-full",date,dataAt:date,bytes:89}],
  });
  assert.equal(rows.length,3);
  assert.deepEqual(filterBackupInventory(rows,{location:"external"}).map(row=>row.id),["files.tar.gz","package.json"]);
  assert.equal(filterBackupInventory(rows,{location:"external",type:"full"})[0].status,"–");
});
