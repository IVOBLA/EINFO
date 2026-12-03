import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {initConfigStore,saveConfig,lockDatabaseConfig,loadConfig} from "../services/postgisConfigStore.js";
test("restore configuration reservation blocks concurrent writes and vice versa",async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),"einfo-config-lock-"));
  try {
    initConfigStore(dir);
    const write=saveConfig({database:"einfo"});
    assert.throws(()=>lockDatabaseConfig(),{status:409});
    await write;
    const release=lockDatabaseConfig();
    try {
      await assert.rejects(saveConfig({database:"other"}),{status:409});
      assert.throws(()=>lockDatabaseConfig(),{status:409});
      assert.equal((await loadConfig()).database,"einfo");
    } finally {release();}
    const newRelease=lockDatabaseConfig();
    release(); // an old cleanup cannot release a later reservation
    await assert.rejects(saveConfig({database:"new"}),{status:409});
    newRelease();
    await saveConfig({database:"new"});
    assert.equal((await loadConfig()).database,"new");
  }finally{await fs.rm(dir,{recursive:true,force:true});}
});
