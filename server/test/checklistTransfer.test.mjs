import test from "node:test";
import assert from "node:assert/strict";
import {parseChecklist,exportChecklist,CHECKLIST_HEADERS} from "../services/checklistTransfer.mjs";
const item={incident_type:"Hochwasser",title:"Pegel; prüfen",description:'Wert "Süd"\nkontrollieren',task_type:"Auftrag",due_minutes:60,repeat_minutes:120,sort_order:2,active:true};
test("CSV BOM and JSON roundtrip incl umlauts, quotes, semicolon and multiline",()=>{
  for(const format of ["csv","json"]){
    const text=exportChecklist([item],format);
    if(format==="csv")assert.equal(text.charCodeAt(0),0xfeff);
    assert.deepEqual(parseChecklist(text,format),[{number:1,item}]);
  }
  assert.deepEqual(parseChecklist(exportChecklist([item],"csv").replace("Katastrophenkategorie","Einsatzart"),"csv"),[{number:1,item}]);
  assert.equal(parseChecklist(JSON.stringify({items:[{Einsatzart:"Stabsbeginn",Titel:"Test",Aktiv:"nein"}]}),"json")[0].item.incident_type,"__stabsbeginn__");
});
test("reject malformed headers, quotes, format, size and too many rows",()=>{
  const header=CHECKLIST_HEADERS.join(";");
  for(const [text,format] of [["bad","csv"],[header+'\n"a','csv'],["x".repeat(1024*1024+1),"csv"],[JSON.stringify(Array(2001).fill({title:"A"})),"json"],["{}","txt"]])
    assert.throws(()=>parseChecklist(text,format),{status:400});
});
