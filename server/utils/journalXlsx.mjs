import { PassThrough } from "node:stream";
import { parseCsvRecords } from "./protocolCsv.mjs";

const xml = value => String(value??"").replace(/_x[0-9a-fA-F]{4}_/g, match=>"_x005F_"+match.slice(1)).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g,c=>"_x"+c.charCodeAt(0).toString(16).padStart(4,"0").toUpperCase()+"_")
  .replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;").replaceAll("\r","&#13;").replaceAll("\n","&#10;");
const column = n => {let s="";for(;n>0;n=Math.floor((n-1)/26))s=String.fromCharCode(65+(n-1)%26)+s;return s;};

// Real OOXML workbook; all cells are text, never executable Excel formulas.
// Preserve the underlying CSV values/column order, including leading zeros.
const startXml='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
export function journalWorksheetXml(csv) {
  const rows=parseCsvRecords(Buffer.isBuffer(csv)?csv.toString("utf8"):String(csv));
  if(rows.length>1048576 || rows.some(row=>row.length>16384||row.some(cell=>String(cell).length>32767)))
    throw Object.assign(new Error("Journal überschreitet die Excel-Grenzwerte; bitte CSV verwenden"),{status:422});
  return startXml+'<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>'+
    rows.map((row,i)=>'<row r="'+(i+1)+'">'+row.map((value,j)=>'<c r="'+column(j+1)+(i+1)+'" t="inlineStr"><is><t xml:space="preserve">'+xml(value)+'</t></is></c>').join("")+'</row>').join("")+'</sheetData></worksheet>';
}
export async function journalXlsx(csv) {
  const sheet=journalWorksheetXml(csv);
  const {default:archiver}=await import("archiver");
  const files={
    "[Content_Types].xml":startXml+'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
    "_rels/.rels":startXml+'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    "xl/workbook.xml":startXml+'<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Journal" sheetId="1" r:id="rId1"/></sheets></workbook>',
    "xl/_rels/workbook.xml.rels":startXml+'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
    "xl/worksheets/sheet1.xml":sheet
  };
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
