import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {createWriteStream} from "node:fs";
import {pipeline} from "node:stream/promises";
import archiver from "archiver";
import {validateOperationalArchive} from "../services/operationalInitialSetup.mjs";

test("Core archive integrity rejects missing and damaged ZIPs before reset",async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),"core-archive-check-"));
  try{
    const file=path.join(dir,"archive.zip.part"),zip=archiver("zip");
    const written=pipeline(zip,createWriteStream(file));
    zip.append("historical evidence",{name:"tables/scenarios.jsonl"});
    await Promise.all([zip.finalize(),written]);
    await validateOperationalArchive(file);
    const original=await fs.readFile(file);
    await fs.writeFile(file,original.subarray(0,-22));
    await assert.rejects(validateOperationalArchive(file),{status:503});
    await assert.rejects(validateOperationalArchive(path.join(dir,"missing.zip")),{status:503});
  }finally{await fs.rm(dir,{recursive:true,force:true});}
});
