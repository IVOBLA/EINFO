// Meldung verwerfen (Vorgabe 27.12.2026): nur LtStb (bzw. Vertretung) oder Meldestelle mit Papierentscheidung,
// nichts wird gelöscht, danach ist die Meldung vollständig gesperrt und überall gekennzeichnet.
import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {authorizeDiscard,discardText} from "../utils/protocolDiscard.mjs";
import {createOperationalProtocolCommands} from "../services/operationalProtocolCommands.mjs";
import {createOperationalProtocolDocuments} from "../services/operationalProtocolDocuments.mjs";
import {createOperationalChatbot} from "../services/operationalChatbot.mjs";
import {projectCoreEtbEvents} from "../services/operationalEtbSources.mjs";
import {createOperationalData,answerOperationalQuestion,buildOperationalOverview} from "../utils/operationalContext.mjs";
import {businessCsv} from "../utils/geschaeftsbuch.mjs";
import {protocolHistoryCsv} from "../utils/protocolCsv.mjs";
import {formatProtocolLines} from "../utils/linePrinter.mjs";
import {sheetHtml} from "../utils/protocolSheetHtml.mjs";
import {coreChangeEvents} from "../utils/operationalChangeEvents.mjs";

import {withProtocolClaim} from "../utils/protocolClaims.mjs";

const now=Date.parse("2026-12-27T08:15:00Z");
const scope={id:"workspace",generation:null},state={scenario_id:scope.id,generation:null,title:"CI",stab:"CI"};
const chief={id:7,label:"Huber",roles:["LTSTB"]},ms={id:1,label:"Moser",roles:["MS"]},s3={id:3,label:"Steiner",roles:["S3"]};
const id=randomUUID();
const row={id,scenario_id:scope.id,gz:3,event_at:"2026-12-27T08:00:00Z",direction:"aus",channel:"Funk",sender:"S3",message_type:"Auftrag",
  content:"Straße sperren",status:"open",revision:2,created_by_label:"CI",completed_at:null,acknowledged_at:null,incident_id:null,responsibility:null,
  details:{ergehtAnText:"Extern",anmerkungen:"Hinweis"},actions:[],recipients:[{id:"S2",label:"S2"}]};
function fixture({record=row,primaryOnline=false}={}){
  const calls=[];let current=structuredClone(record);
  const tx={protocolLocks:{acquire:async()=>calls.push("acquire"),release:async()=>calls.push("release")},
    protocol:{getLocked:async()=>current,item:async()=>current,
      revise:async command=>{calls.push(command);current={...current,revision:current.revision+1,status:command.input.status,details:command.input.details,completed_at:command.input.completedAt};return current;}}};
  const domain={snapshot:async fn=>fn(state,{protocol:{listByGz:async()=>[structuredClone(current)]}}),atomic:async(_options,fn)=>fn(tx,state)};
  return {calls,service:createOperationalProtocolCommands({domain,getDefaultDueMinutes:async()=>30,isPrimaryOnline:async()=>primaryOnline,clock:()=>now})};
}
const discarded=await authorizeDiscard({roles:new Set(["LTSTB"]),actor:chief,reason:" doppelt ",isPrimaryOnline:async()=>true,now});

