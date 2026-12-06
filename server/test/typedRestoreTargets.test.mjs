import test from "node:test";
import assert from "node:assert/strict";
import {resolveTypedRestore,typedRestoreTargets} from "../db/restoreTargets.mjs";
import {restoredSchemaValidation} from "../db/restoreValidation.mjs";
const env={EINFO_DB_INSTALLATION_ID:"12345678-1234-1234-1234-123456789abc",EINFO_DB_HOST:"127.0.0.1",EINFO_DB_PORT:"5432",
  EINFO_DB_CORE_USER:"einfo_core_runtime",EINFO_DB_CORE_PASSWORD:"runtime",
  EINFO_DB_RESTORE_CORE_USER:"restore_operator",EINFO_DB_RESTORE_CORE_PASSWORD:"separate",
  EINFO_DB_RESTORE_CORE_HOST:"127.0.0.1",EINFO_DB_RESTORE_CORE_PORT:"5432",EINFO_DB_RESTORE_CORE_DATABASE:"einfo_core"};
test("Restore accepts only configured logical targets with separate endpoint-bound operator",()=>{
  const {cfg,operator}=resolveTypedRestore("core","einfo_core",env);
  assert.equal(cfg.user,"einfo_core_runtime");assert.equal(operator.user,"restore_operator");
  for(const [role,target] of [["geo","einfo_core"],["webplaces","einfo_geo"],["core","postgres"],["core","einfo_config"]])
    assert.throws(()=>resolveTypedRestore(role,target,env));
  for(const change of [{EINFO_DB_RESTORE_CORE_HOST:"other"},{EINFO_DB_RESTORE_CORE_PASSWORD:"runtime"},
    {EINFO_DB_RESTORE_CORE_USER:"einfo_core_runtime"},{EINFO_DB_RESTORE_CORE_USER:"einfo_geo_backup"},
    {EINFO_DB_RESTORE_CORE_DATABASE:"postgres"},{EINFO_DB_RESTORE_CORE_USER:undefined}])
    assert.throws(()=>resolveTypedRestore("core","einfo_core",{...env,...change}),{status:503});
  assert.deepEqual(typedRestoreTargets(env),[
    {role:"core",target:"einfo_core",enabled:true},{role:"geo",target:"einfo_geo",enabled:false},{role:"config",target:"einfo_config",enabled:false}]);
  const sql=restoredSchemaValidation(cfg);
  assert.match(sql,/logical_role='core'/);assert.match(sql,/public.einfo_etb/);
  assert.doesNotMatch(sql,/separate|runtime'/);
});

test("managed restore never returns the legacy operator credentials to the web process",()=>{
  const result=resolveTypedRestore("core","einfo_core",{...env,EINFO_DB_RESTORE_SOCKET:"/run/einfo-restore.sock"});
  assert.equal(result.managed,true);assert.equal(result.operator,undefined);
  assert.equal(result.cfg.user,"einfo_core_runtime");
  assert.doesNotMatch(JSON.stringify(result),/restore_operator|separate/);
});
