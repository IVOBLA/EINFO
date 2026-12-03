import test from "node:test";
import assert from "node:assert/strict";
import { BOARD_VIEW_MODE_KEY, readBoardViewMode, saveBoardViewMode, selectDisplayedCards } from "../../../client/src/utils/boardViewMode.js";
const cards = [
  {id:"i",cardKind:"incident",assignedVehicles:["v1"]},
  {id:"s",cardKind:"section",isArea:true},
  {id:"a",cardKind:"area",isArea:true},
  {id:"legacy-section",isArea:true},
  {id:"legacy-incident",isArea:false},
];
test("Stab zeigt nur Abschnitte und freie Bereiche, auch Legacy-Abschnitte",()=>{
  assert.deepEqual(selectDisplayedCards(cards,"stab").map(c=>c.id),["s","a","legacy-section"]);
  assert.equal(cards.length,5);
  assert.deepEqual(cards[0].assignedVehicles,["v1"]);
});
test("BAWZ zeigt unverändert alle Karten",()=>assert.equal(selectDisplayedCards(cards,"bawz"),cards));
test("Standard, Wiederherstellung und ungültige Speicherung",()=>{
  const data=new Map(), storage={getItem:k=>data.get(k),setItem:(k,v)=>data.set(k,v)};
  assert.equal(readBoardViewMode(storage),"stab");
  saveBoardViewMode("bawz",storage);
  assert.equal(readBoardViewMode(storage),"bawz");
  saveBoardViewMode("stab",storage);
  assert.equal(readBoardViewMode(storage),"stab");
  data.set(BOARD_VIEW_MODE_KEY,"unknown");
  assert.equal(readBoardViewMode(storage),"stab");
});
test("Speicherfehler verhindern nicht den Standard oder Ansichtswechsel",()=>{
  const blocked={getItem(){throw new Error("blocked")},setItem(){throw new Error("blocked")}};
  assert.equal(readBoardViewMode(blocked),"stab");
  assert.doesNotThrow(()=>saveBoardViewMode("bawz",blocked));
});
