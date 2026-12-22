import test from "node:test";
import assert from "node:assert/strict";
import {verifyNoDatabaseSessions} from "../installerGate.mjs";
test("owner session exclusion is fixed and only an explicit idle answer is accepted",async()=>{
  for(const rows of [[{idle:true}],[{idle:false}],[{idle:"true"}],[],[{idle:true},{idle:true}]]){
    const core={processID:12,async query(sql,params){assert.match(sql,/pg_stat_activity/);assert.deepEqual(params,[["einfo_core","einfo_config"],[12,14]]);return {rows};}};
    assert.equal(await verifyNoDatabaseSessions({core,config:{processID:14}}),rows.length===1&&rows[0].idle===true);
  }
});
test("missing or duplicate owner PIDs fail closed without querying",async()=>{
  const core={processID:12,query:()=>assert.fail("must not query")};
  for(const pid of [null,undefined,12,0,-1,"14"])assert.equal(await verifyNoDatabaseSessions({core,config:{processID:pid}}),false);
});
test("database failure is propagated",async()=>{
  await assert.rejects(verifyNoDatabaseSessions({core:{processID:12,query:async()=>{throw Error("unavailable");}},config:{processID:14}}),/unavailable/);
});

test("offline guard includes Geo, prepared transactions and a fresh session snapshot",async()=>{
  const core={processID:12,query:async(sql,params)=>{
    assert.match(sql,/pg_prepared_xacts/);
    assert.match(sql,/pg_stat_clear_snapshot/);
    assert.deepEqual(params,[["einfo_core","einfo_config","einfo_geo"],[12,14,16]]);
    return {rows:[{idle:true}]};
  }};
  const config={processID:14};
  assert.equal(await verifyNoDatabaseSessions({core,config,geo:{processID:16}}),true);
  assert.equal(await verifyNoDatabaseSessions({core,config,geo:{processID:14}}),false);
  assert.equal(await verifyNoDatabaseSessions({core,config,geo:null}),false);
});

test("bereitgestellter Modulinstaller enthält jede importierte Datei",async()=>{
  const {execFileSync}=await import("node:child_process");
  const fs=await import("node:fs"),os=await import("node:os"),path=await import("node:path"),{fileURLToPath}=await import("node:url");
  const stage=fs.mkdtempSync(path.join(os.tmpdir(),"einfo-stage-"));
  try{
    execFileSync(process.execPath,[fileURLToPath(new URL("../../../server/scripts/stageDatabaseInstaller.mjs",import.meta.url)),stage,"--ki-benchmark"]);
    const open=[path.join(stage,"server/scripts/kiBenchmarkLifecycle.mjs")],seen=new Set();
    while(open.length){
      const file=open.pop();
      if(seen.has(file))continue;
      seen.add(file);
      for(const [,name] of fs.readFileSync(file,"utf8").matchAll(/(?:from\s*|import\s*\(?\s*)["'](\.{1,2}\/[^"']+\.m?js)["']/g)){
        const target=path.resolve(path.dirname(file),name);
        assert.ok(fs.existsSync(target),path.relative(stage,file)+" importiert "+name);
        open.push(target);
      }
    }
    assert.ok([...seen].some(file=>file.endsWith("failureCatalog.mjs")));
  }finally{fs.rmSync(stage,{recursive:true,force:true});}
});
