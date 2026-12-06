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
