import test from "node:test";
import assert from "node:assert/strict";
import {availableWorkplaces,validateWorkplaces,createWorkplaceStore} from "../services/configWorkplaces.mjs";

const roles=[{id:"S1",apps:{einsatzboard:"view",aufgabenboard:"edit",protokoll:"none"}},{id:"S2",apps:{einsatzboard:"edit"}}];
const config={roles:{S1:{enabled:true,modules:["forces","tasks","sections","messages"]}}};
test("Anzeige bleibt auf vorhandene zugewiesene Rolle und deren App-Rechte beschränkt",()=>{
  assert.deepEqual(availableWorkplaces(config,roles,{roles:["S2","S1"]}),[{id:"S1",label:"S1 – Personal",modules:["forces","tasks","sections"]}]);
  assert.deepEqual(availableWorkplaces(config,roles,{role:"S2"}),[]);
  assert.deepEqual(availableWorkplaces(config,[],{role:"S1"}),[]);
  assert.deepEqual(availableWorkplaces({roles:{}},roles,{role:"S1"}),[]);
  assert.deepEqual(availableWorkplaces(config,[{...roles[0],passiveDisplay:true}],{role:"S1"}),[]);
});
test("Unbekannte Module/Rollen und doppelte Module werden abgelehnt",()=>{
  assert.deepEqual(validateWorkplaces(config,roles),config);
  for(const entry of [{enabled:true,modules:["forces","forces"]},{enabled:true,modules:["forces","unknown"]}]){
    assert.throws(()=>validateWorkplaces({roles:{S1:entry}},roles),{status:400});
  }
  assert.throws(()=>validateWorkplaces({roles:{UNKNOWN:config.roles.S1}},roles),{status:400});
  assert.throws(()=>validateWorkplaces(config,[]),{status:400});
});
test("Deaktivierung liefert keine Ansicht; gespeicherte Einstellungen ohne bestehende Rolle werden nicht angeboten",async()=>{
  let state=config;
  const store=createWorkplaceStore({store:{get:async()=>state,update:async(fn)=>{state=fn(state);}},getRoles:async()=>roles});
  await store.save({roles:{S1:{...config.roles.S1,enabled:false}}},"admin");
  assert.deepEqual(await store.get({role:"S1"}),[]);
  assert.deepEqual((await store.admin()).definitions.map(d=>d.id),["S1","S2"]);
});

test("S3 und weitere Stabsrollen nutzen den Katalog ohne zusätzliche Rechte",()=>{
 const all=[...roles,{id:"S3",apps:{einsatzboard:"edit",protokolle:"view"}}];
 const value={roles:{S3:{enabled:true,modules:["board","tasks","etb"]},S2:{enabled:true,modules:["board"]}}};
 assert.deepEqual(validateWorkplaces(value,all),value);
 assert.deepEqual(availableWorkplaces(value,all,{role:"S3"})[0].modules,["board","etb"]);
 assert.deepEqual(availableWorkplaces(value,all,{role:"S2"})[0].modules,["board"]);
});

test("Einsatzzeit-Grenzwerte: Standard, persistente Änderung, Altclient und ungültige Werte",async()=>{
 let state=config;
 const store=createWorkplaceStore({store:{get:async()=>state,update:async(fn)=>{state=fn(state);}},getRoles:async()=>roles});
 assert.deepEqual((await store.snapshot({role:"S1"})).durationThresholds,{warningMinutes:240,criticalMinutes:480});
 const durationThresholds={warningMinutes:90,criticalMinutes:180};
 await store.save({...config,durationThresholds},"admin");
 assert.deepEqual((await store.admin()).config.durationThresholds,durationThresholds);
 assert.deepEqual((await store.snapshot({role:"S1"})).durationThresholds,durationThresholds);
 await store.save(config,"admin"); // old clients must not reset newer settings
 assert.deepEqual(state.durationThresholds,durationThresholds);
 for(const invalid of [{warningMinutes:0,criticalMinutes:180},{warningMinutes:180,criticalMinutes:180},{warningMinutes:90,criticalMinutes:10081},{warningMinutes:1.5,criticalMinutes:180},{warningMinutes:null,criticalMinutes:180}])
   await assert.rejects(store.save({...config,durationThresholds:invalid},"admin"),{status:400});
});

test("Alle Module einschließlich Standard-Hauptmodul sind optional; leere Auswahl fällt auf Gesamtansicht zurück",()=>{
 const all=[...roles,{id:"S3",apps:{einsatzboard:"edit",aufgabenboard:"edit"}}];
 for(const id of ["S1","S3"]){
  const value={roles:{[id]:{enabled:true,modules:["tasks"]}}};
  assert.deepEqual(validateWorkplaces(value,all),value);
  assert.deepEqual(availableWorkplaces(value,all,{role:id})[0].modules,["tasks"]);
  const empty={roles:{[id]:{enabled:true,modules:[]}}};
  assert.deepEqual(validateWorkplaces(empty,all),empty);
  assert.deepEqual(availableWorkplaces(empty,all,{role:id}),[]);
 }
 const value={roles:{S1:{enabled:true,modules:["forces","tasks"]}}};
 assert.deepEqual(availableWorkplaces(value,[{id:"S1",apps:{aufgabenboard:"edit"}}],{role:"S1"})[0].modules,["tasks"]);
});

