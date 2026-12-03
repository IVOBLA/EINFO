import test from "node:test";
import assert from "node:assert/strict";
import { journalWorksheetXml } from "../utils/journalXlsx.mjs";

test("Excel export preserves column order, text, leading zeros, multiline cells and formula-like strings",()=>{
  const xml=journalWorksheetXml('GZ;INFORMATION;ANMERKUNG\r\n001;"<a>&\r\nText";"=1+1"\r\n');
  for(const [ref, value] of [["A1","GZ"],["B1","INFORMATION"],["C1","ANMERKUNG"],["A2","001"],["B2","&lt;a&gt;&amp;&#13;&#10;Text"],["C2","=1+1"]]) {
    assert.ok(xml.includes('<c r="'+ref+'" t="inlineStr"><is><t xml:space="preserve">'+value+'</t></is></c>'),ref);
  }
  assert.ok(!xml.includes("<f>"));
  assert.throws(()=>journalWorksheetXml("GZ;"+ "a".repeat(32768)),/Excel-Grenzwerte/);
});
