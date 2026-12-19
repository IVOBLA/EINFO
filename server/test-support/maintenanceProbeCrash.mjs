// Disposable PostgreSQL integration fixture only. This process represents
// the Core service holding the transaction, never the isolated model worker.
import pg from "pg";
import assert from "node:assert/strict";
import {createDatabaseRegistry,readDatabaseBootstrap} from "../db/registry.mjs";
import {createExclusiveMaintenanceRepository} from "../services/exclusiveMaintenanceRepository.mjs";
import {createExclusiveMaintenance} from "../utils/exclusiveMaintenance.mjs";
import {createRestoreGate} from "../utils/restoreGate.mjs";

assert.equal(process.env.EINFO_DB_INTEGRATION,"1");
assert.equal(process.env.EINFO_DB_HOST,"127.0.0.1");
assert.equal(process.connected,true);
const targets=readDatabaseBootstrap();
const db=createDatabaseRegistry({Pool:pg.Pool,loadTargets:()=>targets});
const repository=createExclusiveMaintenanceRepository({transaction:db.coreTransaction,
  configTransaction:db.configTransaction,geoTransaction:db.geoTransaction});
const maintenance=createExclusiveMaintenance({gate:createRestoreGate(),repository,
  checkPreconditions:async()=>{},verifyRecovery:async()=>assert.fail()});
const lease=await maintenance.acquire({id:process.argv[2],actor:"ci",purpose:"ki-benchmark"});
await lease.withTransactionFence(db.coreRollbackTransaction,async client=>{
  const {rows}=await client.query("UPDATE public.scenario_state SET changed_at=changed_at+interval '1 day' WHERE singleton RETURNING changed_at::text AS changed,pg_backend_pid() AS pid");
  assert.equal(rows.length,1);
  // Never send COMMIT or ROLLBACK. The parent terminates this process only
  // after verifying that the transaction is open and its write is isolated.
  process.once("disconnect",()=>process.exit(1));
  process.send(rows[0]);
  await new Promise(()=>{});
},{rollbackOnly:true});
