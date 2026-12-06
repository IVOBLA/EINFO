import test from "node:test";
import assert from "node:assert/strict";
import {publicErrorStatus,publicErrorMessage,errorCode} from "../utils/publicError.mjs";

test("business 4xx messages stay visible",()=>{
  const err=Object.assign(Error("Einsatz nicht gefunden"),{status:404});
  assert.equal(publicErrorStatus(err),404);
  assert.equal(publicErrorMessage(err),"Einsatz nicht gefunden");
});
test("internal errors never expose paths, SQL or provider text",()=>{
  const fsErr=Object.assign(Error("EACCES: permission denied, open '/home/bfkdo/kanban/server/data/lage_export/x'"),{code:"EACCES"});
  assert.equal(publicErrorStatus(fsErr),500);
  assert.ok(!publicErrorMessage(fsErr).includes("/home"));
  assert.equal(errorCode(fsErr),"EACCES");
  const sqlErr=Object.assign(Error('relation "public.secret" does not exist'),{status:503});
  assert.equal(publicErrorStatus(sqlErr),503);
  assert.ok(!publicErrorMessage(sqlErr).includes("relation"));
  assert.equal(publicErrorStatus({status:"abc"}),500);
  assert.equal(publicErrorStatus(null),500);
  assert.ok(publicErrorMessage(undefined).length>0);
});
