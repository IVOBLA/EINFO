import {personnelDropAllowed} from "../../client/src/utils/personnelDropPolicy.js";
import test from "node:test";
import assert from "node:assert/strict";
import {personnelArea,personnelAssignmentTarget} from "../utils/personnelAreas.mjs";
import {hasPersonnelEditPermission,hasBoardEditPermission} from "../utils/boardPermissions.mjs";
import {createOperationalBoardCommands} from "../services/operationalBoardCommands.mjs";
import {personnelOverview} from "../../client/src/utils/personnelOverview.js";
import {totalsForColumn} from "../../client/src/utils/sectionResourceTotals.js";

const role={id:"S1",apps:{einsatzboard:"view"}};
test("S1-Personalrecht ist kein taktisches Recht und explizit beschränkbar",async()=>{
 const check=r=>hasPersonnelEditPermission({role:"S1"},async()=>[r]);
 assert.equal(await check(role),true);
 assert.equal(await check({...role,apps:{einsatzboard:"view",personal:"view"}}),false);
 assert.equal(await check({...role,apps:{einsatzboard:"none"}}),false);
 assert.equal(await check({...role,apps:{einsatzboard:"none",personal:"edit"}}),true);
 assert.equal(await check({...role,passiveDisplay:true}),false);
 assert.equal(await hasPersonnelEditPermission({role:"S2"},async()=>[role]),false);
 assert.equal(await hasBoardEditPermission({role:"S1"},async()=>[role]),false);
});
test("Nur ausdrücklich benannte aktive freie Bereiche",()=>{
 assert.equal(personnelArea({cardKind:"area",content:"Reserve West"}),"reserve");
 assert.equal(personnelArea({card_kind:"area",title:"Bereitstellungsraum A"}),"staging");
 for(const c of [{cardKind:"incident",content:"Reserve"},{cardKind:"area",content:"Reservefahrzeug"},{cardKind:"area",content:"Reserve",archived:true},{card_kind:"area",title:"Reserve",column_id:"erledigt"}])assert.equal(personnelArea(c),null);
});
test("Aktive Board-Summe, Unterkarte, Klon, manuelle Stärke, fehlende Stärke und Reserveabgang",()=>{
 const units=[{id:"A",mannschaft:3},{id:"B",mannschaft:4},{id:"C",mannschaft:2},{id:"D",mannschaft:null},{id:"E",mannschaft:0},{id:"F",mannschaft:5},{id:"X",mannschaft:0}];
 const clones=new Set(["X"]);
 const section={id:"S",cardKind:"section",isArea:true,assignedVehicles:["A"],manualPersonnel:6};
 const child={id:"I",cardKind:"incident",areaCardId:"S",assignedVehicles:["B","X"]};
 const reserve={id:"R",cardKind:"area",content:"Reserve",assignedVehicles:["C","D"]};
 const board={columns:{neu:{items:[section,reserve]},"in-bearbeitung":{items:[child]},erledigt:{items:[{id:"H",everPersonnel:42,everVehicles:["F"]}]}}};
 const before=personnelOverview(board,units,clones);
 const lookup=new Map(units.map(u=>[u.id,u]));
 assert.equal(before.boardPersons,totalsForColumn(board,"neu",lookup,clones).persons+totalsForColumn(board,"in-bearbeitung",lookup,clones).persons);
 assert.equal(before.boardPersons,12);assert.equal(before.recorded,17);
 assert.deepEqual(before.areaTotals.get("S"),{vehicles:2,persons:10});
 assert.deepEqual(before.areaTotals.get("R"),{vehicles:2,persons:2});
 assert.equal(before.areaTotals.has("I"),false);
 assert.equal(before.areaTotals.has("H"),false);
 assert.equal(before.sums.reserve.persons,2);assert.equal(before.sums.reserve.missing,1);
 assert.equal(before.rows.length,6);assert.equal(before.sums.deployed.persons,10);
 reserve.assignedVehicles=["D"];child.assignedVehicles.push("C");
 const after=personnelOverview(board,units,clones);
 assert.equal(after.sums.reserve.persons,0);assert.equal(after.sums.reserve.units,1);
 assert.equal(after.sums.deployed.persons,12);assert.equal(after.recorded,before.recorded);
 assert.deepEqual(after.areaTotals.get("S"),{vehicles:3,persons:12});
 assert.deepEqual(after.areaTotals.get("R"),{vehicles:1,persons:0});
});
test("Alle freien Bereiche zeigen direkte Fzg. und Mannschaft, auch leere Bereiche und manuelle Stärke",()=>{
 const units=[{id:"A",mannschaft:3},{id:"B",mannschaft:4},{id:"X",mannschaft:0}];
 const board={columns:{neu:{items:[
  {id:"V",cardKind:"area",content:"Versorgungsstelle",assignedVehicles:["A","X"],manualPersonnel:9},
  {id:"F",cardKind:"area",content:"Verpflegungsstelle",assignedVehicles:["B"]},
  {id:"R",cardKind:"area",content:"Reserve West"},
  {id:"B",cardKind:"area",content:"Bereitstellungsraum",archived:true}
 ]},"in-bearbeitung":{items:[]},erledigt:{items:[{id:"H",cardKind:"area",everPersonnel:42}]} }};
 const overview=personnelOverview(board,units,new Set(["X"]));
 assert.deepEqual(Object.fromEntries(overview.areaTotals),{
  V:{vehicles:1,persons:9},F:{vehicles:1,persons:4},R:{vehicles:0,persons:0}
 });
});
test("Aktuell Beteiligt umfasst Einsatz, Bereitstellungsraum, Reserve und Sonstige, nicht freie oder unverfügbare Kräfte",()=>{
 const units=[{id:"A",mannschaft:3},{id:"B",mannschaft:4},{id:"C",mannschaft:5},{id:"D",mannschaft:6},{id:"E",mannschaft:7},{id:"F",mannschaft:8,available:false},{id:"G",mannschaft:null}];
 const board={columns:{neu:{items:[
  {id:"I",cardKind:"incident",assignedVehicles:["A"],manualPersonnel:9},
  {id:"R",cardKind:"area",content:"Reserve West",assignedVehicles:["B"]},
  {id:"B",cardKind:"area",content:"Bereitstellungsraum",assignedVehicles:["C"]},
  {id:"S",cardKind:"area",content:"Sammelplatz",assignedVehicles:["D"]}
 ]},"in-bearbeitung":{items:[]},erledigt:{items:[{id:"H",everPersonnel:42}]} }};
 const overview=personnelOverview(board,units,new Set());
 assert.deepEqual(Object.fromEntries(Object.entries(overview.sums).map(([key,value])=>[key,value.persons])),
  {deployed:9,free:7,staging:5,reserve:4,unavailable:8,otherArea:6});
 assert.equal(overview.recorded,39);
 assert.equal(overview.boardPersons,24);
 const participating=["deployed","staging","reserve","otherArea"];
 assert.equal(overview.boardPersons,participating.reduce((sum,key)=>sum+overview.sums[key].persons,0));
 assert.equal(participating.reduce((sum,key)=>sum+overview.sums[key].units,0),4);
 assert.equal(overview.recorded,Object.values(overview.sums).reduce((sum,value)=>sum+value.persons,0));
 assert.equal(overview.missing,1);
 board.columns.neu.items[0].manualPersonnel=10;
 const changed=personnelOverview(board,units,new Set());
 assert.equal(changed.recorded,40);
 assert.equal(changed.boardPersons,25);
 units[4].available=false;
 const unavailable=personnelOverview(board,units,new Set());
 assert.equal(unavailable.boardPersons,25);
 assert.equal(unavailable.recorded,40);
});
test("S1 darf Abschnitte und freie Bereiche zuordnen, nicht Einsatzstellen",async()=>{
 const cards=[{id:"R",card_kind:"area",title:"Reserve",column_id:"neu"},{id:"B",card_kind:"area",title:"Bereitstellungsraum",column_id:"neu"},{id:"S",card_kind:"section",title:"Abschnitt",column_id:"neu"},{id:"F",card_kind:"area",title:"Sammelplatz",column_id:"neu"},{id:"I",card_kind:"incident",title:"Einsatz",column_id:"in-bearbeitung"}];
 const units=[{unit_id:"U",incident_id:null},{unit_id:"V",incident_id:"I"}];
 let calls=0;
 const tx={incidents:{get:async({id})=>cards.find(c=>c.id===id),list:async()=>cards,item:async({id})=>cards.find(c=>c.id===id)},
 units:{list:async()=>units,transfer:async({unitIds,targetId})=>{calls++;for(const u of units)if(unitIds.includes(u.unit_id))u.incident_id=targetId;return {incidentIds:[]};}}};
 const commands=createOperationalBoardCommands({domain:{atomic:async(_opts,fn)=>fn(tx)}});
 const args={personnelOnly:true,actor:"s1",scope:"test"};
 await assert.rejects(commands.assign({...args,id:"I",payload:{vehicleId:"U"}}),{status:403});
 await assert.rejects(commands.assign({...args,id:"R",payload:{vehicleId:"V",expectedSources:{V:"I"}}}),{status:403});
 await assert.rejects(commands.unassign({...args,id:"I",payload:{vehicleId:"V"}}),{status:403});
 assert.equal(calls,0);
 await commands.assign({...args,id:"R",payload:{vehicleId:"U"}});
 await commands.assign({...args,id:"B",payload:{vehicleId:"U",expectedSources:{U:"R"}}});
 await commands.assign({...args,id:"S",payload:{vehicleId:"U",expectedSources:{U:"B"}}});
 await commands.assign({...args,id:"F",payload:{vehicleId:"U",expectedSources:{U:"S"}}});
 await commands.unassign({...args,id:"F",payload:{vehicleId:"U"}});
 assert.equal(calls,5);
 await assert.rejects(commands.edit({...args,id:"I",payload:{title:"Nicht erlaubt"}}),{status:403});
});


