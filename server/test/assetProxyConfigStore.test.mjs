import test from "node:test";
import assert from "node:assert/strict";
import {createAssetProxyConfigStore,getModeForHost} from "../services/assetProxyConfigStore.js";
test("Asset proxy refuses a missing Config connection instead of inventing an offline setting",async()=>{
  const unavailable=Object.assign(new Error("down"),{status:503});
  const service=createAssetProxyConfigStore({get:async()=>{throw unavailable;}});
  await assert.rejects(service.get(),{status:503});
});
test("Asset proxy mode ignores inherited hostname properties",()=>{
  assert.equal(getModeForHost({mode:"offline-only",urlOverrides:{}},"constructor"),"offline-only");
});
