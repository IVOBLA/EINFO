import test from "node:test";
import assert from "node:assert/strict";
import { backupDatabaseTarget, backupWorkerEnvironment, workerDatabaseTarget } from "../db/backupTargets.mjs";
const env={EINFO_DB_INSTALLATION_ID:"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",EINFO_DB_HOST:"localhost"};
for(const role of ["core","config","geo"]){
  const prefix=role.toUpperCase();
  env[`EINFO_DB_${prefix}_USER`]=`einfo_${role}_runtime`;
  env[`EINFO_DB_${prefix}_PASSWORD`]="runtime-"+role;
  env[`EINFO_DB_BACKUP_${prefix}_USER`]=`einfo_${role}_backup`;
  env[`EINFO_DB_BACKUP_${prefix}_PASSWORD`]="backup-"+role;
}
test("Geo and web places can never be scheduled or used as automatic backup targets",()=>{
  for(const target of ["geo","webplaces"])for(const kind of ["scheduled-internal","scheduled-external","auto"]){
    assert.throws(()=>backupDatabaseTarget(target,kind,env));
  }
  for(const target of ["einfo_geo","postgres","../config",undefined])assert.throws(()=>backupDatabaseTarget(target,"manual",env));
  const partial=backupDatabaseTarget("webplaces","manual",env);
  assert.equal(partial.database,"einfo_geo");assert.equal(partial.partial,true);
  assert.equal(backupDatabaseTarget("core","scheduled-internal",env).database,"einfo_core");
});
test("backup child receives only the selected read-only login",()=>{
  const cfg=backupDatabaseTarget("config","manual",env);
  const childEnv=backupWorkerEnvironment(cfg,{...env,PATH:"/usr/bin",EINFO_DB_RESTORE_PASSWORD:"restore"});
  assert.equal(childEnv.EINFO_DB_CONFIG_USER,"einfo_config_backup");
  assert.equal(childEnv.EINFO_DB_CORE_PASSWORD,undefined);
  assert.equal(childEnv.EINFO_DB_RESTORE_PASSWORD,undefined);
  assert.equal(childEnv.EINFO_DB_BACKUP_GEO_PASSWORD,undefined);
  assert.equal(workerDatabaseTarget("config","manual",childEnv).user,cfg.user);
  assert.throws(()=>workerDatabaseTarget("core","manual",childEnv));
  assert.throws(()=>workerDatabaseTarget("config","manual",env));
});
