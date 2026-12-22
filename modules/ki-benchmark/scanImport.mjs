// Import of whole Meldezettel sheets (MELDEZETTEL.md). The production sheet
// preparation cuts the fields; only field crops and their reviewed reference
// text are stored in Config. All or nothing: any error rejects the import.
import {createHash} from "node:crypto";
import {readZip} from "./zipReader.mjs";
import {cleanTranscription,isScanBenchmarkField} from "../../server/services/scan/scanAi.mjs";
const bad=(message,errors)=>Object.assign(Error(message),{status:400,...(errors?{details:errors}:{})});
const sha=value=>createHash("sha256").update(value).digest("hex");
export const SCAN_IMPORT_LIMITS=Object.freeze({bytes:200*1024*1024,rows:500,sheets:60,pagesPerFile:30});
const formats={datum:"TT.MM.JJJJ",zeit:"HH:MM",zu:"Protokollnummer (nur Ziffern)"};
const image=/\.(png|jpe?g|pdf)$/i;

function decodeText(bytes){
  try{return new TextDecoder("utf-8",{fatal:true}).decode(bytes);}
  catch{return new TextDecoder("windows-1252").decode(bytes);} // Excel „CSV (Trennzeichen-getrennt)“
}
// RFC 4180 with semicolon: quoted fields may contain line breaks.
export function parseReferenceCsv(bytes){
  const text=decodeText(bytes).replace(/^\ufeff/,"");
  const rows=[];
  let row=[],value="",quoted=false,line=1,first=1;
  const push=()=>{row.push(value);value="";};
  const finish=()=>{push();if(row.length>1||row[0].trim())rows.push({line:first,cells:row});row=[];first=line;};
  for(let i=0;i<text.length;i++){
    const char=text[i];
    if(char==="\n")line++;
    if(quoted){
      if(char!=='"')value+=char;
      else if(text[i+1]==='"'){value+='"';i++;}
      else quoted=false;
    }else if(char==='"'&&value==="")quoted=true;
    else if(char===";")push();
    else if(char==="\n")finish();
    else if(char!=="\r")value+=char;
  }
  if(quoted)throw bad("solltext.csv: Anführungszeichen nicht geschlossen");
  if(value||row.length)finish();
  const header=rows.shift()?.cells.map(cell=>cell.trim().toLowerCase());
  if(!header||header.length!==3||header.join(";")!=="datei;feld;solltext")throw bad("solltext.csv: Kopfzeile datei;feld;solltext erforderlich");
  if(!rows.length)throw bad("solltext.csv enthält keine Feldreferenz");
  if(rows.length>SCAN_IMPORT_LIMITS.rows)throw bad("solltext.csv: höchstens "+SCAN_IMPORT_LIMITS.rows+" Feldreferenzen je Import");
  return rows;
}
// prepareSheet(buffer) → [{fields}] per page, or an Error object per page.
export async function buildScanCases({archive,prepareSheet,signal}){
  if(typeof prepareSheet!=="function")throw bad("Blattaufbereitung nicht verfügbar");
  const files=readZip(archive),names=[...files.keys()];
  const csv=names.filter(name=>/(^|\/)solltext\.csv$/i.test(name));
  if(csv.length!==1)throw bad("ZIP-Datei muss genau eine solltext.csv enthalten");
  const root=csv[0].slice(0,-"solltext.csv".length),scans=new Map();
  for(const name of names)if(name.toLowerCase().startsWith((root+"scans/").toLowerCase())&&image.test(name))
    scans.set(name.slice(root.length+6).toLowerCase(),name);
  if(!scans.size)throw bad("Ordner scans/ enthält kein Bild (PNG, JPEG oder PDF)");
  const errors=[],wanted=new Map(),seen=new Set();
  for(const {line,cells} of parseReferenceCsv(files.get(csv[0]))){
    const fail=text=>errors.push("Zeile "+line+": "+text);
    if(cells.length!==3){fail("genau drei Spalten erforderlich (Semikolon im Text in Anführungszeichen setzen)");continue;}
    const key=cells[1].trim(),match=/^(.*?)(?:#(\d{1,2}))?$/.exec(cells[0].trim().replaceAll("\\","/").normalize("NFC").replace(/^scans\//i,""));
    const file=scans.get(match[1].toLowerCase()),page=match[2]===undefined?1:Number(match[2]);
    if(!file){fail("Datei nicht im Ordner scans/ gefunden");continue;}
    if(!isScanBenchmarkField(key)){fail("unbekanntes Feld");continue;}
    if(page<1||page>SCAN_IMPORT_LIMITS.pagesPerFile){fail("ungültige Seitenzahl");continue;}
    const reference=cells[2].replace(/\r\n?/g,"\n").trim();
    if(reference.length>2000){fail("Solltext länger als 2.000 Zeichen");continue;}
    // The production path normalizes these fields; another notation could
    // never match and would count as a reading error.
    if(Object.hasOwn(formats,key)&&cleanTranscription(key,reference)!==reference){fail("Solltext nicht im Format "+formats[key]);continue;}
    const id=JSON.stringify([file,page,key]);
    if(seen.has(id)){fail("Feld dieses Blatts ist doppelt angegeben");continue;}
    seen.add(id);
    if(!wanted.has(file))wanted.set(file,[]);
    wanted.get(file).push({line,page,key,reference});
  }
  if(wanted.size>SCAN_IMPORT_LIMITS.sheets)throw bad("Höchstens "+SCAN_IMPORT_LIMITS.sheets+" Dateien je Import");
  const cases=[],hashes=new Map();
  let sheets=0;
  // Do not run the costly preparation for an import that is rejected anyway.
  if(!errors.length)for(const [file,rows] of wanted){
    signal?.throwIfAborted();
    let pages;
    try{pages=await prepareSheet(files.get(file));}
    catch(error){if(!(error?.status<500))throw error;for(const {line} of rows)errors.push("Zeile "+line+": Blatt nicht auswertbar – "+error.message);continue;}
    for(const number of [...new Set(rows.map(r=>r.page))].sort((a,b)=>a-b)){
      const page=pages[number-1],used=rows.filter(r=>r.page===number);
      const problem=!page?"Seite "+number+" nicht vorhanden":page instanceof Error?"Blatt nicht auswertbar – "+page.message:null;
      if(problem){for(const {line} of used)errors.push("Zeile "+line+": "+problem);continue;}
      sheets++;
      for(const {line,key,reference} of used){
        const field=page.fields?.[key],crop=field?.crop;
        // Printed text is never read by the AI in production.
        if(page.payload?.kind==="entry"&&field&&field.empty!==true){errors.push("Zeile "+line+": Feld war auf diesem Ausdruck bereits gedruckt befüllt");continue;}
        if(!Buffer.isBuffer(crop)){errors.push("Zeile "+line+": Feld auf diesem Blatt nicht vorhanden"+(key==="informationAddition"?" (keine handschriftliche Ergänzung erkannt)":""));continue;}
        const digest=sha(crop);
        if(hashes.has(digest)){errors.push("Zeile "+line+": Ausschnitt ist bytegleich mit Zeile "+hashes.get(digest));continue;}
        hashes.set(digest,line);
        cases.push({task:"scan",group:"Meldezettel-Import",mandatory:true,
          prompt:"Handschrift im Feld „"+key+"“ lesen (Blatt "+sheets+").",
          criterion:"Zeichengenaue Wiedergabe des geprüften Solltexts; leere Felder bleiben leer.",
          context:{scanFormat:"field-crop",fieldKey:key,sheet:sheets},
          image:crop.toString("base64"),reference});
      }
    }
  }
  if(errors.length)throw bad("Import abgelehnt, es wurde nichts gespeichert. "+errors.length+" Fehler.",errors.slice(0,100));
  return {cases,sheets};
}
