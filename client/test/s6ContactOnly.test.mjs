import {test} from "node:test";
import assert from "node:assert/strict";
import {refreshRolePolicy,isS6ContactOnly} from "../src/auth/roleUtils.js";

test("S6-Kontakt-only richtet sich nach allen zugewiesenen Board-Rechten, nicht nach der Ansicht",async()=>{
  const original=globalThis.fetch;
  let s6Level="view";
  globalThis.fetch=async()=>({ok:true,json:async()=>[
    {id:"S6",apps:{einsatzboard:s6Level,kachelkontakt:"edit"}},
    {id:"S2",apps:{einsatzboard:"edit"}},
    {id:"S1",apps:{einsatzboard:"view"}},
  ]});
  try {
    await refreshRolePolicy();
    for(const workplace of [undefined,"S6","S1"]){
      assert.equal(isS6ContactOnly({role:"S6"},workplace),true);
      assert.equal(isS6ContactOnly({roles:["S1","S6"]},workplace),true);
      assert.equal(isS6ContactOnly({roles:["S2","S6"]},workplace),false);
      assert.equal(isS6ContactOnly({role:"S2"},workplace),false);
    }
    s6Level="edit";
    await refreshRolePolicy();
    for(const workplace of [undefined,"S6","S1"])
      assert.equal(isS6ContactOnly({role:"S6"},workplace),false);
  } finally { globalThis.fetch=original; }
});
