import {ocrMetrics,retrievalMetrics,latencySummary,simulationProofPassed} from "./metrics.mjs";
import {validateSimulationResponse} from "../../chatbot/server/simulation_contract.js";
const normalize=text=>String(text).normalize("NFC").toLocaleLowerCase("de-AT");
// Only the primitive fields consumed by the shared contract cross IPC.
// Revision maps, scope, prompt/DB metadata and full snapshots stay in Core.
export function sequenceValidationContext(value){
  const validText=v=>typeof v==="string"&&v.length>0&&v.length<=128&&v.trim()===v;
  const checks={activeRoles:validText,incidentIds:validText,protocolNumbers:v=>Number.isSafeInteger(v)&&v>0,taskIds:validText};
  if(!value||typeof value!=="object"||Array.isArray(value))throw Error("Langzeit-Validierungskontext fehlt");
  const result={};
  for(const [key,valid] of Object.entries(checks)){
    const entries=value[key];
    if(!Array.isArray(entries)||!Array.from(entries).every(valid))
      throw Error("Ungültiger Langzeit-Validierungskontext: "+key);
    result[key]=[...new Set(entries)];
  }
  if(Buffer.byteLength(JSON.stringify(result))>1024*1024)throw Error("Langzeit-Validierungskontext überschreitet 1 MiB");
  return result;
}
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
  if(fixture.task==="rag"){
    output.retrievalExactRequired=fixture.requireExactRetrieval===true;
    if(Array.isArray(fixture.expectedIds)&&Array.isArray(response.rankedIds)){
      const k=fixture.k??10;
      output.retrieval={k,...retrievalMetrics(fixture.expectedIds,response.rankedIds,k)};
    }
  }
  return output;
}
const identityFields=["task","modelDigest","serverId","profileId","catalogVersion","promptVersion","ollamaVersion"];
export function summarizeResults(results){
  const groups=new Map();
  for(const result of results){
    const identity=Object.fromEntries(identityFields.map(field=>[field,
      typeof result[field]==="string"&&result[field].trim()?result[field]:null]));
    identity.simulationPhase=result.simulationPhase??null;
    const key=JSON.stringify(identity);
    const group=groups.get(key)||{...identity,rows:[]};
    group.rows.push(result);groups.set(key,group);
  }
  return [...groups.values()].map(({rows,...group})=>{
    const numeric=values=>values.filter(n=>Number.isFinite(n)&&n>=0);
    const measured=field=>numeric(rows.map(r=>r[field]));
    const summarizeFields=fields=>Object.fromEntries(fields.map(field=>[field,latencySummary(measured(field))]));
    const mean=values=>({count:values.length,mean:values.length?values.reduce((sum,n)=>sum+n,0)/values.length:null});
    const snapshot=field=>{
      const values=measured(field);
      return {count:values.length,maxObserved:values.length?Math.max(...values):null};
    };
    const rateOn=(known,predicate)=>({count:known.length,rate:known.length?known.filter(predicate).length/known.length:null});
    const rate=field=>{
      const known=rows.filter(r=>typeof r.evaluation?.[field]==="boolean");
      return rateOn(known,r=>r.evaluation[field]);
    };
    // Corpus-level error rates are weighted by reference lengths, including
    // insertions into blank references. Unknown/legacy counts are excluded.
    const weightedOcr=(errorField,referenceField)=>{
      const known=rows.map(r=>r.evaluation?.ocr).filter(o=>[o?.[errorField],o?.[referenceField]].every(n=>Number.isSafeInteger(n)&&n>=0));
      const errors=known.reduce((sum,o)=>sum+o[errorField],0),reference=known.reduce((sum,o)=>sum+o[referenceField],0);
      return {count:known.length,errors:known.length?errors:null,reference:known.length?reference:null,rate:reference?errors/reference:null};
    };
    const ocrRate=field=>{
      const known=rows.map(r=>r.evaluation?.ocr).filter(o=>typeof o?.[field]==="boolean");
      return rateOn(known,o=>o[field]);
    };
    const retrievalGroups=new Map();
    for(const row of rows){
      const metric=row.evaluation?.retrieval;
      if(!metric||!Number.isSafeInteger(metric.k)||metric.k<1)continue;
      if(!retrievalGroups.has(metric.k))retrievalGroups.set(metric.k,[]);
      retrievalGroups.get(metric.k).push(metric);
    }
    const sumCounts=(metrics,field)=>{
      const known=metrics.map(m=>m[field]).filter(n=>Number.isSafeInteger(n)&&n>=0);
      return {count:known.length,total:known.length?known.reduce((sum,n)=>sum+n,0):null};
    };
    const retrieval=[...retrievalGroups].sort(([a],[b])=>a-b).map(([k,metrics])=>({k,
      recallAtK:mean(numeric(metrics.map(m=>m.recallAtK)).filter(n=>n<=1)),
      reciprocalRank:mean(numeric(metrics.map(m=>m.reciprocalRank)).filter(n=>n<=1)),
      precisionAtK:mean(numeric(metrics.map(m=>m.precisionAtK)).filter(n=>n<=1)),
      exactSet:rateOn(metrics.filter(m=>typeof m.exactSet==="boolean"),m=>m.exactSet),
      ...Object.fromEntries(["expectedCount","returnedCount","matchingCount","missingCount","unexpectedCount","duplicateCount"].map(field=>[field,sumCounts(metrics,field)]))}));
    const schemaKnown=rows.filter(r=>typeof r.evaluation?.firstSchemaValid==="boolean"&&typeof r.evaluation?.finalSchemaValid==="boolean");
    // An explicitly rejected application is a failure even if its JSON was valid.
    // Missing application proof alone does not establish a confirmed failure.
    const failures=rows.filter(r=>r.evaluation?.completed!==true||r.evaluation?.finalSchemaValid===false||
      r.evaluation?.qualityPassed===false||r.evaluation?.applicationRejected===true||
      (r.evaluation?.retrievalExactRequired===true&&r.evaluation?.retrieval?.exactSet===false)).length;
    return {...group,count:rows.length,
      modelNames:[...new Set(rows.map(r=>r.modelName).filter(name=>typeof name==="string"&&name.trim()))].sort(),
      simulationProof:group.task==="start"||group.task==="operations"?
        {count:rows.length,passed:rows.filter(r=>simulationProofPassed(r.evaluation)).length}:null,
      comparisonIdentityComplete:identityFields.every(field=>group[field]!==null),
      latency:latencySummary(measured("durationMs")),
      timings:summarizeFields(["loadMs","totalMs","wallMs","generationMs","ttftMs"]),
      throughput:summarizeFields(["promptTokens","outputTokens","tokensPerSecond"]),
      // Ollama /api/ps samples are residency snapshots, not peak device usage.
      hostSamples:Object.fromEntries(["hostCpuPercent","hostRamBytes","hostGpuPercent","hostVramBytes"].map(field=>{
        const valid=rows.filter(row=>Number.isSafeInteger(row[field+"Samples"])&&row[field+"Samples"]>0&&
          Number.isFinite(row[field+"Max"])&&row[field+"Max"]>=0&&(!field.endsWith("Percent")||row[field+"Max"]<=100));
        return [field,{count:valid.length,samples:valid.reduce((sum,row)=>sum+row[field+"Samples"],0),
          maxObserved:valid.length?Math.max(...valid.map(row=>row[field+"Max"])):null}];
      })),
      residencySnapshots:Object.fromEntries(["residentModelBytes","residentVramBytes","residentContextLength"].map(field=>[field,snapshot(field)])),
      warmModel:rateOn(rows.filter(r=>typeof r.warmModel==="boolean"),r=>r.warmModel),
      ocr:{cer:weightedOcr("charErrors","referenceCharacters"),wer:weightedOcr("wordErrors","referenceWords"),
        exact:ocrRate("exact"),falseFill:ocrRate("falseFill"),omitted:ocrRate("omitted")},
      retrieval,
      schemaRecovered:rateOn(schemaKnown,r=>r.evaluation.firstSchemaValid===false&&r.evaluation.finalSchemaValid===true),
      firstSchemaPass:rate("firstSchemaValid"),finalSchemaPass:rate("finalSchemaValid"),
      reviewerKinds:[...new Set(rows.map(r=>r.evaluation?.reviewerKind).filter(Boolean))],
      pendingReview:rows.filter(r=>r.evaluation?.manualReviewRequired&&r.evaluation?.qualityPassed==null).length,
      failures,failureRate:rows.length?failures/rows.length:null};
  });
}
