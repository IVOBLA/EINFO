import test from "node:test";
import assert from "node:assert/strict";
import {createAiActionCommands,validateAiAction} from "../services/aiActionCommands.mjs";
const scope={id:"current",generation:null},actor={id:"user",label:"User",roles:["S2"]},role="S2";
const target="00000000-0000-4000-8000-000000000001";
function fixture(){
  let count=0,time=0,allowed=true,revision=1;
  const records=new Map();
  const tx={
    incidents:{
      get:async()=>({revision,column_id:"neu"}),item:async()=>({id:target,content:"Existing"}),
      create:async()=>{count++;},move:async()=>{count++;},
    },
    aiActions:{
      get:async({id,actor})=>actor.id==="user"?records.get(id):undefined,
      append:async({id,action,snapshot})=>{
        if(action==="proposed")records.set(id,{proposal:snapshot});
        else records.get(id).terminal={action,snapshot};
      },
    },
  };
  const domain={snapshot:async fn=>fn({scenario_id:scope.id,generation:scope.generation},{aiActions:tx.aiActions}),atomic:async(options,callback)=>{assert.equal(options.board,true);assert.deepEqual(options.roleIds,[role]);return callback(tx,{status:"active",active:true});}};
  const commands=createAiActionCommands({domain,authorize:async()=>{if(!allowed)throw Object.assign(Error("Denied"),{status:403});},now:()=>time});
  return {commands,count:()=>count,deny:()=>{allowed=false;},allow:()=>{allowed=true;},expire:()=>{time+=600001;},change:()=>{revision++;}};
}
const args={scope,actor,role};
const input={action:"board.create",parameters:{title:"Einsatz"}};
test("action contract rejects unknown operations, injected properties and partial coordinates",()=>{
  for(const bad of [{action:"sql",parameters:{}},{...input,role:"Admin"},
    {action:"board.create",parameters:{title:"x",actorId:"Admin"}},
    {action:"board.create",parameters:{title:"x",latitude:46}},
    {action:"task.status",parameters:{id:target,status:"foo"}}])
    assert.throws(()=>validateAiAction(bad),{status:400});
  assert.deepEqual(validateAiAction(input),input);
});
test("proposal changes nothing, confirmation is idempotent and owner-bound",async()=>{
  const f=fixture(),p=await f.commands.prepare({...args,input});
  assert.equal(f.count(),0);
  await assert.rejects(f.commands.resolve({...args,actor:{...actor,id:"other"},id:p.id,confirm:true}),{status:404});
  await assert.rejects(f.commands.resolve({...args,role:"Admin",id:p.id,confirm:true}),{status:403});
  assert.equal((await f.commands.resolve({...args,id:p.id,confirm:true})).status,"confirmed");
  assert.equal(f.count(),1);
  assert.equal((await f.commands.resolve({...args,id:p.id,confirm:true})).replayed,true);
  assert.equal(f.count(),1);
});
test("reject, expiry, revoked permission and stale revision prevent execution",async()=>{
  const f=fixture(),p=await f.commands.prepare({...args,input});
  await f.commands.resolve({...args,id:p.id,confirm:false});
  await assert.rejects(f.commands.resolve({...args,id:p.id,confirm:true}),{status:409});
  const q=await f.commands.prepare({...args,input});
  f.deny();
  await assert.rejects(f.commands.resolve({...args,id:q.id,confirm:true}),{status:403});
  f.allow();f.expire();
  await assert.rejects(f.commands.resolve({...args,id:q.id,confirm:true}),{status:409});
  const m=await f.commands.prepare({...args,input:{action:"board.move",parameters:{id:target,to:"erledigt"}}});
  f.change();
  await assert.rejects(f.commands.resolve({...args,id:m.id,confirm:true}),{status:409});
  assert.equal(f.count(),0);
});
