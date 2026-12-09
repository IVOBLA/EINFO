import {test} from "node:test";
import assert from "node:assert/strict";
import {sameScanValue,newScanInformation,appendScanInformation,shouldShowScanSuggestion,applyScanCheckboxes,scanCheckboxSummary,editScanInformation,canEditScannedField,scanSuggestionKeys} from "../src/utils/scanSuggestions.js";

test("bereits befüllte Felder werden nur bei Übereinstimmung ausgeblendet",()=>{
  assert.equal(sameScanValue(" Bezirk ","Bezirk"),true);
  assert.equal(sameScanValue("S2","s2"),true);
  assert.equal(sameScanValue("",""),false);
  assert.equal(sameScanValue("","Testen"),false);
  assert.equal(sameScanValue("Funk","Telefon"),false);
  assert.equal(shouldShowScanSuggestion({text:"Bezirk"},true),false);
  assert.equal(shouldShowScanSuggestion({text:"Bezirk",error:"teilweise"},true),true);
  assert.equal(shouldShowScanSuggestion({text:"Testen"},false),true);
  assert.equal(shouldShowScanSuggestion(undefined,true),true);
});
test("nur neue Handschrift unter dem alten Meldungstext wird angehängt",()=>{
  const existing="1. Erste Zeile\n2. Zweite Zeile\n3. Dritte Zeile";
  const addition="Das ist ein Test\nSchreibschrift";
  assert.equal(newScanInformation(existing,existing+"\n"+addition),addition);
  assert.equal(newScanInformation(existing,"2. Zweite Zeile\n3. Dritte Zeile\n"+addition),addition);
  assert.equal(newScanInformation(existing,existing.replace(/\n/g," ")+"\n"+addition),addition);
  assert.equal(appendScanInformation(existing,existing),existing);
  assert.equal(appendScanInformation(existing,addition),existing+"\n"+addition);
  assert.equal(appendScanInformation(existing+"\n"+addition,addition),existing+"\n"+addition);
  assert.equal(appendScanInformation("Hallo Halloween","Hallo Halloween\n"+addition),"Hallo Halloween\n"+addition);
  assert.equal(appendScanInformation("Hallo Halloween","[?]\n"+addition),"Hallo Halloween\n[?]\n"+addition);
});

test("erneuter Scan ergänzt Empfänger und Erledigt im tatsächlichen Formularzustand",()=>{
  const existing={ergehtAn:["S4"],massnahmen:[{massnahme:"Testen",done:false}]};
  const scan={kind:"entry",nr:1,ergehtAnAdd:["EL","S1","S2","S6","S4"],doneRows:[0]};
  const form=applyScanCheckboxes(existing,scan);
  assert.deepEqual(form.ergehtAn,["S4","EL","S1","S2","S6"]);
  assert.equal(form.massnahmen[0].done,true);
  assert.deepEqual(existing,{ergehtAn:["S4"],massnahmen:[{massnahme:"Testen",done:false}]});
  assert.deepEqual(applyScanCheckboxes(form,scan),form);
  assert.deepEqual(scanCheckboxSummary(form,scan),["ergeht an + EL, S1, S2, S6, S4","erledigt: Zeile 1"]);
  form.ergehtAn=["S4"]; form.massnahmen[0].done=false;
  assert.deepEqual(scanCheckboxSummary(form,scan),["ergeht an + S4"]);
});

test("Leerformular übernimmt weiterhin Typ, Richtung, Empfänger und Erledigt",()=>{
  const scan={kind:"blank",infoTyp:"Auftrag",richtung:"aus",ergehtAn:["S2"],doneRows:[0]};
  const result=applyScanCheckboxes({ergehtAn:[],massnahmen:[{done:false}],uebermittlungsart:{richtung:"ein"}},scan);
  assert.deepEqual(scanCheckboxSummary(result,scan),["Typ Auftrag","Ausgang","ergeht an S2","erledigt: Zeile 1"]);
});

test("Korrektur direkt im Originalfeld erlaubt ausschließlich Änderungen unter dem bisherigen Inhalt",()=>{
  const prior="Vorhandener Text\nZweite Zeile";
  assert.equal(editScanInformation(prior,prior+"\nDas ist ein Test"),prior+"\nDas ist ein Test");
  assert.equal(editScanInformation(prior,prior+"Ergänzung"),prior+"\nErgänzung");
  assert.equal(editScanInformation(prior,prior+"\nKorrigierte Ergänzung"),prior+"\nKorrigierte Ergänzung");
  assert.equal(editScanInformation(prior,prior),prior);
  assert.equal(editScanInformation(prior,"Manipuliert\nErgänzung"),null);
  assert.equal(editScanInformation(prior,""),null);
  assert.equal(editScanInformation("A\r\nB","A\nB\nC"),"A\r\nB\nC");
});

test("Originalfelder für Scan-Ergänzungen nur mit passender Meldung und tatsächlich erkanntem Feld öffnen",()=>{
  const field={empty:true,ink:true,crop:"crops/field.png"};
  const item={id:"scan",kind:"entry",entryId:"id1",nr:1,handwritten:["informationAddition","anvon","kanal"],fields:{informationAddition:field,anvon:field,kanal:field}};
  const ctx={item,scanId:"scan",applied:true,canModify:true,serverItem:{id:"id1",nr:1,anvon:"Von: S3",uebermittlungsart:{kanalNr:""}}};
  assert.equal(canEditScannedField("informationAddition",ctx),true);
  assert.equal(canEditScannedField("kanal",ctx),true);
  assert.equal(canEditScannedField("anvon",ctx),false);
  assert.equal(canEditScannedField("datum",ctx),false);
  for(const override of [{applied:false},{canModify:false},{scanId:"other"},{serverItem:{id:"other",nr:1}},{serverItem:{id:"id1",nr:2}}])
    assert.equal(canEditScannedField("informationAddition",{...ctx,...override}),false);
  assert.equal(canEditScannedField("kanal",{...ctx,item:{...item,handwritten:["informationAddition"]}}),false);
});

test("Übernommene Teilvorschläge verschwinden auch nach Korrektur oder erneutem KI-Ergebnis",()=>{
  assert.equal(shouldShowScanSuggestion({text:"Test [?]",error:"teilweise"},true),true);
  assert.equal(shouldShowScanSuggestion({text:"Test [?]",error:"teilweise"},true,true),false);
  assert.equal(shouldShowScanSuggestion({text:"Neue Auswertung",error:"teilweise"},false,true),false);
  assert.equal(shouldShowScanSuggestion({text:"S2"},true,false),false);
  assert.equal(shouldShowScanSuggestion({text:"S2"},false,false),true);
});

test("Auch alte Scans zeigen niemals einen Vorschlag für die Protokollnummer; ZU bleibt erlaubt",()=>{
  const item={handwritten:["nr","zu","anvon","information"],fields:{nr:{crop:"nr.png"},zu:{crop:"zu.png"},anvon:{crop:"von.png"},information:{crop:null}}};
  assert.deepEqual(scanSuggestionKeys(item),["zu","anvon"]);
});
