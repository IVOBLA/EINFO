// Compare checkpoints against an independently supplied test matrix. Missing,
// duplicate or unexpected checkpoints are never interpreted as successful tests.
import {latencySummary} from "./metrics.mjs";
const identityFields=["task","modelDigest","serverId","profileId","promptVersion","ollamaVersion"];
const commonFields=["task","promptVersion"];
const validRevision=value=>typeof value==="string"&&!!value.trim();
const key=(caseId,repetition)=>{
  if(typeof caseId!=="string"||!caseId||!Number.isSafeInteger(repetition)||repetition<0)
    throw Error("Ungültige Testfall-/Wiederholungsidentität");
  return JSON.stringify([caseId,repetition]);
};
const identity=row=>Object.fromEntries(identityFields.map(field=>[field,row[field]]));
const validIdentity=row=>identityFields.every(field=>typeof row[field]==="string"&&row[field].trim());
function summarize(rows,expected){
  if(!Array.isArray(rows)||!rows.length)throw Error("Keine Vergleichsergebnisse");
  const first=rows[0];
  let consistent=rows.every(row=>validIdentity(row)&&identityFields.every(field=>row[field]===first[field]));
  const found=new Map(),caseVersions=new Map(),duplicates=[],unexpected=[],revisionMismatches=[];
  for(const row of rows){
    const id=key(row.caseId,row.repetition);
    if(found.has(id))duplicates.push(id);
    found.set(id,row);
    if(!expected.has(id))unexpected.push(id);
    const revision=row.catalogVersion,expectedRevision=expected.get(id)?.catalogVersion;
    if(!validRevision(revision)||
      (expectedRevision!==undefined&&revision!==expectedRevision)||
      (caseVersions.has(row.caseId)&&caseVersions.get(row.caseId)!==revision)){
      revisionMismatches.push(id);
      consistent=false;
    }
    caseVersions.set(row.caseId,revision);
  }
  const missing=[...expected.keys()].filter(id=>!found.has(id));
  const complete=consistent&&!duplicates.length&&!unexpected.length&&!missing.length;
  const simulation=["start","operations"].includes(first.task);
  const passed=row=>{
    const e=row.evaluation;
    return e?.completed===true&&e.qualityPassed===true&&(!simulation||
      e.firstSchemaValid===true&&e.finalSchemaValid===true&&e.rolesValid===true&&
      e.factsValid===true&&e.contextValid===true&&e.applicationVerified===true&&e.invalidApplied===0);
  };
  // Retain the old scalar for uniform catalogs; a mixed catalog has no
  // single truthful revision. Each case retains its own immutable revision.
  const versions=new Set(caseVersions.values());
  return {summary:{...identity(first),catalogVersion:versions.size===1?first.catalogVersion:null,
    consistent,complete,missing,duplicates,unexpected,revisionMismatches,
    count:rows.length,qualityPassed:rows.filter(passed).length,
    qualityGatePassed:complete&&rows.every(passed),
    latency:latencySummary(rows.map(r=>r.durationMs).filter(v=>Number.isFinite(v)&&v>=0))},found};
}
export function compareProfiles({expectedCases,baseline,candidate}){
  if(!Array.isArray(expectedCases)||!expectedCases.length)throw Error("Verbindlicher Testumfang fehlt");
  const expected=new Map();
  for(const item of expectedCases){
    const id=key(item.caseId,item.repetition);
    if(expected.has(id))throw Error("Doppelte Referenzidentität");
    if(item.catalogVersion!==undefined&&!validRevision(item.catalogVersion))throw Error("Ungültige Referenzrevision");
    expected.set(id,item);
  }
  const leftGroup=summarize(baseline,expected),rightGroup=summarize(candidate,expected);
  const left=leftGroup.summary,right=rightGroup.summary;
  const revisionMismatches=[...expected.keys()].filter(id=>leftGroup.found.has(id)&&rightGroup.found.has(id)&&
    leftGroup.found.get(id).catalogVersion!==rightGroup.found.get(id).catalogVersion);
  // A candidate may differ by model, profile or server, but must be evaluated
  // on the same task, catalog and production prompt revision.
  const comparable=left.complete&&right.complete&&!revisionMismatches.length&&commonFields.every(field=>left[field]===right[field]);
  const measured=left.latency.count===expected.size&&right.latency.count===expected.size;
  const latencyDeltaMs=comparable&&measured?right.latency.p50-left.latency.p50:null;
  return {expectedCount:expected.size,comparable,revisionMismatches,baseline:left,candidate:right,latencyDeltaMs,
    eligibleForManualReview:comparable&&left.qualityGatePassed&&right.qualityGatePassed,
    automaticAdoption:false};
}
