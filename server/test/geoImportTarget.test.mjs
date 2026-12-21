import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import fs from "node:fs/promises";
import os from "node:os";
import {fileURLToPath} from "node:url";
import {DATABASE_SCHEMA_VERSIONS} from "../db/registry.mjs";

const script=fileURLToPath(new URL("../../feldkirchen-adressen/postgis_pipeline/02_init_db.sh",import.meta.url));
test("Geo import only proceeds with dedicated identity verification", async () => {
  const tmp=await fs.mkdtemp(path.join(os.tmpdir(),"einfo-geo-guard-"));
  try{
    const psql=path.join(tmp,"psql");
    await fs.writeFile(psql,'#!/usr/bin/env bash\nprintf "%s\\n" "$*" > "$TRACE"\ncat >> "$TRACE"\nprintf "%s\\n" "$RESULT"\n', {mode:0o700});
    const trace=path.join(tmp,"trace");
    const base={ PATH:tmp+":"+process.env.PATH, TRACE:trace, RESULT:"t",
      EINFO_DB_INSTALLATION_ID:"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
      EINFO_DB_IMPORT_USER:"einfo_geo_importer",EINFO_DB_IMPORT_PASSWORD:"secret-test",
      EINFO_DB_HOST:"127.0.0.1",EINFO_DB_PORT:"5432" };
    for(const settings of [{EINFO_DB_NAME:"einfo_core"},{EINFO_DB_NAME:"einfo_config"},
      {EINFO_DB_NAME:"einfo_osm"},{EINFO_DB_IMPORT_USER:"einfo_core_runtime"},{EINFO_DB_INSTALLATION_ID:""}]){
      await fs.rm(trace,{force:true});
      const result=spawnSync("bash",[script],{env:{...base,...settings},encoding:"utf8"});
      assert.notEqual(result.status,0);
      await assert.rejects(fs.access(trace),{code:"ENOENT"});
    }
    assert.notEqual(spawnSync("bash",[script],{env:{...base,RESULT:"f"}}).status,0);
    const result=spawnSync("bash",[script],{env:base,encoding:"utf8"});
    assert.equal(result.status,0,result.stderr);
    const sql=await fs.readFile(trace,"utf8");
    assert.match(sql,/-d einfo_geo/);
    assert.match(sql,/logical_role='geo'/);
    assert.ok(sql.includes("schema_version="+DATABASE_SCHEMA_VERSIONS.geo));
    const direct=await fs.readFile(new URL("../../feldkirchen-adressen/postgis_pipeline/geo_target.sql",import.meta.url),"utf8");
    for(const entry of [sql,direct])assert.match(entry,/einfo_meta\.maintenance_idle\(\)/);
    assert.ok(direct.includes("schema_version="+DATABASE_SCHEMA_VERSIONS.geo));
    assert.match(sql,/installation_id=:'expected'::uuid/);
    assert.doesNotMatch(sql,/secret-test|CREATE|DROP|ALTER/);
  }finally{await fs.rm(tmp,{force:true,recursive:true});}
});
