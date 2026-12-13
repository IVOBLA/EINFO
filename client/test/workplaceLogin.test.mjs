import test from "node:test";
import assert from "node:assert/strict";
import {loginTarget,resolveLoginTarget,preferredWorkplace} from "../src/utils/workplaceLogin.mjs";
const workspaces=[{id:"S1"},{id:"S6"}];
test("login opens authorized primary workplace at desktop, also with secondary ADMIN role",()=>{
 assert.equal(loginTarget({role:"s6",roles:["S1","ADMIN"]},workspaces,true),"/#/arbeitsplatz/S6");
 assert.equal(loginTarget({role:{id:"S1"}},workspaces,true),"/#/arbeitsplatz/S1");
 assert.equal(preferredWorkplace({role:"S2"},workspaces).id,"S1");
});
test("no workplace, mobile and primary ADMIN retain previous destinations",()=>{
 assert.equal(loginTarget({role:"S6"},[],true),"/aufgaben");
 assert.equal(loginTarget({role:"S6"},workspaces,false),"/aufgaben");
 assert.equal(loginTarget({role:"ADMIN",roles:["S6"]},workspaces,true),"/user-admin");
});
test("fetches authorized workplaces after login and falls back on failure",async()=>{
 assert.equal(await resolveLoginTarget({role:"S6"},{desktop:true,loadWorkplaces:async()=>({workplaces:workspaces})}),"/#/arbeitsplatz/S6");
 assert.equal(await resolveLoginTarget({role:"S6"},{desktop:true,loadWorkplaces:async()=>{throw Error("offline")}}),"/aufgaben");
 assert.equal(await resolveLoginTarget({role:"ADMIN"},{desktop:true,loadWorkplaces:async()=>{throw Error("not called")}}),"/user-admin");
});