test("Nicht verfügbare Einheiten in einer Reserve sind getrennt erkennbar",()=>{
 const board={columns:{neu:{items:[{id:"R",cardKind:"area",content:"Reserve",assignedVehicles:["A","B"]}]},"in-bearbeitung":{items:[]}}};
 const overview=personnelOverview(board,[{id:"A",mannschaft:3,available:true},{id:"B",mannschaft:4,available:false}],new Set());
 assert.equal(overview.sums.reserve.persons,7);
 assert.equal(overview.sums.reserve.availableUnits,1);
 assert.equal(overview.sums.reserve.availablePersons,3);
});

test("Personalrecht kann einer weiteren Rolle explizit gewährt und entzogen werden",async()=>{
 const user={role:"S3"};
 const policy={id:"S3",apps:{einsatzboard:"view",personal:"edit"}};
 assert.equal(await hasPersonnelEditPermission(user,async()=>[policy]),true);
 assert.equal(await hasPersonnelEditPermission(user,async()=>[{...policy,passiveDisplay:true}]),false);
 assert.equal(await hasPersonnelEditPermission(user,async()=>[{...policy,apps:{einsatzboard:"view",personal:"none"}}]),false);
 assert.equal(await hasPersonnelEditPermission({role:"S2",roles:["S3"]},async()=>[policy]),true);
 assert.equal(await hasBoardEditPermission(user,async()=>[policy]),false);
});

