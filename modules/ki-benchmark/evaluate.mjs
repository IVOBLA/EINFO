import {ocrMetrics,retrievalMetrics,latencySummary} from "./metrics.mjs";
import {validateSimulationResponse} from "../../chatbot/server/simulation_contract.js";
const normalize=text=>String(text).normalize("NFC").toLocaleLowerCase("de-AT");
export function evaluateCase(fixture,response){
  const raw=typeof response.raw==="string"?response.raw:"";
  const expected=fixture.expectedFacts||[];
  const actual=normalize(raw);
  const hits=expected.map(fact=>({fact,matched:actual.includes(normalize(fact))}));
  const output={completed:response.done===true&&response.doneReason!=="length",factMatches:hits,
    lexicalFactCoverage:hits.length?hits.filter(x=>x.matched).length/hits.length:null,
    manualReviewRequired:true,qualityPassed:null};
  if(fixture.task==="start"||fixture.task==="operations"){
    const context=fixture.context||{};
    const validation=validateSimulationResponse(raw,context.phase??(fixture.task==="start"?"start":"operations"),{
      activeRoles:context.activeRoles||[],incidentIds:new Set(context.incidentIds||[]),
      protocolNumbers:new Set(context.protocolNumbers||[]),taskIds:new Set(context.taskIds||[])
    });
    output.firstSchemaValid=validation.valid;output.finalSchemaValid=validation.valid;
    output.validationError=validation.valid?null:validation.error;
    output.invalidApplied=0; // benchmark evaluator never applies operations
  }
  if(fixture.task==="scan"&&typeof fixture.reference==="string")output.ocr=ocrMetrics(fixture.reference,raw);
  if(fixture.task==="rag"&&Array.isArray(fixture.expectedIds)&&Array.isArray(response.rankedIds))output.retrieval=retrievalMetrics(fixture.expectedIds,response.rankedIds,fixture.k??10);
  return output;
}
export function summarizeResults(results){
  const groups=new Map();
  for(const result of results){
    const key=JSON.stringify([result.task,result.modelDigest]);
    const group=groups.get(key)||{task:result.task,modelDigest:result.modelDigest,rows:[]};
    group.rows.push(result);groups.set(key,group);
  }
  return [...groups.values()].map(({rows,...group})=>({...group,count:rows.length,
    latency:latencySummary(rows.map(r=>r.durationMs).filter(Number.isFinite)),
    pendingReview:rows.filter(r=>r.evaluation?.manualReviewRequired&&r.evaluation?.qualityPassed==null).length,
    failures:rows.filter(r=>!r.evaluation?.completed||r.evaluation?.finalSchemaValid===false).length}));
}
