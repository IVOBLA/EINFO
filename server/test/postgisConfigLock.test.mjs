import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {initConfigStore,saveConfig,loadConfig,sanitizeForFrontend} from "../services/postgisConfigStore.js";
test("Geo options cannot alter fixed bootstrap targets or persist credentials",async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),"einfo-geo-options-"));
  try{
    initConfigStore(dir);
    await fs.mkdir(path.join(dir,"conf"));
    await fs.writeFile(path.join(dir,"conf","postgis.json"),JSON.stringify({database:"legacy",password:"legacy-secret"}));
    assert.equal((await loadConfig()).database,undefined);
    await saveConfig({database:"wrong",password:"secret",host:"outside",schema:"wrong",maxRows:123});
    assert.equal((await loadConfig()).maxRows,123);
    assert.equal((await loadConfig()).schema,"public");
    assert.doesNotMatch(await fs.readFile(path.join(dir,"conf","postgis-options.json"),"utf8"),/secret|outside|wrong/);
    assert.equal(sanitizeForFrontend(await loadConfig()).database,"einfo_geo");
  }finally{await fs.rm(dir,{recursive:true,force:true});}
});
