import test from "node:test";
import assert from "node:assert/strict";
import {postgresToolMajor,assertMatchingMajor} from "../services/manualDatabaseBackup.js";
test("PostgreSQL-Clientversionen müssen zum Server passen",()=>{
  assert.equal(postgresToolMajor("pg_restore (PostgreSQL) 16.4 (Ubuntu)"),16);
  assert.doesNotThrow(()=>assertMatchingMajor("160004",{pg_dump:"pg_dump (PostgreSQL) 16.9",pg_restore:"pg_restore (PostgreSQL) 16.1"}));
  assert.throws(()=>assertMatchingMajor("160004",{pg_restore:"pg_restore (PostgreSQL) 18.1"}),{status:409});
  assert.throws(()=>postgresToolMajor("unknown"));
});
