import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import {createReadStream} from "node:fs";
import os from "node:os";
import path from "node:path";
import pg from "pg";
import {initConfigStore,saveConfig} from "../services/postgisConfigStore.js";
import {closePostgresPoolsAndCaches} from "../services/postgresRestoreMaintenance.js";
import {testConnection} from "../services/postgisClient.js";
import {getKeywordsFromDb,saveKeywordsToDb} from "../services/postgisKeywordsStore.js";
import {listContacts,createContact} from "../services/contactsDb.js";
import {hydroAvailable} from "../services/hydroCatchments.js";
import {municipalitiesInBbox} from "../services/weather/weatherAreas.js";
import {gaugeCatchments} from "../services/pegel/pegelAreas.js";
import {createDatabaseDump,restoreDatabaseUpload} from "../services/manualDatabaseBackup.js";

// Deliberately only for the named, isolated CI cluster.
test("Full active database replacement, repeated restore, PostGIS, LO, failure and external session",{
  skip:process.env.EINFO_DB_INTEGRATION!=="1", timeout:240000
},async()=>{
  assert.equal(process.env.PGHOST,"127.0.0.1");
  assert.equal(process.env.PGUSER,"einfo_ci");
  assert.equal(process.env.PGDATABASE,"einfo_ci");
  const source="einfo_ci",target="einfo_ci_restore";
  const config={host:"127.0.0.1",port:Number(process.env.PGPORT||5432),user:"einfo_ci",password:process.env.PGPASSWORD,sslMode:"disabled"};
  const root=await fs.mkdtemp(path.join(os.tmpdir(),"einfo-pg-ci-"));
  const c=new pg.Client({...config,database:source});
  let dump, restored, created=false;
  const upload=path.join(root,"roundtrip.dump");
  const rollbackDump=path.join(root,"rollback.dump");
  let bytes, oid;
  const open=async()=>{restored=new pg.Client({...config,database:target});await restored.connect();return restored;};
  const close=async()=>{if(restored){await restored.end();restored=null;}};
  let quiesced=false, releaseCount=0, attemptedReconnect=false;
  const quiesce={async enter(){assert.equal(quiesced,false);quiesced=true;await closePostgresPoolsAndCaches();},async leave(){quiesced=false;releaseCount++;}};
  const journal=async entry=>{
    if(entry?.phase==="restore"&&!attemptedReconnect){
      attemptedReconnect=true;
      const observer=new pg.Client({...config,database:target});
      try{await assert.rejects(observer.connect(),/not currently accepting connections/i);}
      finally{await observer.end().catch(()=>{});}
    }
  };
  const restore=(file=upload, length=bytes)=>restoreDatabaseUpload(createReadStream(file),{contentLength:length,target,trusted:true,quiesce,journal});
  try{
    await c.connect();
    await c.query("CREATE EXTENSION IF NOT EXISTS postgis");
    await c.query("CREATE SCHEMA einfo_ci_roundtrip; CREATE SCHEMA einfo_ci_second");
    await c.query("CREATE TABLE einfo_ci_roundtrip.entries(id SERIAL PRIMARY KEY,label text,pos geometry(Point,4326))");
    await c.query("INSERT INTO einfo_ci_roundtrip.entries(label,pos) VALUES ('Test',ST_SetSRID(ST_Point(14,46),4326))");
    await c.query("CREATE VIEW einfo_ci_second.entries AS SELECT * FROM einfo_ci_roundtrip.entries");
    await c.query("CREATE FUNCTION einfo_ci_second.label() RETURNS text LANGUAGE sql AS $$ SELECT 'original'::text $$");
    oid=(await c.query("SELECT lo_from_bytea(0,decode('010203','hex')) AS oid")).rows[0].oid;
    await c.query("CREATE DATABASE einfo_ci_restore TEMPLATE template0");
    created=true;
    // PostgreSQL supports transactional RENAME DATABASE (unlike CREATE or DROP).
    // Verify against the actual CI server, not a mocked SQL executor.
    const beforeRename=(await c.query("SELECT oid FROM pg_database WHERE datname=$1",[target])).rows[0].oid;
    await c.query("BEGIN");
    try {
      await c.query("ALTER DATABASE einfo_ci_restore RENAME TO einfo_ci_transaction_probe");
      assert.equal((await c.query("SELECT oid FROM pg_database WHERE datname='einfo_ci_transaction_probe'")).rows[0].oid,beforeRename);
    } finally { await c.query("ROLLBACK"); }
    assert.equal((await c.query("SELECT oid FROM pg_database WHERE datname=$1",[target])).rows[0].oid,beforeRename);

    initConfigStore(root);
    await saveConfig({...config,database:source});
    await saveKeywordsToDb({...config,database:source},{geoKeywords:["restored keyword"]});
    await closePostgresPoolsAndCaches();
    dump=await createDatabaseDump();
    bytes=(await fs.stat(dump.file)).size;
    await fs.copyFile(dump.file,upload);await dump.cleanup();dump=null;
    // Dump with SQL that is syntactically valid but refers to a role that will
    // no longer exist when restored, forcing a failure after staging DDL.
    await c.query("CREATE ROLE einfo_ci_missing_owner");
    await c.query("CREATE TABLE einfo_ci_second.bad(id int); ALTER TABLE einfo_ci_second.bad OWNER TO einfo_ci_missing_owner");
    dump=await createDatabaseDump();
    await fs.copyFile(dump.file,rollbackDump);await dump.cleanup();dump=null;
    await c.query("DROP TABLE einfo_ci_second.bad; DROP ROLE einfo_ci_missing_owner");
    await saveConfig({...config,database:target});
    assert.equal((await restore()).ok,true);
    assert.equal(attemptedReconnect,true);assert.equal(quiesced,false);assert.equal(releaseCount,1);
    const check=async()=>{
      await open();
      assert.deepEqual((await restored.query("SELECT id,label,ST_AsText(pos) AS pos FROM einfo_ci_second.entries")).rows,[{id:1,label:"Test",pos:"POINT(14 46)"}]);
      assert.equal((await restored.query("SELECT einfo_ci_second.label() AS label")).rows[0].label,"original");
      assert.equal((await restored.query("SELECT encode(lo_get($1),'hex') AS v",[oid])).rows[0].v,"010203");
      assert.equal((await restored.query("SELECT to_regclass('extra.keep') AS extra")).rows[0].extra,null);
      assert.equal((await restored.query("INSERT INTO einfo_ci_roundtrip.entries(label) VALUES ('Next') RETURNING id")).rows[0].id,2);
      await close();
    };
    await check();
    // Exercise the actual EINFO pool and cache lifecycle, not only pg.Client.
    const appConfig={...config,database:target};
    assert.equal((await testConnection(appConfig)).ok,true);
    assert.equal(await hydroAvailable(),false);
    await municipalitiesInBbox([13,45,15,47]);
    await gaugeCatchments([{id:"probe",lon:14,lat:46}]);
    await saveKeywordsToDb(appConfig,{geoKeywords:["old only"]});
    await listContacts({roleIds:["Admin"]});
    await createContact({display_name:"Old contact"});
    assert.ok((await listContacts({roleIds:["Admin"]})).length>0);
    assert.ok((await c.query("SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname=$1",[target])).rows[0].n>=6);
    await open();
    await restored.query("CREATE SCHEMA extra; CREATE TABLE extra.keep(v text); INSERT INTO extra.keep VALUES ('old'); UPDATE einfo_ci_roundtrip.entries SET label='old'");
    // Other sessions must not be force-terminated.
    await assert.rejects(restore(),{status:409});
    assert.equal((await restored.query("SELECT v FROM extra.keep")).rows[0].v,"old");
    await close();
    await assert.rejects(restore(rollbackDump,(await fs.stat(rollbackDump)).size),{status:409,message:/Altbestand unverändert/});
    await open();
    assert.equal((await restored.query("SELECT v FROM extra.keep")).rows[0].v,"old");
    assert.equal((await restored.query("SELECT label FROM einfo_ci_roundtrip.entries WHERE id=1")).rows[0].label,"old");
    await close();
    assert.ok((await listContacts({roleIds:["Admin"]})).length>0);
    assert.deepEqual((await getKeywordsFromDb(appConfig)).geoKeywords,["old only"]);
    assert.equal((await restore()).ok,true); await check();
    assert.equal((await listContacts({roleIds:["Admin"]})).length,0);
    assert.deepEqual((await getKeywordsFromDb(appConfig)).geoKeywords,["restored keyword"]);
    assert.equal((await testConnection(appConfig)).ok,true);
    await closePostgresPoolsAndCaches();
    assert.equal((await restore()).ok,true); await check();
    assert.equal(quiesced,false);
    const beforeFailure=releaseCount;
    const invalid=path.join(root,"bad.dump");await fs.writeFile(invalid,"PGDMPbad");
    await assert.rejects(restore(invalid,8));
    const truncated=path.join(root,"truncated.dump");
    await fs.copyFile(upload,truncated);await fs.truncate(truncated,Math.floor(bytes/2));
    await assert.rejects(restore(truncated,Math.floor(bytes/2)));
    assert.equal(quiesced,false);assert.ok(releaseCount>beforeFailure);
    // Existing manual download reservation blocks a competing restore.
    dump=await createDatabaseDump();
    await assert.rejects(restore(),{status:409});
    await dump.cleanup();dump=null;
    await assert.rejects(restoreDatabaseUpload(createReadStream(upload),{contentLength:bytes,target:source,trusted:true}),{status:400});
    await assert.rejects(restoreDatabaseUpload(createReadStream(upload),{contentLength:bytes,target}),{status:400});
    const oldLimit=process.env.EINFO_DB_RESTORE_MAX_BYTES;
    try {process.env.EINFO_DB_RESTORE_MAX_BYTES="5";await assert.rejects(restore(),{status:413});}
    finally {if(oldLimit===undefined)delete process.env.EINFO_DB_RESTORE_MAX_BYTES;else process.env.EINFO_DB_RESTORE_MAX_BYTES=oldLimit;}
    // Production-style role separation: the ordinary application role is
    // not elevated and cannot create databases. Existing CI operator can.
    await c.query("CREATE ROLE einfo_ci_app LOGIN PASSWORD 'einfo_ci_app_only'");
    await c.query("ALTER DATABASE einfo_ci_restore OWNER TO einfo_ci_app");
    await saveConfig({...config,database:target,user:"einfo_ci_app",password:"einfo_ci_app_only"});
    await assert.rejects(restore(),{status:409,message:/vorhandenes CREATEDB/});
    process.env.EINFO_DB_RESTORE_USER="einfo_ci";
    process.env.EINFO_DB_RESTORE_PASSWORD=config.password;
    try {
      assert.equal((await restore()).ok,true);
      assert.equal((await c.query("SELECT pg_get_userbyid(datdba) AS owner FROM pg_database WHERE datname=$1",[target])).rows[0].owner,"einfo_ci_app");
      assert.equal((await c.query("SELECT rolcreatedb OR rolsuper AS elevated FROM pg_roles WHERE rolname='einfo_ci_app'")).rows[0].elevated,false);
    } finally {
      delete process.env.EINFO_DB_RESTORE_USER;delete process.env.EINFO_DB_RESTORE_PASSWORD;
      await saveConfig({...config,database:target});
    }
    const extras=await c.query("SELECT datname FROM pg_database WHERE datname LIKE 'einfo_old_%' OR (datname LIKE 'einfo_restore_%' AND datname<>$1)",[target]);
    assert.deepEqual(extras.rows,[]);
  }finally{
    await closePostgresPoolsAndCaches().catch(()=>{});
    await close().catch(()=>{});
    if(dump)await dump.cleanup();
    if(created)await c.query("DROP DATABASE einfo_ci_restore").catch(()=>{});
    await c.query("DROP SCHEMA IF EXISTS einfo_ci_roundtrip CASCADE; DROP SCHEMA IF EXISTS einfo_ci_second CASCADE").catch(()=>{});
    await c.query("DROP ROLE IF EXISTS einfo_ci_app").catch(()=>{});
    await c.query("DROP ROLE IF EXISTS einfo_ci_missing_owner").catch(()=>{});
    await c.end().catch(()=>{});
    await fs.rm(root,{recursive:true,force:true});
  }
});