test("Personal-DnD prüft Ziele und Quellen unabhängig vom Rollenkürzel",()=>{
 const cards={R:{cardKind:"area",content:"Reserve West"},B:{cardKind:"area",content:"Bereitstellungsraum A"},S:{cardKind:"section",content:"Abschnitt"},F:{cardKind:"area",content:"Sammelplatz"},I:{cardKind:"incident",content:"Einsatz"}};
 const getCard=id=>cards[id];
 const check=(activeId,overId)=>personnelDropAllowed({activeId,overId,getCard});
 assert.equal(check("veh:U","card:R"),true);
 assert.equal(check("brigade:FF","card:B"),true);
 assert.equal(check("ass:R:U","card:B"),true);
 assert.equal(check("ass:I:U","card:B"),false);
 assert.equal(check("veh:U","card:I"),false);
 assert.equal(check("veh:U","card:S"),true);
 assert.equal(check("ass:S:U:panel","card:F"),true);
 assert.equal(check("brigade:FF","card:F"),true);
 assert.equal(check("card:I","card:R"),false);
 assert.equal(check("veh:U","col:neu"),false);
});

import {deploymentDuration} from "../utils/deploymentDuration.mjs";
import {longestDeployment,formatDeployment} from "../../client/src/utils/personnelOverview.js";
test("Einsatzdauer: durchgehende Zuweisung, Unterbrechung, Reserve, Abschluss und Zeitfenster",()=>{
 const now="2026-12-13T12:00:00Z";
 const row=(id,from,to,extra={})=>({unit_id:"U",incident_id:id,assigned_at:from,released_at:to,card_kind:"incident",column_id:"in-bearbeitung",...extra});
 const a=row("A","2026-12-13T10:00:00Z","2026-12-13T11:00:00Z");
 const b=row("B","2026-12-13T11:00:01Z",null,{direct_from:"A"});
 const duration=rows=>deploymentDuration(rows,now).get("U");
 assert.equal(duration([a,b]).deployedSince,a.assigned_at.replace("Z",".000Z"));
 assert.equal(duration([{...a,column_id:"erledigt",archived_at:"2026-12-13T11:10:00Z"},b]).deployedSince,"2026-12-13T10:00:00.000Z");
 const event=(time,available,until=null)=>({recorded_at:"2026-12-13T"+time+"Z",snapshot:{available,unavailable_until:until}});
 assert.equal(duration([a,{...b,availability_events:[event("10:30:00",false),event("10:45:00",true)]}]).deployedSince,"2026-12-13T10:45:00.000Z");
 assert.equal(duration([a,{...b,availability_events:[event("10:30:00",false,"2026-12-13T11:15:00Z")]}]).deployedSince,"2026-12-13T11:15:00.000Z");
 assert.equal(duration([a,{...b,availability_events:[event("10:30:00",false)]}]),undefined);
 assert.equal(duration([a,{...b,availability_events:[event("09:00:00",false),event("09:30:00",true)]}]).deployedSince,"2026-12-13T10:00:00.000Z");
 assert.equal(duration([a,{...b,direct_from:null}]).deployedSince,"2026-12-13T11:00:01.000Z");
 assert.equal(duration([a,{...b,assigned_at:"2026-12-13T11:30:00Z"}]).deployedSince,"2026-12-13T11:30:00.000Z");
 assert.equal(duration([{...a,card_kind:"area",title:"Bereitstellungsraum"},b]).deployedSince,"2026-12-13T11:00:01.000Z");
 assert.equal(duration([a,{...b,card_kind:"area",title:"Reserve"}]),undefined);
 assert.equal(duration([{...b,column_id:"erledigt"}]),undefined);
 assert.equal(duration([{...b,assigned_at:"2026-12-01T10:00:00Z"}]).deployedSinceTruncated,true);
 assert.equal(longestDeployment([{deployedSince:"2026-12-13T08:00:00Z"},{deployedSince:"2026-12-13T10:00:00Z"}]),"2026-12-13T08:00:00Z");
 assert.equal(formatDeployment("2026-12-12T08:45:00Z",Date.parse(now)),"1 T 03:15");
});

