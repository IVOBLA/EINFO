import test from "node:test";
import assert from "node:assert/strict";
import {loginTarget,loginEntry,preferredWorkplace} from "../src/utils/workplaceLogin.mjs";
const workspaces=[{id:"S1"},{id:"S6"}];
test("login opens authorized primary workplace at desktop, also with secondary ADMIN role",()=>{
 assert.equal(loginTarget({role:"s6",roles:["S1","ADMIN"]},workspaces,true),"/#/arbeitsplatz/S6");
 assert.equal(loginTarget({role:{id:"S1"}},workspaces,true),"/#/arbeitsplatz/S1");
 assert.equal(preferredWorkplace({role:"S2"},workspaces),null);
 assert.equal(preferredWorkplace({role:"S2",roles:["S6","S1"]},workspaces).id,"S6");
});
test("no workplace, mobile and primary ADMIN retain previous destinations",()=>{
 assert.equal(loginTarget({role:"S6"},[],true),"/aufgaben");
 assert.equal(loginTarget({role:"S6"},workspaces,false),"/aufgaben");
 assert.equal(loginTarget({role:"ADMIN",roles:["S6"]},workspaces,true),"/user-admin");
});
test("desktop login defers navigation until the destination app loads authorized workplaces",()=>{
 assert.equal(loginEntry({role:"S6"},true),"/#/start");
 assert.equal(loginEntry({role:"S6"},false),"/aufgaben");
 assert.equal(loginEntry({role:"ADMIN"},true),"/user-admin");
});
