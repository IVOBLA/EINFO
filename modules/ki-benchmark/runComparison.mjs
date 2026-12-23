// Historical comparison within one immutable plan. Only selected scalars
// leave this service. A partial matrix never qualifies for a recommendation.
import {compareProfiles} from "./compare.mjs";
import {isFullTextMode} from "./textProvider.mjs";
import {validKnowledgeFingerprint,KNOWLEDGE_CHANGED} from "./knowledgeProvider.mjs";
import {summarizeResults} from "./evaluate.mjs";
import {latencySummary,simulationProofPassed,exactRetrievalProofPassed} from "./metrics.mjs";
const invalid=()=>Object.assign(Error("Laufplan und Ergebnisse sind nicht konsistent"),{status:409});
const text=value=>typeof value==="string"&&value.trim()!==""&&value.length<=512;
const variants=rows=>[...new Set(rows.filter(text))];
function quality(rows){
  const scores=rows.map(r=>r.evaluation?.score);
  const complete=scores.length>0&&scores.every(s=>Number.isInteger(s)&&s>=0&&s<=3);
  return {meanScore:complete?scores.reduce((a,b)=>a+b,0)/scores.length:null,
    fullScores:scores.filter(s=>s===3).length,reviewerKinds:variants(rows.map(r=>r.evaluation?.reviewerKind))};
}
// Technical simulation proofs (without the manual facts/context verdict,
// which the score covers). A better score never hides a rejected or
// unverified Core application (3.5, Codex review).
const technical=e=>e?.completed===true&&e.firstSchemaValid===true&&e.finalSchemaValid===true&&e.rolesValid===true&&
  e.applicationRejected!==true&&e.applicationVerified===true&&e.rollbackVerified===true&&e.invalidApplied===0;
