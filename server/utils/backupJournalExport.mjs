// Erzeugt die fachlichen Journale, die jeder operativen Core-Sicherung beiliegen:
// Einsatztagebuch (S3) und Geschäftsbuch (Meldesammelstelle), jeweils als CSV und
// Excel. Quelle sind dieselben SQL-Projektionen wie beim Download im Adminbereich
// „Protokolle“, damit Sicherung und Download inhaltsgleich sind.
import {downloadJournal} from "./journalDownloads.mjs";
import {journalXlsx} from "./journalXlsx.mjs";

export function createBackupJournalExport({dataDir,etb,domain,download=downloadJournal,xlsx=journalXlsx}){
  if(!etb||!domain)throw TypeError("SQL-Journale für die Sicherung benötigen ETB und Core");
  return async function exportJournals(){
    const files={};
    for(const [id,base] of [["etb","Einsatztagebuch"],["geschaeftsbuch","Geschaeftsbuch"]]){
      const result=await download(dataDir,id,null,etb,domain);
      if(!result)throw Error("Journal nicht verfügbar: "+id);
      const csv=Buffer.isBuffer(result.body)?result.body:Buffer.from(String(result.body),"utf8");
      files[base+".csv"]=csv;
      files[base+".xlsx"]=Buffer.from(await xlsx(csv,{etb:id==="etb",context:result.context}));
    }
    return files;
  };
}

// Journale für das Archiv-Paket (Anforderung 07.12.2026): ETB, Geschäftsbuch – Übersicht und
// Geschäftsbuch – Meldungshistorie, jeweils als CSV und Excel. Liefert zusätzlich den
// Einsatztitel für den Dateinamen des Pakets (aus dem ETB-Lebenszykluskontext).
export const ARCHIVE_JOURNALS=Object.freeze([
  ["etb","Einsatztagebuch"],
  ["geschaeftsbuch","Geschaeftsbuch_Uebersicht"],
  ["meldungsverlauf","Geschaeftsbuch_Meldungshistorie"],
]);
export function createArchiveJournalExport({dataDir,etb,domain,download=downloadJournal,xlsx=journalXlsx}){
  if(!etb||!domain)throw TypeError("SQL-Journale für das Archiv benötigen ETB und Core");
  return async function exportArchiveJournals(){
    const files={};let title=null;
    for(const [id,base] of ARCHIVE_JOURNALS){
      const result=await download(dataDir,id,null,etb,domain);
      if(!result)throw Error("Journal nicht verfügbar: "+id);
      const csv=Buffer.isBuffer(result.body)?result.body:Buffer.from(String(result.body),"utf8");
      if(id==="etb")title=result.context?.einsatztitel??null;
      files[base+".csv"]=csv;
      files[base+".xlsx"]=Buffer.from(await xlsx(csv,{etb:id==="etb",context:result.context}));
    }
    return {title,files};
  };
}
