import {test} from "node:test";
import assert from "node:assert/strict";
import {sameScanValue,newScanInformation,appendScanInformation,shouldShowScanSuggestion} from "../src/utils/scanSuggestions.js";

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
