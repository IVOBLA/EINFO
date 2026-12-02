import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { readBoardStrict } from "../utils/boardRead.mjs";
import { asyncRoute } from "../utils/asyncRoute.mjs";
test("Nur fehlendes Board darf neu initialisiert werden",async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),"einfo-board-read-"));
  const file=path.join(dir,"board.json");
  try{
    assert.equal(await readBoardStrict(file),null);
    for(const text of ["{","null","{}",'{"columns":{"neu":{"items":null}}}']){
      await fs.writeFile(file,text);
      await assert.rejects(readBoardStrict(file));
      assert.equal(await fs.readFile(file,"utf8"),text);
    }
    const board={columns:{neu:{items:[]}}};
    await fs.writeFile(file,JSON.stringify(board));
    assert.deepEqual(await readBoardStrict(file),board);
    await assert.rejects(readBoardStrict(dir));
  }finally{await fs.rm(dir,{recursive:true,force:true});}
});
test("Express-4-Wrapper leitet Fehler an next weiter",async()=>{
  const error=new Error("storage");
  const got=await new Promise(resolve=>asyncRoute(async()=>{throw error;})({}, {}, resolve));
  assert.equal(got,error);
});
