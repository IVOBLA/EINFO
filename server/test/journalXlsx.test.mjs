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

test("S3 Excel: Titel, Formularkopf, acht sichtbare Felder, eigene Nummer und unveränderte Referenzen",()=>{
  const csv="LFD. NR.;DATUM;UHRZEIT;EIN;AUS;ABSENDER / EMPFÄNGER DER INFORMATION;INFORMATION;ANMERKUNGEN;DIENSTSTELLE;EREIGNIS\r\n1;03.12.2026;12:00:00;;;;Entscheidung;siehe Ablage GZ 42;Stab;Sturm\r\n";
  const xml=journalWorksheetXml(csv,{etb:true,context:{stab:"Stab",einsatztitel:"Sturm"}});
  for(const [ref,value] of [["A1","S3 - EINSATZTAGEBUCH"],["A2","Dienststelle: Stab"],["E2","Ereignis: Sturm"],["A3","Lfd. Nr."],["G3","Information"],["A4","1"],["G4","Entscheidung"],["H4","siehe Ablage GZ 42"],["I4","Stab"],["J4","Sturm"]])assert.match(xml,new RegExp('r="'+ref+'" s="[0-9]+" t="inlineStr"><is><t xml:space="preserve">'+value));
  assert.ok(xml.includes('mergeCell ref="A1:H1"'));assert.ok(xml.includes('min="9" max="10" width="20" hidden="1"'));assert.ok(!xml.includes("<f>"));
  assert.throws(()=>journalWorksheetXml("GZ;BETREFF\r\n1;Meldung\r\n",{etb:true}),/S3-Exportspalten/);
});
