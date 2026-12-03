import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import {parseCsvRecords} from "../utils/protocolCsv.mjs";
import {withBoardFiles,commitBoardPair,boardAuditLine,appendBoardRows,BOARD_LOG_HEADERS} from "../utils/boardTransaction.mjs";
const board=id=>({columns:{neu:{items:[{id,content:id}]}}});
test("Board und Lage_log: Fehler nach Commit, idempotenter Replay ohne doppelte Zeile",async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),"einfo-board-tx-"));
  const file=path.join(dir,"board.json"),log=path.join(dir,"Lage_log.csv"),journal=path.join(dir,"board-transaction.json");
  try{
    await withBoardFiles(file,()=>commitBoardPair(file,board("a"),{rows:[boardAuditLine({id:"a"},"create","","Neu","S2")]}));
    const rename=fs.rename.bind(fs);
    t.mock.method(fs,"rename",async(src,dst)=>{if(dst===log)throw Object.assign(new Error("disk"),{code:"ENOSPC"});return rename(src,dst);});
    await assert.rejects(withBoardFiles(file,()=>commitBoardPair(file,board("b"),{rows:[boardAuditLine({id:"b"},"create","","Neu","S2")]})),{code:"BOARD_TRANSACTION_PENDING"});
    const pending=JSON.parse(await fs.readFile(journal,"utf8"));
    assert.equal(pending.format,1);
    assert.deepEqual(pending.board,board("b"));
    const pendingRows=parseCsvRecords(pending.csv);
    assert.deepEqual(pendingRows[0],BOARD_LOG_HEADERS);
    assert.deepEqual(pendingRows.slice(1).map(row=>row.slice(1)),[
      ["KI (S2)","","","create","","Neu","","","a"],
      ["KI (S2)","","","create","","Neu","","","b"],
    ]);
    t.mock.restoreAll();
    await withBoardFiles(file,async recovered=>assert.equal(recovered,true));
    await withBoardFiles(file,async recovered=>assert.equal(recovered,false));
    assert.deepEqual(JSON.parse(await fs.readFile(file,"utf8")),board("b"));
    assert.equal(await fs.readFile(log,"utf8"),pending.csv);
    await assert.rejects(fs.access(journal),{code:"ENOENT"});
    await withBoardFiles(file,()=>commitBoardPair(file,board("c"),{resetLog:true}));
    assert.equal((await fs.readFile(log,"utf8")).trim().split("\n").length,1);
  }finally{t.mock.restoreAll();await fs.rm(dir,{recursive:true,force:true});}
});
test("Altformat bleibt erhalten, unbekannter Header wird nicht überschrieben",()=>{
  const old="\uFEFF"+BOARD_LOG_HEADERS.slice(0,-1).join(";")+"\r\nold;row\r\n";
  const next=appendBoardRows(old,["new;row\n"]);
  assert.equal(next,"\uFEFF"+BOARD_LOG_HEADERS.join(";")+"\r\nold;row\r\nnew;row\n");
  assert.throws(()=>appendBoardRows("invalid\nold\n",["new\n"]),/Header/);
});
test("Parallel laufende Board-Operationen werden serialisiert",async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),"einfo-board-lock-")),file=path.join(dir,"board.json");
  try {
    await withBoardFiles(file,()=>commitBoardPair(file,{columns:{neu:{items:[]}}}));
    await Promise.all(["a","b"].map(id=>withBoardFiles(file,async()=>{
      const b=JSON.parse(await fs.readFile(file,"utf8"));
      b.columns.neu.items.push({id});
      await commitBoardPair(file,b,{rows:[boardAuditLine({id},"create","","Neu","S2")]});
    })));
    assert.deepEqual(JSON.parse(await fs.readFile(file,"utf8")).columns.neu.items.map(x=>x.id).sort(),["a","b"]);
    const rows=parseCsvRecords(await fs.readFile(path.join(dir,"Lage_log.csv"),"utf8"));
    assert.deepEqual(rows[0],BOARD_LOG_HEADERS);
    assert.deepEqual(rows.slice(1).map(row=>row.slice(1)).sort((a,b)=>a.at(-1).localeCompare(b.at(-1))),[
      ["KI (S2)","","","create","","Neu","","","a"],
      ["KI (S2)","","","create","","Neu","","","b"],
    ]);
  }finally{await fs.rm(dir,{recursive:true,force:true});}
});