// Corpus-level character and word errors of the scan group.
function ocrSummary(rows){
  const known=rows.map(r=>r.evaluation?.ocr).filter(o=>o&&[o.charErrors,o.referenceCharacters,o.wordErrors,o.referenceWords].every(n=>Number.isSafeInteger(n)&&n>=0));
  if(!known.length)return null;
  const sum=key=>known.reduce((n,o)=>n+o[key],0),share=(a,b)=>b?a/b:null;
  return {count:known.length,cer:share(sum("charErrors"),sum("referenceCharacters")),wer:share(sum("wordErrors"),sum("referenceWords")),
    exact:known.filter(o=>o.exact===true).length,falseFill:known.filter(o=>o.falseFill===true).length,omitted:known.filter(o=>o.omitted===true).length};
}
function qualifies(group,base,comparison){
  if(["start","operations"].includes(group.task)&&
    ![...group.rows,...base.rows].every(r=>technical(r.evaluation)))return false;
  const a=quality(group.rows),b=quality(base.rows);
  if(a.meanScore===null||b.meanScore===null||!comparison.comparable)return false;
  const key=r=>JSON.stringify([r.caseId,r.repetition]);
  const reference=new Map(base.rows.map(r=>[key(r),r.evaluation.score]));
  if(group.rows.some((r,i)=>r.evaluation.completed!==true||!Number.isFinite(r.durationMs)||r.durationMs<0||
    !(r.durationMs<=group.expected[i].timeoutMs)||(r.evaluation.score===0&&reference.get(key(r))>=2)))return false;
  return a.meanScore>b.meanScore||a.fullScores>b.fullScores||
    (a.meanScore===b.meanScore&&a.fullScores===b.fullScores&&comparison.latencyDeltaMs<0);
}
export function compareRun(run,stored){
  if(!Array.isArray(run.plan)||!Array.isArray(stored)||run.nextIndex!==stored.length||stored.length>run.plan.length||
     (run.status==="completed"&&run.nextIndex!==run.plan.length))throw invalid();
  const groups=new Map(),references=new Map();
  const knowledge=run.plan[0]?.knowledge;
  if(knowledge!==undefined&&!validKnowledgeFingerprint(knowledge)||
    run.plan.some(item=>(item?.knowledge?.digest)!==knowledge?.digest))throw invalid();
  for(const [index,item] of run.plan.entries()){
    const {fixture:f,model:m,repetition}=item??{};
    if(item?.index!==index||![f?.task,f?.id,f?.version,m?.serverId,m?.name,m?.digest].every(text)||
      !Number.isSafeInteger(repetition)||repetition<0||m.profile&&!text(m.profile.id))throw invalid();
    const reference=m.baseline===true&&(!m.profile||m.profile.id===m.profile.baselineId);
    const simulationPhase=f.task==="operations"?(f.context?.phase??"operations"):f.task==="start"?"start":null;
    if(f.task==="operations"&&!["operations","experimental"].includes(simulationPhase))throw invalid();
    const referenceKey=JSON.stringify([f.task,simulationPhase]);
    const key=JSON.stringify([referenceKey,m.serverId,m.name,m.digest,m.profile?.id??null]);
    if(!groups.has(key)){
      if(groups.size>=128)throw Object.assign(Error("Zu viele Vergleichsgruppen"),{status:413});
      const group={task:f.task,simulationPhase,referenceKey,modelName:m.name,serverId:m.serverId,digest:m.digest,profileId:m.profile?.id??null,
        profileLabel:text(m.profile?.label)?m.profile.label:null,reference,expected:[],rows:[],mandatory:0,mandatoryFailed:0,mandatoryOpen:0};
      groups.set(key,group);
      if(reference){
        if(references.has(referenceKey))throw invalid();
        references.set(referenceKey,group);
      }
    }
    const group=groups.get(key);
    if(group.reference!==reference)throw invalid();
    group.expected.push({timeoutMs:m.timeoutMs,caseId:f.id,catalogVersion:f.version,repetition,requireExactRetrieval:f.requireExactRetrieval===true,knowledgeDigest:knowledge?.digest??null});
    if(f.mandatory)group.mandatory++;
    if(index>=stored.length){if(f.mandatory)group.mandatoryOpen++;continue;}
    const {case_index,result:r}=stored[index]??{};
    if(case_index!==index||r?.caseId!==f.id||r.task!==f.task||r.repetition!==repetition||
      r.modelDigest!==m.digest||r.serverId!==m.serverId||r.modelName!==m.name||
      m.profile&&r.profileId!==m.profile.id||m.ollamaVersion&&r.ollamaVersion!==m.ollamaVersion)throw invalid();
    if(r.simulationPhase!=null&&r.simulationPhase!==simulationPhase)throw invalid();
    group.rows.push(r);
    const e=r.evaluation;
    if(f.mandatory){
      const simulation=["start","operations"].includes(f.task);
      if(e?.completed===false||e?.qualityPassed===false||e?.applicationRejected===true||
        e?.finalSchemaValid===false||e?.firstSchemaValid===false||e?.invalidApplied>0||
        (simulation&&[e?.rolesValid,e?.factsValid,e?.contextValid].includes(false))||
        (f.requireExactRetrieval&&e?.retrieval?.exactSet===false))group.mandatoryFailed++;
      else if(e?.completed!==true||e?.qualityPassed!==true||r.catalogVersion!==f.version||
        (simulation&&!simulationProofPassed(e))||(f.requireExactRetrieval&&!exactRetrievalProofPassed(e?.retrieval)))group.mandatoryOpen++;
    }
  }
  return [...groups.values()].map(group=>{
    const {expected,rows,referenceKey,...publicFields}=group;
    const base=references.get(referenceKey);
    let comparison=null;
    if(base?.rows.length&&rows.length&&run.status==="completed"&&rows.every((r,i)=>r.catalogVersion===expected[i].catalogVersion)){
      comparison=compareProfiles({expectedCases:base.expected,baseline:base.rows,candidate:rows});
      // Results must also carry exactly the fingerprint of the plan.
      if([...base.rows,...rows].some(r=>(r.knowledgeDigest??null)!==(knowledge?.digest??null)))
        comparison={...comparison,comparable:false,latencyDeltaMs:null,eligibleForManualReview:false,incomparableReason:KNOWLEDGE_CHANGED};
    }
    const stats=summarizeResults(rows);
    const schema=field=>{
      const known=rows.filter(r=>typeof r.evaluation?.[field]==="boolean");
      return {valid:known.filter(r=>r.evaluation[field]).length,count:known.length};
    };
    const resource={};
    for(const key of ["hostCpuPercent","hostRamBytes","hostGpuPercent","hostVramBytes"]){
      const maxima=stats.map(s=>s.hostSamples[key].maxObserved).filter(Number.isFinite);
      resource[key]=maxima.length?Math.max(...maxima):null;
    }
    const gate=isFullTextMode(run.plan[0]?.textMode)?
      !group.reference&&run.plan.every(i=>i.retryOf===undefined)&&!!comparison&&qualifies(group,base,comparison):
      !group.reference&&!["quick","custom","knowledge-quick","operational-quick"].includes(run.plan[0]?.textMode)&&run.plan[0]?.retryOf===undefined&&comparison?.eligibleForManualReview===true&&group.mandatoryOpen===0&&group.mandatoryFailed===0&&
      base?.mandatoryOpen===0&&base?.mandatoryFailed===0&&comparison.latencyDeltaMs!==null;
    return {...publicFields,...quality(rows),planned:expected.length,recorded:rows.length,
      versions:variants(rows.map(r=>r.ollamaVersion)),prompts:variants(rows.map(r=>r.promptVersion)),
      revisions:variants(rows.map(r=>r.catalogVersion)),profiles:variants(rows.map(r=>r.profileId)),
      latency:latencySummary(rows.map(r=>r.durationMs).filter(n=>Number.isFinite(n)&&n>=0)),
      ocr:group.task==="scan"?ocrSummary(rows):null,first:schema("firstSchemaValid"),final:schema("finalSchemaValid"),quality:schema("qualityPassed"),
      failures:stats.reduce((n,s)=>n+s.failures,0),resource,
      comparable:comparison?.comparable===true,incomparableReason:comparison?.incomparableReason??null,
      knowledge:knowledge?{digest:knowledge.digest,embedding:knowledge.embedding.name,documents:knowledge.index.documents,chunks:knowledge.index.chunks}:null,deltaMs:comparison?.latencyDeltaMs??null,
      reviewEligible:gate,automaticAdoption:false};
  });
}
