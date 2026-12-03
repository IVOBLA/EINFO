import { parseCsvRecords } from "./protocolCsv.mjs";

// Compare the actual exported registration timestamps, not file mtime or download time.
// The local timestamp columns already use the journal's displayed time (no timezone).
const vienna = new Intl.DateTimeFormat("de-AT", {timeZone:"Europe/Vienna",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23"});
function localTimestamp(value) {
  const match = /^(\d{2})\.(\d{2})\.(\d{4})[ ,\u00a0]+(\d{2}):(\d{2}):(\d{2})$/.exec(String(value).trim());
  if (!match) return null;
  const [,day,month,year,hour,minute,second] = match;
  const key = year+"-"+month+"-"+day+"T"+hour+":"+minute+":"+second;
  const date = new Date(key+"Z");
  if (!Number.isFinite(date.getTime())||date.toISOString().slice(0,19)!==key) return null;
  return key;
}
function isoTimestamp(value) {
  if (!/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(value)) return null;
  const time = new Date(value);
  if (!Number.isFinite(time.getTime())) return null;
  const p = Object.fromEntries(vienna.formatToParts(time).map(x=>[x.type,x.value]));
  return p.year+"-"+p.month+"-"+p.day+"T"+p.hour+":"+p.minute+":"+p.second;
}
const display = key => key ? key.slice(8,10)+"."+key.slice(5,7)+"."+key.slice(0,4)+" "+key.slice(11) : null;
export function journalPeriod(csv) {
  const [header,...rows] = parseCsvRecords(csv);
  if (!header) return {status:"unknown"};
  const timestamp = header.findIndex(col=>col.toLowerCase()==="zeitpunkt");
  const iso = header.indexOf("timestamp");
  const date = header.indexOf("DATUM"), time = header.indexOf("UHRZEIT");
  if (timestamp<0&&iso<0&&(date<0||time<0)) return {status:"unknown"};
  if (!rows.length) return {status:"empty",entryCount:0};
  let from=null,to=null,valid=0;
  for (const row of rows) {
    if (row.length!==header.length) continue;
    const key = timestamp>=0 ? localTimestamp(row[timestamp]) : iso>=0 ? isoTimestamp(row[iso]) : localTimestamp(row[date]+" "+row[time]);
    if (!key) continue;
    valid++;
    if (from===null||key<from) from=key;
    if (to===null||key>to) to=key;
  }
  return {status:valid===0?"unknown":valid<rows.length?"partial":"complete",from:display(from),to:display(to),entryCount:rows.length};
}
