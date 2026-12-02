import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import {createReadStream} from "node:fs";
import os from "node:os";
import path from "node:path";
import pg from "pg";
import {initConfigStore,saveConfig} from "../services/postgisConfigStore.js";
import {createDatabaseDump,restoreDatabaseUpload} from "../services/manualDatabaseBackup.js";

// Deliberately only for the named, isolated CI cluster. No external connection or arbitrary database names.
test("Full custom dump round-trip: PostGIS, separate schema, rows and sequence",{
  skip:process.env.EINFO_DB_INTEGRATION!=="1",
  timeout:120000
},async()=>{
  assert.equal(process.env.PGHOST,"127.0.0.1");
  assert.equal(process.env.PGUSER,"einfo_ci");
  assert.equal(process.env.PGDATABASE,"einfo_ci");
  const source="einfo_ci",target="einfo_ci_restore";
  const config={host:"127.0.0.1",port:Number(process.env.PGPORT||5432),user:"einfo_ci",password:process.env.PGPASSWORD,sslMode:"disabled"};
  const root=await fs.mkdtemp(path.join(os.tmpdir(),"einfo-pg-ci-"));
  const c=new pg.Client({...config,database:source});
  let dump,restored,created=false;
  const old=process.env.EINFO_DB_RESTORE_TARGET;
  try{
    await c.connect();
    await c.query("CREATE EXTENSION IF NOT EXISTS postgis");
    await c.query("CREATE SCHEMA einfo_ci_roundtrip");
    await c.query("CREATE TABLE einfo_ci_roundtrip.entries(id SERIAL PRIMARY KEY, label text, pos geometry(Point,4326))");
    await c.query("INSERT INTO einfo_ci_roundtrip.entries(label,pos) VALUES ('Test', ST_SetSRID(ST_Point(14,46),4326))");
    await c.query("CREATE DATABASE einfo_ci_restore TEMPLATE template0");
    created=true;
    initConfigStore(root);
    await saveConfig({...config,database:source});
    dump=await createDatabaseDump();
    const bytes=(await fs.stat(dump.file)).size;
    const upload=path.join(root,"roundtrip.dump");
    await fs.copyFile(dump.file,upload);
    await dump.cleanup();dump=null;
    process.env.EINFO_DB_RESTORE_TARGET=target;
    const result=await restoreDatabaseUpload(createReadStream(upload),{contentLength:bytes,target});
    assert.equal(result.ok,true);
    restored=new pg.Client({...config,database:target});
    await restored.connect();
    const rows=await restored.query("SELECT id,label,ST_AsText(pos) AS pos FROM einfo_ci_roundtrip.entries");
    assert.deepEqual(rows.rows,[{id:1,label:"Test",pos:"POINT(14 46)"}]);
    assert.equal((await restored.query("INSERT INTO einfo_ci_roundtrip.entries(label) VALUES ('Next') RETURNING id")).rows[0].id,2);
    assert.equal((await c.query("SELECT count(*)::int AS n FROM einfo_ci_roundtrip.entries")).rows[0].n,1);
    await restored.end();restored=null;
    await assert.rejects(restoreDatabaseUpload(createReadStream(upload),{contentLength:bytes,target}),{status:409});
  }finally{
    if(restored)await restored.end().catch(()=>{});
    if(dump)await dump.cleanup();
    if(created)await c.query("DROP DATABASE einfo_ci_restore").catch(()=>{});
    await c.query("DROP SCHEMA IF EXISTS einfo_ci_roundtrip CASCADE").catch(()=>{});
    await c.end().catch(()=>{});
    if(old===undefined)delete process.env.EINFO_DB_RESTORE_TARGET;else process.env.EINFO_DB_RESTORE_TARGET=old;
    await fs.rm(root,{recursive:true,force:true});
  }
});