test("LtStb verwirft selbst: Inhalt bleibt, Vermerk mit Name, Zeit und Grund",async()=>{
  const {service,calls}=fixture();
  await service.discard({scope,nr:3,actor:chief,expectedRevision:2,reason:"doppelt"});
  const command=calls.find(c=>c.action);
  assert.equal(command.action,"discard");
  assert.equal(command.input.content,row.content);
  assert.equal(command.input.status,"discarded");
  assert.equal(command.input.completedAt,null,"verworfen ist nicht erledigt");
  assert.equal(command.input.details.anmerkungen,"Hinweis");
  assert.deepEqual(command.input.details.discarded,{by:"Huber",byRole:"LTSTB",at:now,paper:false,reason:"doppelt",
    text:"Verworfen durch Huber (Leiter Stab) 27.12.2026, 09:15 – Grund: doppelt"});
  assert.deepEqual([calls[0],calls.at(-1)],["acquire","release"]);
});
test("Meldestelle nur mit ausdrücklicher Papierentscheidung und nicht gegen eine Bestätigung in ESAS",async()=>{
  const {service,calls}=fixture();
  await assert.rejects(service.discard({scope,nr:3,actor:ms}),{status:409,message:"PAPER_DECISION_REQUIRED"});
  assert.equal(calls.length,0);
  await service.discard({scope,nr:3,actor:ms,paperDecision:true});
  assert.equal(calls.find(c=>c.action).input.details.discarded.text,"Verworfen durch Leiter Stab am Ausdruck, eingetragen von Moser (Meldestelle) 27.12.2026, 09:15");
  const confirmed=fixture({record:{...row,details:{...row.details,otherRecipientConfirmation:{confirmed:true,by:"Huber",byRole:"LTSTB",at:now}}}});
  await assert.rejects(confirmed.service.discard({scope,nr:3,actor:ms,paperDecision:true}),{status:403,message:"CONFIRM_LOCKED"});
  await confirmed.service.discard({scope,nr:3,actor:chief});
});
test("andere Stabsstellen dürfen nicht verwerfen, S3 nur in Vertretung",async()=>{
  await assert.rejects(fixture().service.discard({scope,nr:3,actor:{...s3,roles:["S2"]},paperDecision:true}),{status:403,message:"DISCARD_NOT_ALLOWED"});
  await assert.rejects(fixture({primaryOnline:true}).service.discard({scope,nr:3,actor:s3}),{status:403,message:"DISCARD_NOT_ALLOWED"});
  const {service,calls}=fixture();
  await service.discard({scope,nr:3,actor:s3});
  assert.equal(calls.find(c=>c.action).input.details.discarded.byRole,"S3");
  await assert.rejects(fixture().service.discard({scope,nr:3,actor:chief,reason:"x".repeat(501)}),{status:400});
});
test("verworfen: Bearbeiten, Kanal ergänzen, Erledigt und nochmaliges Verwerfen werden abgelehnt",async()=>{
  const record={...row,channel:"",details:{...row.details,discarded}};
  const {service,calls}=fixture({record});
  const locked={status:409,message:"DISCARDED"};
  await assert.rejects(service.edit({scope,nr:3,actor:ms,payload:{anmerkungen:"neu"}}),locked);
  await assert.rejects(service.edit({scope,nr:3,actor:ms,payload:{uebermittlungsart:{kanalNr:"Telefon",ein:false,aus:true}}}),locked);
  await assert.rejects(service.finalize({scope,nr:3,actor:ms,manualLtStbConfirm:true}),locked);
  await assert.rejects(service.discard({scope,nr:3,actor:chief}),locked);
  assert.ok(!calls.some(c=>c.action));
  await assert.rejects(fixture({record:{...row,completed_at:"2026-12-27T08:10:00Z"}}).service.discard({scope,nr:3,actor:chief}),{status:409,message:"FINALIZED"});
});
test("Druck: keine Verteilung, eine Kopie mit Vermerk für die Ablage",async()=>{
  const item={id,revision:3,nr:3,DuMeBest:false,discarded,uebermittlungsart:{ein:true}};
  const domain={snapshot:async fn=>fn(state,{protocolEntry:async()=>item}),atomic:async(_o,fn)=>fn({protocol:{recordPrint:async()=>{}}})};
  const print=createOperationalProtocolDocuments({domain,renderBundlePdf:async()=>({fileName:"a.pdf",pageCount:1})}).print;
  for(const internalAutoPrint of [false,true])
    await assert.rejects(print({scope,nr:3,actor:ms,recipients:["S2"],internalAutoPrint}),{status:409,message:"DISCARDED"});
  assert.equal((await print({scope,nr:3,actor:ms,mode:"single"})).ok,true);
  const html=sheetHtml({...item,otherRecipientConfirmation:{confirmed:true,by:"Huber",byRole:"LTSTB",at:now}},"",3);
  assert.match(html,/discarded-stamp">VERWORFEN</);
  assert.match(html,/Verworfen durch Huber/);
  assert.doesNotMatch(html,/Bestätigt durch/);
  assert.doesNotMatch(sheetHtml({...item,discarded:undefined},"",3),/VERWORFEN</);
});
test("Geschäftsbuch, Meldungsverlauf, Zeilendruck und ETB kennzeichnen die verworfene Meldung",()=>{
  const item={id,nr:3,information:"Straße sperren",uebermittlungsart:{aus:true},anmerkungen:"Hinweis",discarded,
    history:[{ts:now-1000,action:"create",by:"S3",after:{id,nr:3,information:"Straße sperren",uebermittlungsart:{aus:true}}},
      {ts:now,action:"discard",by:"Huber",after:{id,nr:3,information:"Straße sperren",uebermittlungsart:{aus:true},discarded}}]};
  assert.match(businessCsv([item]),/VERWORFEN – Verworfen durch Huber .*Hinweis/);
  const history=protocolHistoryCsv([item]).split("\r\n");
  assert.doesNotMatch(history[1],/Verworfen/);
  assert.match(history[2],/;discard;.*Verworfen durch Huber/);
  assert.match(formatProtocolLines(item),/\*\*\* VERWORFEN \*\*\*/);
  const snapshot={...row,details:{...row.details,discarded}};
  const [event]=projectCoreEtbEvents([{family:"protocol",entity_id:id,revision:3,action:"discard",recorded_at:new Date(now),actor_label:"Huber",actor_id:"7",snapshot,previous:row}],scope);
  assert.equal(event.rule,"message.changed");
  assert.match(event.information,/^Verworfen durch Huber .*: Straße sperren$/);
});
test("Simulation beantwortet verworfene Meldungen nicht, KI-Lage kennzeichnet sie",async()=>{
  const question={...row,message_type:"Rückfrage",details:{discarded}};
  const domain={atomic:async(_o,fn)=>fn({incidents:{list:async()=>[]},protocol:{list:async()=>[question],create:async()=>({replayed:false}),
    getLocked:()=>assert.fail("verworfene Meldung angefasst")}},{scenario_id:scope.id})};
  const service=createOperationalChatbot({domain,getOnlineRoles:async()=>[]});
  const context={scope,stepId:"s1",capturedAt:"2026-12-27T08:20:00Z",incidents:{},protocol:{[id]:2}};
  const applied=await service.apply({scope,context,operations:{protokoll:{create:[{anvon:"S2",bezugNr:3,infoTyp:"Rückmeldung",information:"Antwort",ergehtAn:["S3"]}]}}});
  assert.equal(applied.protokoll.appliedCount,1);
  const read=await service.read({board:async()=>({}),taskBoards:async()=>({}),protocolEntries:async()=>[{nr:3,discarded},{nr:4}]},state);
  assert.deepEqual(read.protocol.map(e=>e.nr),[4]);

  const message=(nr,more={})=>({id:"m"+nr,nr,datum:"2026-12-27",zeit:"08:00",uebermittlungsart:{ein:true},anvon:"POL",infoTyp:"Info",information:"Inhalt "+nr,ergehtAn:[],...more});
  const data=createOperationalData({now,scenario:{title:"CI",active:true},messages:[message(1),message(2,{discarded})]});
  assert.match(answerOperationalQuestion(data,"Was steht in Meldung 2?",{role:"S2"}).text,/VERWORFEN, gilt nicht/);
  const overview=buildOperationalOverview(data).text;
  assert.match(overview,/davon verworfen 1/);
  assert.match(overview,/Inhalt 1/);
  assert.doesNotMatch(overview,/Inhalt 2/);
});
test("Verwerfen lädt das Einsatzboard nicht neu",()=>{
  assert.equal(coreChangeEvents({url:"/api/protocol/3/discard",nr:3})[1][1].board,false);
  assert.equal(discardText(null),"");
});
test("Verwerfen wird abgelehnt, solange die E-Mail zur Meldung gerade hinausgeht",async()=>{
  const {service,calls}=fixture();
  await withProtocolClaim({scopeId:scope.id,nr:"3"},()=>assert.rejects(service.discard({scope,nr:3,actor:chief}),{status:409,message:"MAIL_SENDING"}));
  assert.equal(calls.length,0);
  await service.discard({scope,nr:3,actor:chief}); // danach wieder möglich
});