test("Einsatzdauer berücksichtigt eine vor dem Siebentagesfenster begonnene Sperre",()=>{
 const now="2026-12-13T12:00:00Z";
 const row={unit_id:"U",incident_id:"A",assigned_at:"2026-12-01T00:00:00Z",released_at:null,card_kind:"incident",column_id:"in-bearbeitung"};
 const blocked={recorded_at:"2026-12-05T10:00:00Z",snapshot:{available:false}};
 const resumed={recorded_at:"2026-12-13T11:00:00Z",snapshot:{available:true}};
 assert.deepEqual(deploymentDuration([{...row,availability_events:[blocked,resumed]}],now).get("U"),{deployedSince:"2026-12-13T11:00:00.000Z",deployedSinceTruncated:false});
 assert.deepEqual(deploymentDuration([{...row,availability_events:[{...blocked,snapshot:{available:false,unavailable_until:"2026-12-13T10:00:00Z"}}]}],now).get("U"),{deployedSince:"2026-12-13T10:00:00.000Z",deployedSinceTruncated:false});
});

test("Zuordnungstypen bleiben unabhängig von Reserve-Klassifizierung",()=>{
 assert.equal(personnelAssignmentTarget({cardKind:"section"}),true);
 assert.equal(personnelAssignmentTarget({card_kind:"area",title:"Sammelplatz"}),true);
 for(const c of [{cardKind:"incident"},{cardKind:"area",archived:true},{card_kind:"section",column_id:"erledigt"}])assert.equal(personnelAssignmentTarget(c),false);
});

import {comparePersonnelValues,personnelSortValue,personnelGroupSortValue,durationTone} from "../../client/src/utils/personnelOverview.js";
test("Sortierwerte für alle sieben Spalten, fehlende Werte zuletzt, längste Einsatzdauer",()=>{
 const a={vehicle:{ort:"FF A",label:"TLF 2",mannschaft:3,unavailableUntil:"2026-12-13T13:00:00Z"},card:{content:"A"},state:"deployed",available:false,deployedSince:"2026-12-13T08:00:00Z"};
 const b={vehicle:{ort:"FF B",label:"TLF 10",mannschaft:9},card:{content:"B"},state:"free",available:true,deployedSince:"2026-12-13T10:00:00Z"};
 for(const key of ["brigade","crew","assignment","units"])assert.ok(comparePersonnelValues(personnelSortValue(a,key),personnelSortValue(b,key),"asc")<0);
 assert.ok(comparePersonnelValues(personnelSortValue(a,"duration"),personnelSortValue(b,"duration"),"desc")<0);
 assert.ok(comparePersonnelValues(personnelSortValue(a,"available"),personnelSortValue(b,"available"),"desc")<0);
 assert.ok(comparePersonnelValues(personnelSortValue(a,"status"),personnelSortValue(b,"status"))>0);
 assert.equal(personnelGroupSortValue("FF",[a,b],"crew"),12);
 assert.equal(personnelGroupSortValue("FF",[a,b],"units",4),4);
 assert.equal(personnelGroupSortValue("FF",[a,b],"duration"),personnelSortValue(a,"duration"));
 assert.equal(comparePersonnelValues(null,9,"desc"),1);
 const now=Date.parse("2026-12-13T12:00:00Z"),limits={warningMinutes:120,criticalMinutes:240};
 assert.equal(durationTone(a.deployedSince,now,limits),"critical");
 assert.equal(durationTone(b.deployedSince,now,limits),"warning");
 assert.equal(durationTone("2026-12-13T11:00:00Z",now,limits),"normal");
 assert.equal(durationTone(null,now,limits),"none");
});
