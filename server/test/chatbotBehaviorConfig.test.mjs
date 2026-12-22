import {test} from "node:test";
import assert from "node:assert/strict";
import {defaultChatbotBehavior,validateChatbotBehavior} from "../utils/chatbotBehaviorConfig.mjs";
import {createChatbotBehaviorStore} from "../services/configChatbotBehavior.mjs";

test("chatbot context configuration validates each value and refuses missing/extra fields",()=>{
  assert.deepEqual(validateChatbotBehavior(defaultChatbotBehavior),defaultChatbotBehavior);
  assert.equal(validateChatbotBehavior({...defaultChatbotBehavior,ragScoreThreshold:0}).ragScoreThreshold,0);
  for(const invalid of [{...defaultChatbotBehavior,ragTopK:0},{...defaultChatbotBehavior,defaultSeed:1.2},
    {...defaultChatbotBehavior,ragScoreThreshold:"0.4"},{...defaultChatbotBehavior,unsafe:true},{}]){
    assert.throws(()=>validateChatbotBehavior(invalid),{status:400});
  }
});
test("admin store validates before writing and fails on corrupted SQL policy",async()=>{
  let stored={...defaultChatbotBehavior},actor;
  const store=createChatbotBehaviorStore({get:async()=>stored,update:async(fn,by)=>{actor=by;stored=fn(stored);return stored;}});
  const updated=await store.update({...stored,ragTopK:9},42);
  assert.equal(updated.ragTopK,9);assert.equal(actor,42);
  assert.equal((await store.get()).ragTopK,9);
  assert.throws(()=>store.update({...stored,ragTopK:999},42),{status:400});
  stored={};await assert.rejects(store.get(),{status:503});
});
test("own district is optional for stored settings and normalized",()=>{
  const {ownDistrict,...stored}=defaultChatbotBehavior;
  assert.equal(ownDistrict,"");
  assert.equal(validateChatbotBehavior(stored).ownDistrict,"");
  assert.equal(validateChatbotBehavior({...stored,ownDistrict:"  Bezirk Musterbezirk an der Au "}).ownDistrict,"Musterbezirk an der Au");
  for(const ownDistrict of [5,null,"<b>","x".repeat(81),"A\nB"].filter(value=>value!==null))
    assert.throws(()=>validateChatbotBehavior({...stored,ownDistrict}),{status:400});
});
