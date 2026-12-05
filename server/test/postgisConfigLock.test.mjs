import test from "node:test";
import assert from "node:assert/strict";
import {createPostgisOptionsStore,sanitizeForFrontend,DEFAULT_CONFIG} from "../services/postgisConfigStore.js";
test("Geo options cannot alter fixed bootstrap targets or persist credentials",async()=>{
  let row={...structuredClone(DEFAULT_CONFIG),region:"AT-6"};
  const options=createPostgisOptionsStore({
    get:async()=>structuredClone(row),
    update:async(fn,actor)=>{assert.equal(actor,42);row=fn(row);return row;},
  });
  assert.equal((await options.get()).database,undefined);
  await options.save({database:"wrong",password:"secret",host:"outside",schema:"wrong",region:"AT-1",maxRows:123},42);
  assert.equal((await options.get()).maxRows,123);
  assert.equal((await options.get()).schema,"public");
  assert.equal((await options.get()).region,"AT-6");
  assert.equal(sanitizeForFrontend(await options.get()).region,"AT-6");
  assert.doesNotMatch(JSON.stringify(row),/secret|outside|wrong/);
  assert.equal(sanitizeForFrontend(await options.get()).database,"einfo_geo");
});
