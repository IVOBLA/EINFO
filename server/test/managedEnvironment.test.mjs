import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,mkdir,copyFile,writeFile,rm} from "node:fs/promises";
import {join} from "node:path";
import {fileURLToPath,pathToFileURL} from "node:url";
import {execFileSync} from "node:child_process";

test("managed installation: local .env takes precedence, systemd bindings stay protected",async()=>{
  const serverRoot=fileURLToPath(new URL("../",import.meta.url));
  const dir=await mkdtemp(join(serverRoot,".managed-env-test-"));
  try {
    await mkdir(join(dir,"utils"));
    await copyFile(join(serverRoot,"utils","loadEnv.mjs"),join(dir,"utils","loadEnv.mjs"));
    await writeFile(join(dir,"dot.env"),"DATA_DIR=./data\nKANBAN_COOKIE_SECURE=0\nWMS_PORT=8090\n");
    await writeFile(join(dir,".env"),"DATA_DIR=/srv/einfo/data\nKANBAN_COOKIE_SECURE=1\nWMS_PORT=8091\nNODE_ENV=test\nEINFO_DB_CORE_USER=wrong\nEINFO_WMS_CATALOG_TOKEN=wrong\n");
    const moduleUrl=pathToFileURL(join(dir,"utils","loadEnv.mjs")).href;
    const keys=["DATA_DIR","KANBAN_COOKIE_SECURE","WMS_PORT","NODE_ENV","EINFO_DB_CORE_USER","EINFO_WMS_CATALOG_TOKEN"];
    const code=`import ${JSON.stringify(moduleUrl)}; console.log(JSON.stringify(${JSON.stringify(keys)}.map(key=>process.env[key])));`;
    const run=extra=>JSON.parse(execFileSync(process.execPath,["--input-type=module","-e",code],{
      cwd:dir,env:{PATH:process.env.PATH,...extra},encoding:"utf8"
    }).trim().split("\n").at(-1));
    assert.deepEqual(run({NODE_ENV:"production",EINFO_DB_INSTALLATION_ID:"managed",EINFO_DB_CORE_USER:"core_runtime"}),
      ["/srv/einfo/data","1","8091","production","core_runtime",null]);
    assert.deepEqual(run({NODE_ENV:"production",EINFO_WMS_CATALOG_TOKEN:"scoped"}),
      ["/srv/einfo/data","1","8091","production",null,"scoped"]);
  }finally{await rm(dir,{recursive:true,force:true});}
});
