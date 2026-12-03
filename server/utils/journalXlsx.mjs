import { PassThrough } from "node:stream";
import { parseCsvRecords } from "./protocolCsv.mjs";

const xml = value => String(value??"").replace(/_x[0-9a-fA-F]{4}_/g, match=>"_x005F_"+match.slice(1)).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g,c=>"_x"+c.charCodeAt(0).toString(16).padStart(4,"0").toUpperCase()+"_")
  .replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;").replaceAll("\r","&#13;").replaceAll("\n","&#10;");
const column = n => {let s="";for(;n>0;n=Math.floor((n-1)/26))s=String.fromCharCode(65+(n-1)%26)+s;return s;};

// Real OOXML workbook; all cells are text, never executable Excel formulas.
// Preserve the underlying CSV values/column order, including leading zeros.
const startXml='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
export function journalWorksheetXml(csv,{etb=false,context=null}={}) {
  const rows=parseCsvRecords(Buffer.isBuffer(csv)?csv.toString("utf8"):String(csv));
  if(rows.length+(etb?2:0)>1048576 || rows.some(row=>row.length>16384||row.some(cell=>String(cell).length>32767)))
    throw Object.assign(new Error("Journal überschreitet die Excel-Grenzwerte; bitte CSV verwenden"),{status:422});
  if(etb){
    const expected=["LFD. NR.","DATUM","UHRZEIT","EIN","AUS","ABSENDER / EMPFÄNGER DER INFORMATION","INFORMATION","ANMERKUNGEN","DIENSTSTELLE","EREIGNIS"];
    if(JSON.stringify(rows[0])!==JSON.stringify(expected)||rows.some(row=>row.length!==10))throw new Error("Ungültige S3-Exportspalten");
    const visibleHeader=["Lfd. Nr.","Datum (TT.MM.JJJJ)","Uhrzeit","Ein","Aus","Absender/Empfänger\nder Information","Information","Anmerkungen","Dienststelle","Ereignis"];
    const head=["Dienststelle: "+(context?.stab??rows[1]?.[8]??""),"Ereignis: "+(context?.einsatztitel??rows[1]?.[9]??"")];
    const cell=(value,ref,style)=>'<c r="'+ref+'" s="'+style+'" t="inlineStr"><is><t xml:space="preserve">'+xml(value)+'</t></is></c>';
    const rowXml=(row,n,style)=>'<row r="'+n+'"'+(n===3?' ht="30" customHeight="1"':'')+'>'+row.map((v,i)=>cell(v,column(i+1)+n,style)).join("")+'</row>';
    return startXml+'<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><sheetViews><sheetView workbookViewId="0"><pane ySplit="3" topLeftCell="A4" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>'+
      [8,16,12,6,6,32,55,38].map((w,i)=>'<col min="'+(i+1)+'" max="'+(i+1)+'" width="'+w+'" customWidth="1"/>').join("")+'<col min="9" max="10" width="20" hidden="1" customWidth="1"/></cols><sheetData>'+
      '<row r="1" ht="28" customHeight="1">'+cell("S3 - EINSATZTAGEBUCH","A1",1)+'</row><row r="2" ht="24" customHeight="1">'+cell(head[0],"A2",2)+cell(head[1],"E2",2)+'</row>'+
      rowXml(visibleHeader,3,3)+rows.slice(1).map((row,i)=>rowXml(row,i+4,4)).join("")+
      '</sheetData><mergeCells count="3"><mergeCell ref="A1:H1"/><mergeCell ref="A2:D2"/><mergeCell ref="E2:H2"/></mergeCells><pageMargins left="0.3" right="0.3" top="0.4" bottom="0.4" header="0.2" footer="0.2"/><pageSetup orientation="landscape" paperSize="9" fitToWidth="1" fitToHeight="0"/></worksheet>';
  }
  return startXml+'<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>'+
    rows.map((row,i)=>'<row r="'+(i+1)+'">'+row.map((value,j)=>'<c r="'+column(j+1)+(i+1)+'" t="inlineStr"><is><t xml:space="preserve">'+xml(value)+'</t></is></c>').join("")+'</row>').join("")+'</sheetData></worksheet>';
}
export async function journalXlsx(csv,options={}) {
  const sheet=journalWorksheetXml(csv,options);
  const {default:archiver}=await import("archiver");
  const files={
    "[Content_Types].xml":startXml+'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
    "_rels/.rels":startXml+'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    "xl/workbook.xml":startXml+'<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="'+(options.etb?"S3 - Einsatztagebuch":"Journal")+'" sheetId="1" r:id="rId1"/></sheets></workbook>',
    "xl/_rels/workbook.xml.rels":startXml+'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
    "xl/worksheets/sheet1.xml":sheet
  };
  if(options.etb){
    files["[Content_Types].xml"]=files["[Content_Types].xml"].replace("</Types>",'<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>');
    files["xl/_rels/workbook.xml.rels"]=files["xl/_rels/workbook.xml.rels"].replace("</Relationships>",'<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>');
    files["xl/styles.xml"]=startXml+'<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="18"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left style="thin"/><right style="thin"/><top style="thin"/><bottom style="thin"/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="5"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf><xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="0" fontId="2" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment wrapText="1" vertical="center"/></xf><xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';
  }
  const archive=archiver("zip",{zlib:{level:6}}),stream=new PassThrough(),chunks=[];
  const result=new Promise((resolve,reject)=>{
    stream.on("data",c=>chunks.push(c));stream.once("end",()=>resolve(Buffer.concat(chunks)));
    stream.once("error",reject);archive.once("error",reject);
  });
  archive.pipe(stream);
  for(const [name,content] of Object.entries(files))archive.append(content,{name});
  await archive.finalize();
  return result;
}
