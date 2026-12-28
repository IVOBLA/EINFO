import assert from "node:assert/strict";
import test from "node:test";
import {createOperationalChatbot} from "../services/operationalChatbot.mjs";
const scope={id:"workspace",generation:null};
test("chatbot snapshot batches operational data and uses authoritative online roles",async()=>{
  let roles;
  const service=createOperationalChatbot({getOnlineRoles:async()=>["S2"]});
  const state={scenario_id:scope.id,generation:null,title:"Test"};
  const result=await service.read({board:async()=>({columns:{}}),taskBoards:async({roleIds})=>{roles=roleIds;return {};},protocolEntries:async()=>[]},state);
  assert.deepEqual(result.scope,scope);
  assert.deepEqual(result.roles.active,["S2"]);
  assert.equal(roles.length,8);
  assert.equal(result.scenario.einsatztitel,"Test");
});
test("Lesesicht ist die einzige Aufgabe: kein Schreibweg für Antworten des Modells",()=>{
  assert.deepEqual(Object.keys(createOperationalChatbot({getOnlineRoles:async()=>[]})),["read"]);
});
