// Compare checkpoints against an independently supplied test matrix. Missing,
// duplicate or unexpected checkpoints are never interpreted as successful tests.
import {latencySummary,simulationProofPassed,exactRetrievalProofPassed} from "./metrics.mjs";
import {validBaseProof} from "./fictionalBase.mjs";
import {KNOWLEDGE_CHANGED} from "./knowledgeProvider.mjs";
const identityFields=["task","modelDigest","serverId","profileId","ollamaVersion"];
// OCR uses field-specific prompt versions. Both kinds of revisions belong to
// the case identity rather than the run-wide model/server identity.
const revisionFields=["catalogVersion","promptVersion"];
const validRevision=value=>typeof value==="string"&&!!value.trim();
const key=(caseId,repetition)=>{
  if(typeof caseId!=="string"||!caseId||!Number.isSafeInteger(repetition)||repetition<0)
    throw Error("Ungültige Testfall-/Wiederholungsidentität");
  return JSON.stringify([caseId,repetition]);
};
const identity=row=>Object.fromEntries(identityFields.map(field=>[field,row[field]]));
// Fictional starting state (3.3). Text cases have none; simulation cases
// with a Core proof are only comparable with exactly the same base.
const baseOf=row=>JSON.stringify([row.baseVersion??null,row.baseDigest??null]);
const validIdentity=row=>identityFields.every(field=>typeof row[field]==="string"&&row[field].trim());
function summarize(rows,expected,exactRequired){
  if(!Array.isArray(rows)||!rows.length)throw Error("Keine Vergleichsergebnisse");
  const first=rows[0];
  let consistent=rows.every(row=>validIdentity(row)&&identityFields.every(field=>row[field]===first[field]));
  // One knowledge fingerprint per profile (null for runs without knowledge).
  const knowledgeConsistent=rows.every(row=>(row.knowledgeDigest??null)===(first.knowledgeDigest??null));
  consistent&&=knowledgeConsistent;
  consistent&&=rows.every(row=>(row.simulationPhase??null)===(first.simulationPhase??null));
  // Simulation results without a proven fictional base (e.g. historical runs
  // on the actual workspace) are never comparable (3.3, Codex review).
  if(["start","operations"].includes(first.task))
    consistent&&=rows.every(row=>validBaseProof({version:row.baseVersion,digest:row.baseDigest}));
  const found=new Map(),duplicates=[],unexpected=[],revisionMismatches=new Set(),caseBases=new Map();
  const revisions=Object.fromEntries(revisionFields.map(field=>[field,new Map()]));
  for(const row of rows){
    const id=key(row.caseId,row.repetition);
    if(found.has(id))duplicates.push(id);
    found.set(id,row);
    if(!expected.has(id))unexpected.push(id);
    // Standard start/step cases have their own seeded base per case; the
    // base must stay identical for the same case (all repetitions).
    if(caseBases.has(row.caseId)&&caseBases.get(row.caseId)!==baseOf(row))consistent=false;
    caseBases.set(row.caseId,baseOf(row));
    for(const field of revisionFields){
      const revision=row[field],expectedRevision=expected.get(id)?.[field],caseVersions=revisions[field];
      if(!validRevision(revision)||
        (expectedRevision!==undefined&&revision!==expectedRevision)||
        (caseVersions.has(row.caseId)&&caseVersions.get(row.caseId)!==revision)){
        revisionMismatches.add(id);
        consistent=false;
      }
      caseVersions.set(row.caseId,revision);
    }
  }
  const missing=[...expected.keys()].filter(id=>!found.has(id));
  const complete=consistent&&!duplicates.length&&!unexpected.length&&!missing.length;
  const simulation=["start","operations"].includes(first.task);
  const passed=row=>{
    const e=row.evaluation;
    return e?.completed===true&&e.qualityPassed===true&&(!simulation||simulationProofPassed(e))&&
      (!exactRequired.has(key(row.caseId,row.repetition))||exactRetrievalProofPassed(e.retrieval));
  };
  // Uniform revision scalars remain backward compatible. Mixed revisions
  // have no single truthful version, but the per-case matrix still matches.
  const uniformRevisions=Object.fromEntries(revisionFields.map(field=>[field,
    new Set(revisions[field].values()).size===1&&validRevision(first[field])?first[field]:null]));
  return {summary:{...identity(first),...uniformRevisions,
    consistent,knowledgeConsistent,complete,missing,duplicates,unexpected,revisionMismatches:[...revisionMismatches],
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
    if(revisionFields.some(field=>item[field]!==undefined&&!validRevision(item[field])))throw Error("Ungültige Referenzrevision");
    expected.set(id,item);
  }
  // An exact-set requirement supplied by either profile or by the reference
  // matrix applies to both profiles; omitting the flag cannot bypass it.
  const exactRequired=new Set([...expected].filter(([,item])=>item.requireExactRetrieval===true).map(([id])=>id));
  for(const rows of [baseline,candidate])if(Array.isArray(rows)){
    for(const row of rows)if(row.evaluation?.retrievalExactRequired===true)exactRequired.add(key(row.caseId,row.repetition));
  }
  const leftGroup=summarize(baseline,expected,exactRequired),rightGroup=summarize(candidate,expected,exactRequired);
  const left=leftGroup.summary,right=rightGroup.summary;
  const revisionMismatches=[...expected.keys()].filter(id=>leftGroup.found.has(id)&&rightGroup.found.has(id)&&
    revisionFields.some(field=>leftGroup.found.get(id)[field]!==rightGroup.found.get(id)[field]));
  const baseMismatches=[...expected.keys()].filter(id=>leftGroup.found.has(id)&&rightGroup.found.has(id)&&
    baseOf(leftGroup.found.get(id))!==baseOf(rightGroup.found.get(id)));
  // A candidate may differ by model, profile or server, but must be evaluated
  // on the same task, catalog and production prompt revision.
  // Different index, embedding model or search limits: never comparable.
  const knowledgeChanged=!left.knowledgeConsistent||!right.knowledgeConsistent||
    (baseline[0].knowledgeDigest??null)!==(candidate[0].knowledgeDigest??null);
  const comparable=!knowledgeChanged&&left.complete&&right.complete&&!revisionMismatches.length&&!baseMismatches.length&&left.task===right.task&&
    (baseline[0].simulationPhase??null)===(candidate[0].simulationPhase??null);
  const measured=left.latency.count===expected.size&&right.latency.count===expected.size;
  const latencyDeltaMs=comparable&&measured?right.latency.p50-left.latency.p50:null;
  return {expectedCount:expected.size,comparable,incomparableReason:knowledgeChanged?KNOWLEDGE_CHANGED:null,revisionMismatches,baseMismatches,baseline:left,candidate:right,latencyDeltaMs,
    eligibleForManualReview:comparable&&left.qualityGatePassed&&right.qualityGatePassed,
    automaticAdoption:false};
}
