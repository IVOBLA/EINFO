import {createHash} from "node:crypto";
const normalize = v => String(v ?? "").normalize("NFC").trim().replace(/\s+/g," ");
const timestamp = v => Number.isFinite(Date.parse(v)) ? new Date(v).toISOString() : normalize(v);
const hash = v => createHash("sha256").update(JSON.stringify(v)).digest("hex");

// Provider IDs and issued/changed/checked timestamps are not revisions. The
// provider may allocate another ID to the same content on the next fetch.
export function weatherAlertRevision(w) {
  return hash([w.type??normalize(w.typeName),w.level,timestamp(w.start),timestamp(w.end),
    [...new Set((w.gemeinden||[]).map(normalize))].sort(),
    normalize(w.text),normalize(w.impacts),normalize(w.recommendations),normalize(w.meteoText)]);
}
export function identifyWeatherAlerts(warnings) {
  return [...new Map(warnings.map(w=>{
    const revision=weatherAlertRevision(w);
    return [revision,{...w,warningId:w.key, key:revision,revision}];
  })).values()];
}
