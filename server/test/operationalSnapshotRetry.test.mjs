import test from "node:test";
import assert from "node:assert/strict";
import {createOperationalDomain} from "../services/operationalDomain.mjs";

const conflicted=()=>Object.assign(Error("concurrent state update"),{code:"40001"});
const state={active:false,scenario_id:null,generation:null,changed_at:new Date()};

test("snapshot retries a serialization conflict before invoking the domain reader",async()=>{
  let attempts=0,reads=0;
  const domain=createOperationalDomain({transaction:async fn=>{
    const attempt=++attempts;
    return fn({query:async sql=>{
      if(sql.startsWith("SET TRANSACTION"))return {};
      assert.match(sql,/scenario_state.*FOR SHARE/);
      if(attempt===1)throw conflicted();
      return {rows:[state]};
    }});
  },dataDir:"/unused"});
  assert.equal(await domain.snapshot((current,read)=>{
    reads++;
    assert.equal(current.active,false);
    assert.equal(read,null);
    return "value";
  }),"value");
  assert.equal(attempts,2);
  assert.equal(reads,1);
});

test("snapshot never repeats a reader callback or retries an unrelated failure",async()=>{
  let attempts=0,reads=0;
  const domain=createOperationalDomain({transaction:async fn=>{
    attempts++;
    return fn({query:async sql=>sql.startsWith("SET TRANSACTION")?{}:{rows:[state]}});
  },dataDir:"/unused"});
  await assert.rejects(domain.snapshot(()=>{reads++;throw conflicted();}),{code:"40001"});
  assert.equal(attempts,1);
  assert.equal(reads,1);
  const bounded=createOperationalDomain({transaction:async fn=>{
    attempts++;
    return fn({query:async sql=>{if(sql.startsWith("SET TRANSACTION"))return {};throw conflicted();}});
  },dataDir:"/unused"});
  await assert.rejects(bounded.snapshot(()=>{throw Error("unreachable");}),{code:"40001"});
  assert.equal(attempts,4);
});


test("SQL-only snapshots retain repeatable reads without locking the lifecycle row",async()=>{
  const statements=[];
  const domain=createOperationalDomain({transaction:fn=>fn({query:async sql=>{
    statements.push(sql);
    return {rows:[state]};
  }}),dataDir:"/unused"});
  const result=await domain.snapshot(current=>current,{readOnly:true});
  assert.equal(result.scenario_id,null);
  assert.match(statements[0],/REPEATABLE READ READ ONLY$/);
  assert.match(statements[1],/WHERE singleton=true$/);
});
