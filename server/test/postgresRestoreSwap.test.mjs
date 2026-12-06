import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {replaceDatabase,assertSupportedArchive,verifyRetainedReplacement} from "../services/postgresRestoreSwap.js";

async function simulate({failRename=false,failRestore=false,external=false,missingRights=false,failDrop=false,ambiguousCommit=false,retainPrevious=false,draining=false,prepared=false,autovacuum=false}={}) {
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),"einfo-swap-test-"));
  const statements=[], journal=[], tools=[];
  const meta={default_acl:true,settings:[],no_comment:true,no_label:true,no_slots:true,no_subscription:true,owner:"admin",datallowconn:true,datistemplate:false,datconnlimit:-1,encoding:"UTF8",datcollate:"C",datctype:"C",spcname:"pg_default",properties:{encoding:6}};
  let renameCount=0, idleCount=0, infoCount=0, stagingIdleCount=0;
  const client={
    async connect(){},async end(){},
    async query(sql,args){
      statements.push(sql);
      if(sql.includes("pg_try_advisory_lock"))return {rows:[{locked:true}]};
      if(sql.includes("to_jsonb(d)"))return {rows:[{...meta,oid:args[0]==="einfo"?101:202,datallowconn:++infoCount<3}]};
      if(sql.includes("AS can_create"))return {rows:[{can_create:true,can_own:true}]};
      if(sql.includes("AS idle")) {
        if(args[0].startsWith("einfo_restore_") && args[1]===0 && ++stagingIdleCount===1 && (draining||prepared))
          return {rows:[{idle:false,prepared}]};
        if(args[0]==="einfo"&&++idleCount===1&&(external||autovacuum))return {rows:[{idle:false,autovacuum,other:external}]};
        return {rows:[{idle:true}]};
      }
      if(sql.includes("AS present"))return {rows:[{present:true}]};
      if(sql.startsWith("CREATE DATABASE")&&missingRights)throw Object.assign(new Error("internal"),{code:"42501"});
      if(sql.includes("RENAME TO")&&++renameCount===2&&failRename)throw Object.assign(new Error("second rename"),{code:"55006"});
      if(sql==="COMMIT"&&ambiguousCommit)throw Object.assign(new Error("network"),{code:"08006"});
      if(sql.startsWith('DROP DATABASE "einfo_old_')&&failDrop)throw Object.assign(new Error("drop"),{code:"55006"});
      return {rows:[]};
    }
  };
  let error,replacement;
  try {
    replacement=await replaceDatabase({cfg:{database:"einfo",user:"admin"},file:"test.dump",dir,connect:()=>client,env:{},
      run:async command=>tools.push(command),
      restoreSql:async (_cfg,_staging,_sql,_env,freeze)=>{await freeze(123);if(failRestore)throw new Error("bad SQL");},
      retainPrevious,journal:async entry=>journal.push(entry)});
  } catch(e){error=e;} finally{await fs.rm(dir,{recursive:true,force:true});}
  return {statements,journal,tools,error,replacement,stagingIdleCount};
}
test("complete replacement publishes both renames in one transaction; only temporary old DB dropped",async()=>{
  const r=await simulate();assert.equal(r.error,undefined);
  const {statements:s}=r;
  const begin=s.indexOf("BEGIN"),commit=s.indexOf("COMMIT");
  assert.equal(s.slice(begin+1,commit).filter(q=>q.includes("RENAME TO")).length,2);
  assert.ok(s[commit+1].startsWith('DROP DATABASE "einfo_old_'));
  assert.ok(s.at(-1).includes('ALTER DATABASE "einfo" ALLOW_CONNECTIONS true'));
  assert.deepEqual(r.tools,["pg_restore"]);assert.equal(r.journal.at(-1),null);
  const {staging,previous}=r.journal[0];
  assert.match(staging,/^einfo_restore_[0-9a-f]{24}$/);
  assert.equal(previous,staging.replace("restore","old"));
  assert.deepEqual(r.journal.slice(0,-1),["freeze","create","restore","cutover","cleanup","resume"].map((phase,i)=>({target:"einfo",staging,previous,targetOid:101,stagingOid:i<2?undefined:202,phase})));
});
test("SQL failure, second rename failure and missing CREATE privilege leave original target intact",async()=>{
  for(const opts of [{failRestore:true},{failRename:true},{missingRights:true}]){
    const r=await simulate(opts); assert.equal(r.error.status,409);
    assert.ok(r.statements.at(-1).includes('ALTER DATABASE "einfo" ALLOW_CONNECTIONS true'));
    assert.ok(!r.statements.some(q=>q.startsWith('DROP DATABASE "einfo_old_')));
    if(opts.failRename)assert.ok(r.statements.includes("ROLLBACK"));
  }
});
test("external session rejects before freeze and a definite cleanup failure reverses cutover",async()=>{
  const a=await simulate({external:true});assert.equal(a.error.status,409);
  assert.ok(!a.statements.some(q=>q.includes("ALLOW_CONNECTIONS false")));
  const b=await simulate({failDrop:true});assert.equal(b.error.status,409);
  assert.equal(b.statements.filter(q=>q.includes("RENAME TO")).length,4);
  assert.ok(b.statements.at(-1).includes('ALTER DATABASE "einfo" ALLOW_CONNECTIONS true'));
});
test("replication and database archive definitions are rejected",()=>{
  assert.throws(()=>assertSupportedArchive("12; 0 0 SUBSCRIPTION - repl owner"));
  assert.throws(()=>assertSupportedArchive("13; 0 0 DATABASE - db owner"));
  assert.doesNotThrow(()=>assertSupportedArchive("14; 0 5 TABLE public test owner"));
});

