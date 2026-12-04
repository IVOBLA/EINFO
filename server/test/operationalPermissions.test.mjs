import test from "node:test";
import assert from "node:assert/strict";
import {stabRoleCheck,userRoleFromReq,userHasProtocolEditPermission} from "../routes/operationalPermissions.mjs";

test("Operative Rechte akzeptieren nur Rollen aus der authentifizierten Sitzung",async()=>{
  const forged={user:{username:"test"},headers:{"x-role-id":"LTSTB"},body:{role:"LTSTB"},query:{}};
  assert.equal((await stabRoleCheck(forged)).ok,false);
  assert.equal(await userHasProtocolEditPermission(forged),false);
  assert.equal(userRoleFromReq(forged),"");
  assert.equal((await stabRoleCheck({...forged,user:{role:"LTSTB"}})).ok,true);
  assert.equal((await stabRoleCheck({...forged,user:{role:{id:"LTSTBSTV"}}})).ok,true);
  assert.equal(userRoleFromReq({...forged,user:{role:"S2"}}),"S2");
});
