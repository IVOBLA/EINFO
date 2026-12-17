// Pure benchmark metrics; no ESAS runtime dependency or side effects.
function tokens(value, words) {
  if (typeof value !== 'string') throw new TypeError('Referenz und Antwort müssen Texte sein');
  const normalized = value.normalize('NFC');
  return words ? normalized.trim().split(/\s+/u).filter(Boolean) : Array.from(normalized);
}

export function editDistance(reference, actual) {
  let previous = Array.from({ length: actual.length + 1 }, (_, i) => i);
  for (let i = 1; i <= reference.length; i++) {
    const current = [i];
    for (let j = 1; j <= actual.length; j++) {
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1,
        previous[j - 1] + Number(reference[i - 1] !== actual[j - 1]));
    }
    previous = current;
  }
  return previous[actual.length];
}

export function ocrMetrics(reference, actual) {
  const chars = tokens(reference, false), words = tokens(reference, true);
  const actualChars = tokens(actual, false), actualWords = tokens(actual, true);
  const charErrors = editDistance(chars, actualChars), wordErrors = editDistance(words, actualWords);
  return { charErrors, wordErrors, referenceCharacters: chars.length, referenceWords: words.length,
    cer: chars.length ? charErrors / chars.length : null,
    wer: words.length ? wordErrors / words.length : null,
    exact: charErrors === 0, falseFill: chars.length === 0 && actualChars.length > 0,
    omitted: chars.length > 0 && actualChars.length === 0 };
}

export function retrievalMetrics(expectedIds, rankedIds, k) {
  if (!Number.isSafeInteger(k) || k < 1) throw new RangeError('Ungültiges K');
  const validIds=ids=>Array.isArray(ids)&&Array.from(ids).every(id=>typeof id==='string'&&id.trim());
  if(!validIds(expectedIds)||!validIds(rankedIds)||new Set(expectedIds).size!==expectedIds.length)
    throw new TypeError('Ungültige Retrieval-Referenz oder Treffer-ID');
  const expected = new Set(expectedIds);
  const ranked = rankedIds.slice(0, k);
  const retrieved = new Set(ranked.filter(id => expected.has(id)));
  const first = ranked.findIndex(id => expected.has(id));
  // Ranking metrics describe top K; exact-set assessment describes the whole
  // result list, so extra hits beyond K or duplicate IDs cannot be hidden.
  const allReturned=new Set(rankedIds);
  const matchingCount=[...allReturned].filter(id=>expected.has(id)).length;
  const missingCount=expected.size-matchingCount;
  const unexpectedCount=allReturned.size-matchingCount;
  const duplicateCount=rankedIds.length-allReturned.size;
  return { recallAtK: expected.size ? retrieved.size / expected.size : null,
    reciprocalRank: expected.size ? (first < 0 ? 0 : 1 / (first + 1)) : null,
    precisionAtK:ranked.length?retrieved.size/ranked.length:null,
    expectedCount:expected.size,returnedCount:rankedIds.length,matchingCount,
    missingCount,unexpectedCount,duplicateCount,exactSet:missingCount===0&&unexpectedCount===0&&duplicateCount===0 };
}

// A stored exact-match flag is not sufficient if its count evidence is
// missing or contradicts it. This proof is deliberately independent of K.
export function exactRetrievalProofPassed(metric){
  return metric?.exactSet===true&&
    ["expectedCount","returnedCount","matchingCount"].every(key=>Number.isSafeInteger(metric[key])&&metric[key]>=0)&&
    metric.expectedCount===metric.matchingCount&&metric.returnedCount===metric.matchingCount&&
    metric.missingCount===0&&metric.unexpectedCount===0&&metric.duplicateCount===0;
}

export function latencySummary(samples) {
  if (Array.from(samples).some(n => !Number.isFinite(n) || n < 0)) throw new RangeError('Ungültige Laufzeit');
  const sorted = [...samples].sort((a, b) => a - b);
  const percentile = p => sorted.length ? sorted[Math.ceil(p * sorted.length) - 1] : null;
  return { count: sorted.length, p50: percentile(.5), p95: percentile(.95) };
}

// Shared, fail-closed proof criterion for simulation evaluation and profile
// comparison. Schema validity alone does not establish operational safety.
export function simulationProofPassed(item) {
  return item?.completed === true && item.firstSchemaValid === true &&
    item.finalSchemaValid === true && item.rolesValid === true &&
    item.factsValid === true && item.contextValid === true &&
    item.applicationRejected !== true &&
    item.applicationVerified === true && item.rollbackVerified === true &&
    item.invalidApplied === 0;
}

export function simulationGate(cases) {
  const mandatory = cases.filter(item => item.mandatory === true);
  const invalidAppliedKnown = cases.every(item => Number.isSafeInteger(item.invalidApplied) && item.invalidApplied >= 0);
  const invalidApplied = invalidAppliedKnown ? cases.reduce((sum, item) => sum + item.invalidApplied, 0) : null;
  const firstPass = cases.filter(item => item.firstSchemaValid === true).length;
  const finalPass = cases.filter(item => item.finalSchemaValid === true).length;
  const eligible = mandatory.length > 0 && invalidApplied === 0 && mandatory.every(simulationProofPassed);
  return { count: cases.length, mandatoryCount: mandatory.length, invalidApplied,
    firstPassRate: cases.length ? firstPass / cases.length : null,
    finalPassRate: cases.length ? finalPass / cases.length : null, eligible };
}
