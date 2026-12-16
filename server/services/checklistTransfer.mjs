import {parseCsv} from "./contactsTransfer.js";
const fail=message=>Object.assign(Error(message),{status:400});
export const CHECKLIST_HEADERS=["Katastrophenkategorie","Titel","Beschreibung","Typ","Frist_Minuten","Wiederholung_Minuten","Reihenfolge","Aktiv"];
const fields=["incident_type","title","description","task_type","due_minutes","repeat_minutes","sort_order","active"];
const START="__stabsbeginn__";
const formula=/^[=+\-@\t\r]/;
const cell=v=>{let s=String(v??"");if(formula.test(s))s="'"+s;return /[;"\r\n]/.test(s)?'"'+s.replaceAll('"','""')+'"':s;};
const unescape=v=>String(v??"").replace(/^'(?=[=+\-@\t\r])/,"");
export function exportChecklist(items,format){
  const rows=items.map(i=>Object.fromEntries(fields.map(f=>[f,i[f]])));
  if(format==="json")return JSON.stringify({items:rows},null,2)+"\n";
  if(format!=="csv")throw fail("Unbekanntes Dateiformat");
  return "\ufeff"+[CHECKLIST_HEADERS.join(";"),...rows.map(i=>[
    i.incident_type===START?"Stabsbeginn":i.incident_type,i.title,i.description,i.task_type,i.due_minutes,i.repeat_minutes,i.sort_order,i.active?"ja":"nein"
  ].map(cell).join(";"))].join("\r\n")+"\r\n";
}
function n(v){if(v==null||v==="")return null;if(typeof v==="number")return v;if(!/^\d+$/.test(String(v).trim()))return NaN;return Number(v);}
function active(v){if(v===undefined||v===null||v==="")return true;if(typeof v==="boolean")return v;return /^(ja|true|1)$/i.test(v)?true:/^(nein|false|0)$/i.test(v)?false:v;}
function from(raw){
  if(!raw||Array.isArray(raw)||typeof raw!=="object")throw fail("Ungültiger Eintrag");
  const incident=raw.incident_type??raw.Katastrophenkategorie??raw.Einsatzart??"";
  return {incident_type:typeof incident==="string"&&(!incident.trim()||incident.trim()==="Stabsbeginn")?START:incident,
    title:raw.title??raw.Titel,description:raw.description??raw.Beschreibung??"",task_type:raw.task_type??raw.Typ??"Auftrag",
    due_minutes:n(raw.due_minutes??raw.Frist_Minuten),repeat_minutes:n(raw.repeat_minutes??raw.Wiederholung_Minuten),
    sort_order:n(raw.sort_order??raw.Reihenfolge)??0,active:active(raw.active??raw.Aktiv)};
}
export function parseChecklist(text,format){
  if(typeof text!=="string"||Buffer.byteLength(text,"utf8")>1024*1024)throw fail("Datei zu groß (maximal 1 MB)");
  let rows;
  if(format==="json"){
    let data;try{data=JSON.parse(text.replace(/^\ufeff/,""));}catch{throw fail("JSON-Datei ungültig");}
    rows=Array.isArray(data)?data:data?.items;
    if(!Array.isArray(rows))throw fail("JSON benötigt eine Liste items");
  }else if(format==="csv"){
    // Shared CSV reader handles BOM, escaped quotes, CRLF and multiline cells.
    // Reject malformed quoting instead of silently shifting columns.
    let quoted=false;for(let i=0;i<text.length;i++)if(text[i]==='"'){
      if(quoted&&text[i+1]==='"')i++;else quoted=!quoted;
    }
    if(quoted)throw fail("CSV: nicht geschlossenes Anführungszeichen");
    const [header,...data]=parseCsv(text);
    if(!header||header.length!==CHECKLIST_HEADERS.length||header.some((v,i)=>v.trim()!==CHECKLIST_HEADERS[i]&&!(i===0&&v.trim()==="Einsatzart")))throw fail("CSV-Kopfzeile ungültig");
    rows=data.map(row=>row.length===fields.length?Object.fromEntries(fields.map((f,i)=>[f,unescape(row[i])])):null);
  }else throw fail("Unbekanntes Dateiformat");
  if(rows.length>2000)throw fail("Maximal 2000 Zeilen");
  return rows.map((raw,i)=>{try{return {number:i+1,item:from(raw)};}catch(e){return {number:i+1,error:e.message};}});
}
