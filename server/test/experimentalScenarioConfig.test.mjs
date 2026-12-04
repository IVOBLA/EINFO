import {test} from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {validateExperimentalConfig,validateScenarioPacks} from "../services/experimentalScenarioConfig.mjs";
const load=name=>readFile(new URL("../db/seeds/"+name,import.meta.url),"utf8").then(JSON.parse);
test("Experimental settings roundtrip and reject invalid regex, budgets and flags",async()=>{
  const seed=await load("experimental-config.json");
  assert.deepEqual(validateExperimentalConfig(seed),seed);
  const enabled={...seed,enabled:true};
  assert.deepEqual(validateExperimentalConfig(enabled),enabled);
  assert.throws(()=>validateExperimentalConfig({...seed,enabled:"1"}),{status:400});
  const invalid=structuredClone(seed);invalid.nlu.heuristic.regex.number.pattern="[";
  assert.throws(()=>validateExperimentalConfig(invalid),{status:400});
});
test("ScenarioPacks allow additional logical IDs but preserve referenced IDs",async()=>{
  const packs=await load("scenario-packs.json");
  assert.deepEqual(validateScenarioPacks(packs),packs);
  const extra={...packs,"szenariopakete/extra.json":Object.values(packs)[0]};
  assert.deepEqual(validateScenarioPacks(extra,packs),extra);
  assert.throws(()=>validateScenarioPacks({"../escape.json":Object.values(packs)[0]}),{status:400});
  assert.throws(()=>validateScenarioPacks({[Object.keys(packs)[0]]:Object.values(packs)[0]},packs),{status:400});
});
