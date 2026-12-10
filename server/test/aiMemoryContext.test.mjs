import test from "node:test";
import assert from "node:assert/strict";
import {readAiMemoryContext} from "../services/aiMemoryContext.mjs";
const actor={id:"1",roles:["S2"]},state={scenario_id:"a",generation:null};
test("only the authenticated user's actual role can retrieve private AI knowledge",async()=>{
  let calls=0;
  const repository={list:async options=>{calls++;assert.equal(options.actor.id,"1");assert.equal(options.role,"S2");return [{id:"x",scope_kind:"user",scope_key:"1",subject:"A",content:"B",verified:false}];}};
  const loadRoles=async()=>[{id:"S2",apps:{aufgabenboard:"view"}}];
  assert.deepEqual(await readAiMemoryContext({state,actor,role:"S3",repository,loadRoles}),[]);
  assert.equal(calls,0);
  const [entry]=await readAiMemoryContext({state,actor,role:"S2",repository,loadRoles});
  assert.equal(entry.content,"B");assert.equal(entry.scope,"user");assert.ok(!Object.hasOwn(entry,"scope_key"));assert.equal(calls,1);
});
test("shared automatic analysis has no user or role identity",async()=>{
  const result=await readAiMemoryContext({state,sharedOnly:true,repository:{list:async args=>{assert.equal(args.sharedOnly,true);assert.equal(args.actor,undefined);return [];}}});
  assert.deepEqual(result,[]);
});
