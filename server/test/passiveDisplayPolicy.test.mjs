import test from "node:test";
import assert from "node:assert/strict";
import {passiveDisplayBlockReason} from "../utils/roleApps.mjs";
import {createConfigRoles} from "../services/configRoles.mjs";

test("Anzeige-Rollen: dieselbe bestehende Rollenrichtlinie für UI und Server",async()=>{
  for(const id of ["Admin","S1","S2","S3","S4","S5","S6","LtStb","LtStbStv","EL","MS","S2 Lage"]){
    assert.match(passiveDisplayBlockReason({id,apps:{einsatzboard:"view"}}),/Stabsrollen/);
  }
  assert.match(passiveDisplayBlockReason({id:"LAGE-TV",apps:{personal:"edit"}}),/Schreibrechte/);
  assert.match(passiveDisplayBlockReason({id:"LAGE-TV",capabilities:["einsatzboard:edit"]}),/Schreibrechte/);
  assert.equal(passiveDisplayBlockReason({id:"LAGE-TV",apps:{einsatzboard:"view",aufgabenboard:"none"}}),"");
  let writes=0;
  const store=createConfigRoles({transaction:async()=>{writes++;throw new Error("unexpected write");}});
  for(const role of [{id:"S2",apps:{einsatzboard:"view"}},{id:"LAGE-TV",apps:{einsatzboard:"edit"}}]){
    await assert.rejects(store.save([{...role,passiveDisplay:true}],"test-admin"),e=>e.status===400&&e.message.includes("Anzeige-Rolle"));
  }
  assert.equal(writes,0);
});
