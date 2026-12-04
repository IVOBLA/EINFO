import test from "node:test";
import assert from "node:assert/strict";
import {validateOperationalPolicy,resolveNearbyRadius,createOperationalPolicyStore} from "../services/configOperationalPolicy.mjs";

const defaults={nearbyDefaultKm:1,nearbyMinKm:0.1,nearbyMaxKm:50,taskDueMinutes:10,fetcherIdleMinutes:null};
test("Einsatzparameter prüfen Typ, Bereich und Reihenfolge ohne stille Ersetzung",()=>{
  assert.deepEqual(validateOperationalPolicy(defaults),defaults);
  for(const patch of [{nearbyMinKm:2},{nearbyMaxKm:0.5},{nearbyDefaultKm:"1"},{taskDueMinutes:-1},{taskDueMinutes:1.5},{fetcherIdleMinutes:0},{fetcherIdleMinutes:"10"},{foo:1}]){
    assert.throws(()=>validateOperationalPolicy({...defaults,...patch}),{status:400});
  }
  assert.equal(resolveNearbyRadius(undefined,defaults),1);
  assert.equal(resolveNearbyRadius(0.01,defaults),0.1);
  assert.equal(resolveNearbyRadius(500,defaults),50);
  assert.equal(resolveNearbyRadius("4.5",defaults),4.5);
});
test("Config-Ausfall oder defekter Datensatz liefert Fehler statt alter Einsatzparameter",async()=>{
  const read=fn=>fn({query:()=>({rows:[{settings:{...defaults,taskDueMinutes:"bad"}}]})});
  const store=createOperationalPolicyStore({read,transaction:()=>{throw Error("unexpected");}});
  await assert.rejects(store.get(),{status:503});
  assert.throws(()=>store.update({...defaults,taskDueMinutes:-1},"admin"),{status:400});
});
