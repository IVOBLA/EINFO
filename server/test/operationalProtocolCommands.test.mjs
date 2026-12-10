import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {createOperationalProtocolCommands} from "../services/operationalProtocolCommands.mjs";
const scope={id:"workspace",generation:null},state={scenario_id:scope.id,generation:null,title:"CI",stab:"CI"};
const actor={id:1,label:"Meldestelle",roles:["MS"]},id=randomUUID();
const row={id,scenario_id:scope.id,gz:3,event_at:"2026-12-04T10:00:00Z",direction:"aus",channel:"Funk",sender:"S3",message_type:"Information",
  content:"Meldung",status:"open",revision:0,created_by_label:"CI",completed_at:null,acknowledged_at:null,incident_id:null,responsibility:null,
  details:{ergehtAnText:"Extern"},actions:[],recipients:[],print_count:0,has_print:false};
function fixture({record=row,getEditScan}={}){
  const calls=[];
  let current=structuredClone(record);
  const tx={protocolLocks:{acquire:async()=>calls.push("acquire"),release:async()=>calls.push("release")},
    protocol:{getLocked:async()=>current,revise:async command=>{calls.push(command);current={...current,revision:current.revision+1,details:command.input.details,completed_at:command.input.completedAt};return current;},
      item:async()=>current},
    tasks:{ensureFromProtocolBatch:async command=>calls.push(command)}};
  const domain={snapshot:async fn=>fn(state,{protocol:{listByGz:async()=>[structuredClone(current)]}}),
    atomic:async(options,fn)=>{calls.push(options);return fn(tx,state);}};
  return {calls,service:createOperationalProtocolCommands({domain,getDefaultDueMinutes:async()=>30,isPrimaryOnline:async()=>false,getEditScan,clock:()=>Date.parse("2026-12-04T11:00:00Z")})};
}
test("editing enforces printing guard even for a single copy without bundle count",async()=>{
  const {service,calls}=fixture({record:{...row,has_print:true}});
  await assert.rejects(service.edit({scope,nr:3,actor,payload:{information:"Nach Druck"}}),{status:409,message:"CORE_LOCKED"});
  assert.equal(calls.length,2);
  await service.edit({scope,nr:3,actor,payload:{anmerkungen:"Hinweis",directCommunication:{role:"fake"},createdBy:"fake"}});
  const command=calls.at(-1);
  assert.equal(command.input.details.anmerkungen,"Hinweis");
  assert.equal(command.input.details.directCommunication,undefined);
  assert.equal(command.input.eventAt,row.event_at.replace("Z",".000Z"));
});
test("assigned printed scan can append information, without modifying original or feedback",async()=>{
  const scan={status:"ready",kind:"entry",nr:3,scope,entryId:id,handwritten:["informationAddition"],
    fields:{informationAddition:{empty:true,ink:true,crop:"crops/informationaddition.png"}}};
  const {service,calls}=fixture({record:{...row,has_print:true,details:{...row.details,rueckmeldung1:"Alt"}},getEditScan:async()=>scan});
  await assert.rejects(service.edit({scope,nr:3,actor,payload:{scanId:"scan",information:"Ersetzt"}}),{message:"CORE_LOCKED"});
  await assert.rejects(service.edit({scope,nr:3,actor,payload:{scanId:"scan",information:"Meldung\nNeu",datum:"2026-12-05"}}),{message:"CORE_LOCKED"});
  await service.edit({scope,nr:3,actor,payload:{scanId:"scan",information:"Meldung\nNeu\nZweite Zeile"}});
  const command=calls.at(-1);
  assert.equal(command.input.content,"Meldung\nNeu\nZweite Zeile");
  assert.equal(command.input.details.rueckmeldung1,"Alt");
});
test("scan must match entry identity, scope, field and role; empty channel only",async()=>{
  // Einen leeren Kanal ergänzt die Meldestelle auch ohne Scan; geprüft wird hier die Scan-Zuordnung für den Kanal.
  const scan={status:"ready",kind:"entry",nr:3,scope,entryId:id,handwritten:["kanal"],
    fields:{kanal:{empty:true,ink:true,crop:"crops/kanal.png"}}};
  const record={...row,has_print:true,channel:""};
  const change={scanId:"scan",uebermittlungsart:{kanalNr:"Telefon",ein:false,aus:true}};
  for(const bad of [{...scan,entryId:randomUUID()},{...scan,scope:{...scope,id:"other"}},{...scan,savedNr:3},{...scan,handwritten:[]}]){
    const {service}=fixture({record:{...record,channel:"Funk"},getEditScan:async()=>bad});
    await assert.rejects(service.edit({scope,nr:3,actor,payload:change}),{message:"CORE_LOCKED"});
  }
  const {service,calls}=fixture({record,getEditScan:async()=>scan});
  await assert.rejects(service.edit({scope,nr:3,actor:{...actor,roles:["S2"]},payload:change}),{message:"NOT_MS"});
  await assert.rejects(service.edit({scope,nr:3,actor,payload:{...change,uebermittlungsart:{...change.uebermittlungsart,ein:true}}}),{message:"CORE_LOCKED"});
  await service.edit({scope,nr:3,actor,payload:change});
  assert.equal(calls.at(-1).input.channel,"Telefon");
  const occupied=fixture({record:{...record,channel:"Funk"},getEditScan:async()=>scan});
  await assert.rejects(occupied.service.edit({scope,nr:3,actor,payload:change}),{message:"CORE_LOCKED"});
});
test("editing creates role tasks inside the declared role-board transaction",async()=>{
  const {service,calls}=fixture();
  await service.edit({scope,nr:3,actor,payload:{massnahmen:[{massnahme:"Prüfen",verantwortlich:"S3"}]}});
  assert.deepEqual(calls[0],{scope,roleIds:["S3"]});
  assert.equal(calls.at(-1).tasks[0].input.originProtocolId,id);
  assert.equal(calls.at(-1).tasks[0].roleId,"S3");
});
test("outgoing external message requires confirmation and manual override is separately audited",async()=>{
  const {service,calls}=fixture();
  await assert.rejects(service.finalize({scope,nr:3,actor}),{status:409,message:"CONFIRM_REQUIRED"});
  assert.equal(calls.length,2);
  await service.finalize({scope,nr:3,actor,manualLtStbConfirm:true});
  const writes=calls.filter(x=>x?.action);
  assert.deepEqual(writes.map(x=>x.action),["ms_manual_ltstb_confirm","ms_done"]);
  assert.equal(writes[0].input.details.msManualLtStbConfirmation.by,actor.label);
  assert.equal(writes[1].input.completedAt,"2026-12-04T11:00:00.000Z");
  assert.equal(calls.at(-1),"release");
});

test("Meldestelle vervollständigt den Kanal auch nach LtStb-Bestätigung und Druck, sonst nichts",async()=>{
  const confirmed={confirmed:true,by:"Leiter",byRole:"LTSTB",at:Date.parse("2026-12-04T10:30:00Z")};
  const record={...row,channel:"",has_print:true,details:{...row.details,otherRecipientConfirmation:confirmed}};
  const {service,calls}=fixture({record});
  await assert.rejects(service.edit({scope,nr:3,actor,payload:{information:"Geändert"}}),{status:403,message:"CONFIRM_LOCKED"});
  await service.edit({scope,nr:3,actor,payload:{uebermittlungsart:{kanalNr:"Telefon",ein:false,aus:true}}});
  assert.equal(calls.at(-1).input.channel,"Telefon");
  await assert.rejects(service.edit({scope,nr:3,actor,payload:{uebermittlungsart:{kanalNr:"Funk",ein:true,aus:false}}}),{status:403,message:"CONFIRM_LOCKED"});
});