test("Mehrdeutiger Commit behält vollständiges Cutover-Journal für die Wiederaufnahme",async()=>{
  const r=await simulate({ambiguousCommit:true});
  assert.equal(r.error.maintenanceRequired,true);
  assert.deepEqual(r.journal.map(entry=>entry?.phase),["freeze","create","restore","cutover"]);
  const {staging,previous}=r.journal[0];
  assert.deepEqual(r.journal.at(-1),{target:"einfo",staging,previous,targetOid:101,stagingOid:202,phase:"cutover"});
  assert.ok(!r.statements.some(q=>q.startsWith("DROP DATABASE")));
});

test("coordinator retains and freezes both database versions after atomic swap",async()=>{
  const r=await simulate({retainPrevious:true});
  assert.equal(r.error,undefined);
  assert.equal(r.journal.at(-1).phase,"retained");
  assert.equal(r.replacement.targetOid,101);
  assert.equal(r.replacement.stagingOid,202);
  assert.equal(r.statements.at(-1),"COMMIT");
  assert.ok(!r.statements.some(q=>q.startsWith("DROP DATABASE")));
  assert.ok(!r.statements.some(q=>q.includes("ALLOW_CONNECTIONS true")));
});

test("single restore retains old database through runtime verification and journals all transitions",async()=>{
  for(const failed of [false,true]){
    const events=[];
    const operation=verifyRetainedReplacement({cfg:{database:"einfo"},replacement:{target:"einfo"},
      record:async phase=>events.push(phase),
      finish:async ({action})=>events.push(action==="open"?"open-db":"discard-db"),
      verify:async()=>{events.push("verify-app");if(failed)throw Error("failed verification");}});
    if(failed){
      await assert.rejects(operation,{status:503,maintenanceRequired:true});
      assert.deepEqual(events,["open","open-db","verification","verify-app"]);
    }else{
      await operation;
      assert.deepEqual(events,["open","open-db","verification","verify-app","cleanup","discard-db","resume"]);
    }
  }
});

test("closed staging backend may drain briefly, but a prepared transaction rejects immediately",async()=>{
  const draining=await simulate({draining:true});
  assert.equal(draining.error,undefined);
  assert.equal(draining.stagingIdleCount,2);
  const prepared=await simulate({prepared:true});
  assert.equal(prepared.error.status,409);
  assert.equal(prepared.stagingIdleCount,1);
  assert.ok(!prepared.statements.some(q=>q.includes("RENAME TO")));
});

test("initial autovacuum may finish without weakening foreign-client rejection",async()=>{
  const vacuum=await simulate({autovacuum:true});assert.equal(vacuum.error,undefined);
  const foreign=await simulate({external:true});assert.equal(foreign.error.reason,"foreign-session");
  assert.ok(!foreign.statements.some(q=>q.includes("ALLOW_CONNECTIONS false")));
  const prepared=await simulate({prepared:true});assert.equal(prepared.error.reason,"prepared-transaction");
});
