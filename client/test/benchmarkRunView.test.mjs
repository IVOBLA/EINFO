import test from "node:test";
import assert from "node:assert/strict";
import {deleteManyQuestion,deleteQuestion,deleteRuns,deleteSummary,jobFailure,removableRuns,runFailure,runActions,runLabel,runStatus,runTitle,visibleRuns} from "../src/components/benchmarkRunView.js";

const base={id:"1",kind:"chat/quick",model:"llama3.1:8b",created_at:"2026-12-22T09:12:00Z",status:"completed",nextIndex:10,total:10,retryable:true};
test("Laufzeile nennt Aufgabe, Modell und deutschen Status statt Kennung", () => {
  assert.equal(runTitle(base),"Stabschat · Kurztest");
  assert.match(runLabel(base),/^Stabschat · Kurztest · llama3\.1:8b · 22\.12\.26/);
  assert.equal(runTitle({...base,kind:"operations/long",retryOf:"x"}),"Fehlerwiederholung · Hochwasserübung");
  assert.equal(runTitle({kind:""}),"Lauf");
  assert.match(runLabel({...base,moreModels:true}),/ \+ weitere/);
  assert.equal(runStatus(base),"abgeschlossen, 10/10");
  assert.equal(runStatus({...base,outdated:true}),"abgeschlossen, 10/10, älterer Katalog");
  assert.equal(runStatus({...base,status:"queued",outdated:true}),"veraltet, bitte neu planen");
});
test("Fehlergrund mit Code und Hinweis, Zeitpunkt nur bei unbekannten Fehlern", () => {
  const failure={code:"TIMEOUT",text:"Zeitlimit überschritten",hint:"Timeout erhöhen."},at="2026-12-22T09:12:00Z";
  assert.deepEqual(runFailure({...base,status:"failed",failure,updated_at:at}),["Zeitlimit überschritten (Code TIMEOUT)","Timeout erhöhen."]);
  assert.match(jobFailure({errorCode:"UNKNOWN",error:"Unbekannter Fehler",errorHint:"Details im Serverlog.",failedAt:at})[0],/^Unbekannter Fehler \(Code UNKNOWN\) · 22\.12\.2026/);
  assert.deepEqual(runFailure({status:"failed",failure:{code:null,text:"Grund nicht erfasst",hint:null}}),["Grund nicht erfasst"]);
  assert.deepEqual([runFailure(base),jobFailure({error:null})],[[],[]]);
  assert.equal(runStatus({...base,status:"queued",nextIndex:0,failure}),"Start gescheitert, 0/10");
});
test("ältere Läufe sind ausgeblendet, laufende nie", () => {
  const runs=[base,{...base,id:"2",outdated:true},{...base,id:"3",outdated:true,status:"running"}];
  assert.deepEqual(visibleRuns(runs,false).rows.map(r=>r.id),["1","3"]);
  assert.equal(visibleRuns(runs,false).older,1);
  assert.equal(visibleRuns(runs,true).rows.length,3);
});
test("Aktionen je Zustand", () => {
  const all={executionAvailable:true,deletable:true};
  assert.deepEqual(runActions(base,all),{results:true,review:true,exports:true,package:true,retry:true,remove:true});
  assert.equal(runActions({...base,outdated:true,retryable:false},all).package,false);
  assert.deepEqual(runActions({...base,status:"queued",nextIndex:0},all),{results:false,review:false,exports:false,package:false,retry:false,remove:true});
  for(const status of ["running","recovery"])assert.equal(runActions({...base,status},all).remove,false);
  assert.equal(runActions(base,{...all,locked:true}).package,false);
  assert.equal(runActions(base,{}).remove,false);
  assert.match(deleteQuestion(base),/Stabschat · Kurztest[\s\S]*nicht rückgängig/);
});
test("Mehrfachauswahl: nur löschbare Läufe, Rückfrage nennt Umfang und Ergebnisse", () => {
  const planned={...base,id:"2",status:"queued",nextIndex:0},runs=[base,planned,{...base,id:"3",status:"running"},{...base,id:"4",status:"recovery"}];
  assert.deepEqual(removableRuns(runs,true).map(r=>r.id),["1","2"]);
  assert.deepEqual(removableRuns(runs,false),[]);
  assert.match(deleteManyQuestion([base,planned]),/^2 Läufe endgültig löschen\?[\s\S]*1 davon enthält Messwerte/);
  assert.match(deleteManyQuestion([planned,planned]),/Keiner davon enthält Ergebnisse/);
  assert.match(deleteManyQuestion(Array(12).fill(base)),/… und 2 weitere/);
  assert.equal(deleteManyQuestion([base]),deleteQuestion(base));
});
test("Mehrfach löschen: Wiederholung vor Ursprung, ein Fehler hält die übrigen nicht auf", async () => {
  const order=[],runs=[base,{...base,id:"2"},{...base,id:"3",retryOf:"1"}];
  const result=await deleteRuns(runs,async run=>{order.push(run.id);if(run.id==="1")throw Error("Lauf wird gerade verwendet.");});
  assert.deepEqual(order,["3","1","2"]);
  assert.equal(result.deleted,2);
  assert.match(deleteSummary(result),/^2 gelöscht, 1 nicht gelöscht: Stabschat .* – Lauf wird gerade verwendet\.$/);
  assert.equal(deleteSummary({deleted:3,failed:[]}),"");
});
