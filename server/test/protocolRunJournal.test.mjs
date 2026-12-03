import {test} from "node:test";
import assert from "node:assert/strict";
import {PROTOCOL_COLUMNS, verifyProtocolRunCsv} from "../../e2e/support/journal-integrity.mjs";

const nr=42, id="id-42", marker="Meldung [RUN#1]";
const base={nr,id,createdBy:"MS",printCount:0,DuMeBest:false,datum:"03.12.2026",zeit:"10:00",information:marker,
  uebermittlungsart:{ein:true,aus:false,kanalNr:"1"},massnahmen:[{massnahme:"prüfen",verantwortlich:"S2",done:false}]};
const confirmed={...base,otherRecipientConfirmation:{confirmed:true,byRole:"LTSTB"}};
const done={...confirmed,DuMeBest:true};
const measure={...done,massnahmen:[{massnahme:"prüfen",verantwortlich:"S2",done:true}]};
const printed={...measure,printCount:1};
const hist=[
  {action:"create",by:"MS",after:base},
  {action:"update",by:"LtStb",changes:[{path:"otherRecipientConfirmation.confirmed"}],after:confirmed},
  {action:"ms_done",by:"MS",after:done},
  {action:"update",by:"S2",changes:[{path:"massnahmen[].done"}],after:measure},
  {action:"print",by:"MS",printCount:1,after:printed}
].map((h,i)=>({...h,ts:1796292000000+i*1000}));
const item={...printed,history:hist};
const expected=[{item,expectDone:true,expectConfirmed:true,responsibleRoles:["S2"]}];
// Build expected records manually, independently of production and protocolRows.
function row(action,by,{finished=false,confirmedBy="",measured=false,printed=false}={}){
  const r=Array(PROTOCOL_COLUMNS.length).fill("");
  Object.assign(r,{0:"03.12.2026, 10:00:00",1:action,2:String(nr),4:printed?"x":"",5:base.datum,6:base.zeit,7:by,
    8:"x",10:"1",13:marker,19:finished?"x":"",20:"prüfen",21:"S2",22:measured?"x":"",35:confirmedBy,36:id});
  return r;
}
const rows=[row("create","MS"),row("update","LtStb",{confirmedBy:"LtStb"}),row("ms_done","MS",{finished:true}),
  row("update","S2",{finished:true,measured:true}),row("print","MS",{finished:true,measured:true,printed:true})];
const csv = records => [PROTOCOL_COLUMNS,...records].map(r=>r.join(";")).join("\r\n")+"\r\n";
const check = (records, want=expected) => verifyProtocolRunCsv(csv(records),want,"RUN").errors;
test("Übungslauf prüft jede Aktion derselben GZ samt vollständigem Zustand",()=>{
  assert.deepEqual(check(rows),[]);
  assert.ok(check([rows[0]]).length);
  assert.ok(check(rows.filter((_,i)=>i!==2)).length);
  assert.ok(check([...rows,rows[1]]).length);
  const changed=rows.map(r=>[...r]); changed[2][2]="43";
  assert.ok(check(changed).length);
  changed[2][2]="42"; changed[2][36]="other-id";
  assert.ok(check(changed).length);
  changed[2][36]=id; changed[2][19]="";
  assert.ok(check(changed).length);
  assert.ok(check([rows[0]], [{...expected[0],item:{...item,history:[hist[0]]}}]).some(e=>e.includes("Erledigt")));
  assert.ok(check([rows[0]], [{...expected[0],item:{...item,history:[hist[0]]}}]).some(e=>e.includes("Bestätigungsänderung")));
  assert.ok(check([rows[0]], [{...expected[0],item:{...item,history:[hist[0]]}}]).some(e=>e.includes("Maßnahmenstatus")));
});
