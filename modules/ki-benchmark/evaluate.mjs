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
    // A parseable prefix is not a valid complete model response when Ollama
    // reports truncation or does not confirm completion.
    const valid=output.completed&&validation.valid;
    output.firstSchemaValid=valid;output.finalSchemaValid=valid;
    output.validationError=!output.completed?"Antwort nicht vollständig abgeschlossen":validation.valid?null:validation.error;
    output.invalidApplied=0; // this evaluator never applies operations
    output.applicationVerified=false; // no proof of production atomic application
  }
  if(fixture.task==="scan"&&typeof fixture.reference==="string")output.ocr=ocrMetrics(fixture.reference,raw);
  if(fixture.task==="rag"&&Array.isArray(fixture.expectedIds)&&Array.isArray(response.rankedIds))output.retrieval=retrievalMetrics(fixture.expectedIds,response.rankedIds,fixture.k??10);
  return output;
}
const identityFields=["task","modelDigest","serverId","profileId","catalogVersion","promptVersion","ollamaVersion"];
export function summarizeResults(results){
  const groups=new Map();
  for(const result of results){
    const identity=Object.fromEntries(identityFields.map(field=>[field,
      typeof result[field]==="string"&&result[field].trim()?result[field]:null]));
    const key=JSON.stringify(identity);
    const group=groups.get(key)||{...identity,rows:[]};
    group.rows.push(result);groups.set(key,group);
  }
  return [...groups.values()].map(({rows,...group})=>{
    const measured=rows.map(r=>r.durationMs).filter(n=>Number.isFinite(n)&&n>=0);
    const rate=field=>{
      const known=rows.filter(r=>typeof r.evaluation?.[field]==="boolean");
      return {count:known.length,rate:known.length?known.filter(r=>r.evaluation[field]).length/known.length:null};
    };
    return {...group,count:rows.length,comparisonIdentityComplete:identityFields.every(field=>group[field]!==null),
      latency:latencySummary(measured),
      firstSchemaPass:rate("firstSchemaValid"),finalSchemaPass:rate("finalSchemaValid"),
      pendingReview:rows.filter(r=>r.evaluation?.manualReviewRequired&&r.evaluation?.qualityPassed==null).length,
      failures:rows.filter(r=>r.evaluation?.completed!==true||r.evaluation?.finalSchemaValid===false||r.evaluation?.qualityPassed===false).length};
  });
}
