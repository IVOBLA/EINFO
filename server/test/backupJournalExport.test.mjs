import test from "node:test";
import assert from "node:assert/strict";
import {createBackupJournalExport} from "../utils/backupJournalExport.mjs";
import {JOURNAL_FILES} from "../services/databaseBackupJobs.mjs";

const ETB='"LFD. NR.";"DATUM";"UHRZEIT";"EIN";"AUS";"ABSENDER / EMPFÄNGER DER INFORMATION";"INFORMATION";"ANMERKUNGEN";"DIENSTSTELLE";"EREIGNIS"\n'+
  '1;06.12.2026;08:40;x;;"FF Feldkirchen";"Stabsarbeit begonnen";;"BFKDO";"Hochwasser"\n';
const GZ='"GZ";"DATUM";"INFORMATION"\n1;06.12.2026;"Meldung Ö"\n';

test("backup journal export yields ETB and Geschäftsbuch as CSV and real Excel workbooks",async()=>{
  const asked=[];
  const exportJournals=createBackupJournalExport({dataDir:"/unused",etb:{},domain:{},download:async(_d,id)=>{
    asked.push(id);
    return id==="etb"?{filename:"Einsatztagebuch.csv",body:Buffer.from(ETB),context:{stab:"BFKDO",einsatztitel:"Hochwasser"}}
      :{filename:"Geschaeftsbuch.csv",body:Buffer.from(GZ)};
  }});
  const files=await exportJournals();
  assert.deepEqual(asked,["etb","geschaeftsbuch"]);
  assert.deepEqual(Object.keys(files).sort(),[...JOURNAL_FILES].sort());
  assert.equal(files["Einsatztagebuch.csv"].toString("utf8"),ETB);
  assert.equal(files["Geschaeftsbuch.csv"].toString("utf8"),GZ);
  for(const name of ["Einsatztagebuch.xlsx","Geschaeftsbuch.xlsx"])
    assert.equal(files[name].subarray(0,2).toString("latin1"),"PK",name+" ist kein OOXML-Archiv");
});

test("backup journal export fails closed when a journal is unavailable",async()=>{
  const exportJournals=createBackupJournalExport({dataDir:"/unused",etb:{},domain:{},download:async()=>null});
  await assert.rejects(exportJournals(),/nicht verfügbar/);
  assert.throws(()=>createBackupJournalExport({dataDir:"/unused"}),TypeError);
});
