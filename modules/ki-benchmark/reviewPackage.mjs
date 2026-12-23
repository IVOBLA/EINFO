import {createHash} from "node:crypto";
import {isDeepStrictEqual} from "node:util";
import {validateCustomTextPlan} from "./textProvider.mjs";
import {validKnowledgeFingerprint} from "./knowledgeProvider.mjs";
import {standardCases,separateCases} from "./catalog.mjs";
import {loadExerciseCases} from "./longExercise.mjs";
import {loadPackCourse} from "./packCourse.mjs";
import {validBaseProof} from "./fictionalBase.mjs";
import {isStandardSimulationCase} from "./standardSimulation.mjs";
import {describeMeasurements,describeRunFile,descriptionDigest} from "./runDescription.mjs";
import {isOutdatedRun} from "./runOverview.mjs";

export const KNOWLEDGE_NOTE="Vertraulich – enthält Auszüge der Wissensbasis";
const hash=value=>createHash("sha256").update(typeof value==="string"?value:JSON.stringify(value)).digest("hex");
const reject=message=>{throw Object.assign(Error(message),{status:409});};
const standard=new Map([...standardCases,...separateCases].map(f=>[f.id,JSON.parse(JSON.stringify(f))]));
const exercise=new Map(loadExerciseCases().map(f=>[f.id,JSON.parse(JSON.stringify(f))]));
const course=new Map(loadPackCourse().map(f=>[f.id,JSON.parse(JSON.stringify(f))]));
const noBase="Fiktiver Ausgangszustand nicht nachgewiesen. Kein Prüfpaket für diesen Lauf.";
function exerciseEvidence(runId,sequence,result,isCourse){
  const {modelContextSha256,sequenceCheckpoint,evaluation}=result;
  if(typeof modelContextSha256!=="string"||!(/^[a-f0-9]{64}$/).test(modelContextSha256))
    reject("Prüfsumme des Übungskontexts fehlt");
  // A rejected step retains the previous history. Only export Core's
  // canonical operations for this exact step, never the model proposal.
  const last=sequenceCheckpoint?.context?.history?.at(-1);
  const current=last?.stepId===`benchmark:${runId}:${sequence.startIndex}:${sequence.step}`;
  if(!current){
    if(evaluation.applicationVerified)reject("Bestätigte Übungsoperationen fehlen");
    return {modelContextSha256,appliedOperations:null};
  }
  let operations;
  try{operations=JSON.parse(last.raw).operations;}catch{}
  if(!isCourse&&!operations?.board||!operations?.protokoll)reject("Ungültige Übungsoperationen");
  return {modelContextSha256,appliedOperations:{...(isCourse?{}:{board:operations.board}),protokoll:operations.protokoll}};
}
export function reviewPackage(run,rows){
  if(run?.status!=="completed"||!run.nextIndex||run.nextIndex!==run.plan.length||rows.length!==run.nextIndex)
    reject("Vollständig abgeschlossener Lauf erforderlich");
  // Real Meldezettel never leave ESAS as a package; errors are measured.
  if(run.plan.some(item=>item?.fixture?.task==="scan"))
    reject("Kein Prüfpaket für Meldezettel-Scans. Zeichen- und Wortfehler werden automatisch gemessen.");
  // Older cases can no longer be compared with the installed catalog.
  if(isOutdatedRun(run))reject("Lauf stammt aus einem älteren Katalog. Prüfpaket und Bewertungsimport sind nur für aktuelle Testfälle möglich. Bitte neu planen.");
  // Only a homogeneous, revision-bound text plan without external context.
  const custom=run.plan.some(item=>item?.textMode==="custom"||item?.fixture?.version?.startsWith?.("custom-"));
  if(custom)validateCustomTextPlan(run.plan);
  // Real knowledge base (decision 22.12.2026): bind and mark as confidential.
  const fingerprint=run.plan[0].knowledge;
  if(fingerprint!==undefined&&!validKnowledgeFingerprint(fingerprint)||
    run.plan.some(item=>item.knowledge?.digest!==fingerprint?.digest))reject("Fingerabdruck der Wissensbasis fehlt oder ist uneinheitlich");
  const bases=new Set();
  const cases=run.plan.map(({fixture:f,model:m,index,repetition,templateDigest,sequence},i)=>{
    const {case_index,result:r}=rows[i];
    if(index!==i||case_index!==i||r.caseId!==f.id||r.task!==f.task||r.catalogVersion!==f.version||
      r.modelDigest!==m.digest||r.modelName!==m.name||r.profileId!==m.profile.id||r.serverId!==m.serverId||
      r.repetition!==repetition||typeof r.raw!=="string"||!r.evaluation)reject("Ergebnis passt nicht zum Laufplan");
    if((r.knowledgeDigest??undefined)!==fingerprint?.digest||fingerprint&&!Array.isArray(r.knowledge?.chunks))
      reject("Fundstellen passen nicht zum Fingerabdruck der Wissensbasis");
    // Text cases carry their complete fictional context in the catalog.
    // Hochwasserübung and ScenarioPack need the Core proof of the fixed,
    // empty starting state (3.3); all cases of a run share one base.
    const text=custom||["chat","summarization","situation-question","analysis","rag"].includes(f.task)&&isDeepStrictEqual(standard.get(f.id),f);
    // Standard start/step cases (3.5) add catalog-defined fictional rows,
    // so each case has its own proven base digest.
    const single=!sequence&&isStandardSimulationCase(f)&&r.simulationPhase===(f.task==="start"?"start":"operations");
    const simulated=single||f.task==="operations"&&(sequence?isDeepStrictEqual(exercise.get(f.id),f)&&r.simulationPhase==="operations"||isDeepStrictEqual(course.get(f.id),f)&&r.simulationPhase==="experimental":
      f.context?.phase==="experimental"&&isDeepStrictEqual(standard.get(f.id),f)&&r.simulationPhase==="experimental");
    if(!text&&!simulated)reject(noBase);
    const proof=simulated?{version:r.baseVersion,digest:r.baseDigest}:null;
    if(simulated){
      if(!validBaseProof(proof))reject(noBase);
      bases.add(single?"case":JSON.stringify(proof));
      if(bases.size>1)reject(noBase);
    }
    const {completed,firstSchemaValid,finalSchemaValid,applicationVerified,applicationRejected,rollbackVerified}=r.evaluation;
    return {index,task:f.task,caseId:f.id,repetition,version:f.version,templateVersion:templateDigest??r.promptVersion,
      model:m.name,modelDigest:m.digest,profileId:m.profile.id,serverId:m.serverId,
      input:f.prompt,criterion:f.criterion,expectedFacts:f.expectedFacts??[],reference:f.reference??null,...(f.source?{source:f.source}:{}),
      answer:r.raw,answerSha256:hash(r.raw),...(proof?{base:proof}:{}),
      ...(f.task==="rag"?{geo:{corpus:f.fixture.corpus,bbox:f.fixture.bbox??null,expectedIds:f.expectedIds,rankedIds:r.rankedIds??null,exactSet:r.evaluation.retrieval?.exactSet??null}}:{}),
      ...(fingerprint?{knowledge:{intent:r.knowledge.intent,chunks:r.knowledge.chunks}}:{}),
      ...(sequence?exerciseEvidence(run.id,sequence,r,course.has(f.id)):{}),
      technical:{completed,firstSchemaValid,finalSchemaValid,applicationVerified,applicationRejected,rollbackVerified}};
  });
  const shared=[...bases][0];
  const data={schemaVersion:fingerprint?2:1,...(fingerprint?{confidential:true,confidentialityNote:KNOWLEDGE_NOTE,knowledge:fingerprint}:{}),runId:run.id,planDigest:hash(run.plan),catalogVersion:run.catalog_version,
    ...(shared&&shared!=="case"?{base:JSON.parse(shared)}:{}),cases};
  // Test, settings and measured times. Outside packageSha256, so ratings for
  // packages downloaded before this addition can still be imported.
  const description={run:describeRunFile(run),measurements:describeMeasurements(rows)};
  return {...data,packageSha256:hash(data),...description,descriptionSha256:descriptionDigest(description)};
}
export function validateReviews(packet,body){
  if(body?.runId!==packet.runId||body.packageSha256!==packet.packageSha256||!Array.isArray(body.cases)||
    body.cases.length!==packet.cases.length)reject("Lauf, Prüfsumme oder Fallzahl abweichend");
  const seen=new Set();
  return body.cases.map(row=>{
    const {index,answerSha256,factsValid,contextValid,score,note}=row??{};
    if(!Number.isSafeInteger(index)||!packet.cases[index]||seen.has(index)||answerSha256!==packet.cases[index].answerSha256||
      typeof factsValid!=="boolean"||typeof contextValid!=="boolean"||!Number.isInteger(score)||score<0||score>3||
      typeof note!=="string"||!note.trim()||note.length>1000||note.includes("\0"))reject("Bewertung oder Antwort-Prüfsumme ungültig");
    seen.add(index);
    return {idx:index,facts:factsValid,context:contextValid,score,note:note.trim()};
  });
}
