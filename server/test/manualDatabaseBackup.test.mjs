import test from "node:test";
import assert from "node:assert/strict";
import {validateRestoreTarget,postgresToolMajor,assertMatchingMajor} from "../services/manualDatabaseBackup.js";
test("DB-Restore erlaubt nur die aktive konfigurierte Datenbank",()=>{
  const cfg={database:"einfo_osm"};
  for(const name of ["","einfo_restore","postgres","template0","template1","postgresql://host/db","x y"])
    assert.throws(()=>validateRestoreTarget(cfg,name));
  assert.equal(validateRestoreTarget(cfg,"einfo_osm"),"einfo_osm");
  for(const database of ["postgres","template0","template1"]) assert.throws(()=>validateRestoreTarget({database},database));
});

test("PostgreSQL-Clientversionen müssen zum Server passen",()=>{
  assert.equal(postgresToolMajor("pg_restore (PostgreSQL) 16.4 (Ubuntu)"),16);
  assert.doesNotThrow(()=>assertMatchingMajor("160004",{pg_dump:"pg_dump (PostgreSQL) 16.9",pg_restore:"pg_restore (PostgreSQL) 16.1"}));
  assert.throws(()=>assertMatchingMajor("160004",{pg_restore:"pg_restore (PostgreSQL) 18.1"}),{status:409});
  assert.throws(()=>postgresToolMajor("unknown"));
});
