import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {postgresToolMajor,assertMatchingMajor,restoreDatabaseUpload,restoreSystemPackageUpload} from "../services/manualDatabaseBackup.js";
test("PostgreSQL-Clientversionen müssen zum Server passen",()=>{
  assert.equal(postgresToolMajor("pg_restore (PostgreSQL) 16.4 (Ubuntu)"),16);
  assert.doesNotThrow(()=>assertMatchingMajor("160004",{pg_dump:"pg_dump (PostgreSQL) 16.9",pg_restore:"pg_restore (PostgreSQL) 16.1"}));
  assert.throws(()=>assertMatchingMajor("160004",{pg_restore:"pg_restore (PostgreSQL) 18.1"}),{status:409});
  assert.throws(()=>postgresToolMajor("unknown"));
});

test("SQL restore reserves the shared slot before checking Stab status and releases it on rejection",async t=>{
  const env={EINFO_DB_INSTALLATION_ID:"12345678-1234-1234-1234-123456789abc",EINFO_DB_HOST:"127.0.0.1",
    EINFO_DB_CORE_USER:"einfo_core_runtime",EINFO_DB_CORE_PASSWORD:"runtime",
    EINFO_DB_RESTORE_CORE_USER:"restore_operator",EINFO_DB_RESTORE_CORE_PASSWORD:"separate",
    EINFO_DB_RESTORE_CORE_HOST:"127.0.0.1",EINFO_DB_RESTORE_CORE_PORT:"5432",EINFO_DB_RESTORE_CORE_DATABASE:"einfo_core"};
  const dataDir=await fs.mkdtemp(path.join(os.tmpdir(),"einfo-restore-guard-"));
  t.after(()=>fs.rm(dataDir,{recursive:true,force:true}));
  await fs.mkdir(path.join(dataDir,"conf"));
  await fs.writeFile(path.join(dataDir,"conf","stab_start_pending.json"),"{}");
  const options={role:"core",target:"einfo_core",trusted:true,env,dataDir,quiesce:{}};
  const first=restoreDatabaseUpload(null,options);
  const rejected=assert.rejects(first,/außerhalb aktiver Stabsarbeit/);
  await assert.rejects(restoreDatabaseUpload(null,options),/Datenbankoperation läuft bereits/);
  await assert.rejects(restoreSystemPackageUpload(null,{}),/Datenbankoperation läuft bereits/);
  await rejected;
  await assert.rejects(restoreDatabaseUpload(null,options),/außerhalb aktiver Stabsarbeit/);
  await assert.rejects(restoreDatabaseUpload(null,{...options,quiesce:{active:true}}),/Datenbankoperation läuft bereits/);
});

test("system restore uses a valid shared PostgreSQL named dollar-quote guard",async()=>{
  const {INACTIVE_CORE_PACKAGE_SQL}=await import("../services/postgresRestoreTools.mjs");
  assert.match(INACTIVE_CORE_PACKAGE_SQL,/DO \$einfo_package\$ BEGIN/);
  assert.match(INACTIVE_CORE_PACKAGE_SQL,/END \$einfo_package\$;/);
  assert.match(INACTIVE_CORE_PACKAGE_SQL,/singleton AND NOT active/);
});