test("Persönliche Layouts: getrennt je Benutzer und Rolle, Admin-Speicherung erhält sie",async()=>{
 let state=config;
 const store=createWorkplaceStore({store:{get:async()=>state,update:async(fn)=>{state=fn(state);}},getRoles:async()=>roles});
 const a={id:"a",role:"S1"},b={id:"b",role:"S1"};
 const layout={split:45,items:[{id:"tasks",position:"full",height:420},{id:"sections",position:"left",height:650},{id:"forces",position:"right"}]};
 await store.saveLayout(a,"S1",layout);
 assert.deepEqual((await store.snapshot(a)).workplaces[0].layout,layout);
 assert.equal((await store.snapshot(b)).workplaces[0].layout,undefined);
 await store.save(config,"admin");
 assert.deepEqual((await store.snapshot(a)).workplaces[0].layout,layout);
 await assert.rejects(store.saveLayout(a,"S2",layout),{status:404});
 for(const bad of [{...layout,split:99},...([0,299,10001,350.5,"500",null].map(height=>({...layout,items:layout.items.map((item,index)=>index===0?{...item,height}:item)}))),{...layout,items:[...layout.items,{id:"messages",position:"left"}]},{...layout,items:layout.items.map(x=>({...x,position:"invalid"}))}])
   await assert.rejects(store.saveLayout(a,"S1",bad),{status:400});
 await store.saveLayout(a,"S1",null);
 assert.equal((await store.snapshot(a)).workplaces[0].layout,undefined);
});

test("S6 is opt-in and modules are separately permission-filtered",async()=>{
 const roles=[{id:"S6",apps:{einsatzboard:"view",aufgabenboard:"edit",protokoll:"edit",protokolle:"none",kachelkontakt:"edit"}}];
 const config={roles:{S6:{enabled:true,modules:["messages","tasks","board","etb"]}}};
 assert.deepEqual(availableWorkplaces(config,roles,{role:"S6"}),[{id:"S6",label:"S6 – Kommunikation",modules:["messages","tasks","board"]}]);
 assert.deepEqual(availableWorkplaces({roles:{}},roles,{role:"S6"}),[]);
 const store=createWorkplaceStore({store:{get:async()=>({roles:{}})},getRoles:async()=>roles});
 assert.deepEqual((await store.admin()).definitions[0].modules,["contacts","messages","tasks","board"]);
});
test("Kontaktübersicht ist nur mit S6 und Board-Leserecht verfügbar",()=>{
 const roles=[{id:"S6",apps:{einsatzboard:"view"}},{id:"S1",apps:{einsatzboard:"edit"}}];
 const value={roles:{S6:{enabled:true,modules:["contacts"]},S1:{enabled:true,modules:["contacts"]}}};
 assert.deepEqual(availableWorkplaces(value,roles,{role:"S6"})[0].modules,["contacts"]);
 assert.deepEqual(availableWorkplaces(value,roles,{role:"S1"}),[]);
 assert.deepEqual(availableWorkplaces(value,[{id:"S6",apps:{kachelkontakt:"edit"}}],{role:"S6"}),[]);
});

test("S5: eigenes bestehendes Postfach ohne neue App-Rechte; andere Rollen bekommen kein Postfach-Panel",async()=>{
 const roles=[{id:"S5",apps:{}},{id:"S6",apps:{postfach:"edit"}},{id:"S1",apps:{postfach:"view"}}];
 const value={roles:{S5:{enabled:true,modules:["mailbox","board"]},S6:{enabled:true,modules:["mailbox"]},S1:{enabled:true,modules:["mailbox"]}}};
 assert.deepEqual(validateWorkplaces(value,roles),value);
 assert.deepEqual(availableWorkplaces(value,roles,{role:"S5"}),[{id:"S5",label:"S5 – Öffentlichkeitsarbeit",modules:["mailbox"]}]);
 assert.deepEqual(availableWorkplaces(value,roles,{role:"S6"}),[]);
 assert.deepEqual(availableWorkplaces(value,roles,{role:"S1"}),[]);
 assert.deepEqual(availableWorkplaces(value,roles,{role:"S6",roles:["S5"]})[0].modules,["mailbox"]);
 assert.deepEqual(availableWorkplaces(value,[{...roles[0],passiveDisplay:true}],{role:"S5"}),[]);
 const store=createWorkplaceStore({store:{get:async()=>value},getRoles:async()=>roles});
 const definitions=(await store.admin()).definitions;
 assert.deepEqual(definitions.find(d=>d.id==="S5").modules,["mailbox"]);
 assert.equal(definitions.find(d=>d.id==="S5").catalog.find(m=>m.id==="mailbox").allowed,true);
 assert.equal(definitions.find(d=>d.id==="S6").catalog.find(m=>m.id==="mailbox").allowed,false);
});
