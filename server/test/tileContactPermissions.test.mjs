import test from "node:test";
import assert from "node:assert/strict";
import {hasTileContactEditPermission,hasBoardEditPermission} from "../utils/boardPermissions.mjs";
import {roleApps,skkmRights} from "../utils/roleApps.mjs";
test("contact right is explicit and independent of tactical editing",async()=>{
 const roles=[{id:"S6",apps:{kachelkontakt:"edit",einsatzboard:"view"}},{id:"S2",apps:{einsatzboard:"edit"}},{id:"DISPLAY",passiveDisplay:true,apps:{kachelkontakt:"edit"}},{id:"VIEW",apps:{kachelkontakt:"view"}}];
 const get=async()=>roles;
 assert.equal(await hasTileContactEditPermission({role:"S6"},get),true);
 assert.equal(await hasBoardEditPermission({role:"S6"},get),false);
 for(const role of ["S2","DISPLAY","VIEW","UNKNOWN"])assert.equal(await hasTileContactEditPermission({role},get),false);
 assert.equal(await hasTileContactEditPermission({roles:["S2","S6"]},get),true);
 assert.equal(roleApps(roles[3]).kachelkontakt,"none");
 assert.equal(skkmRights("S6").kachelkontakt[0],"edit");
 assert.equal(skkmRights("S6").einsatzboard[0],"view");
});
