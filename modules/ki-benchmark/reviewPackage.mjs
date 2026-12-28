import {createHash} from "node:crypto";
import {isDeepStrictEqual} from "node:util";
import {validateCustomTextPlan} from "./textProvider.mjs";
import {validKnowledgeFingerprint} from "./knowledgeProvider.mjs";
import {standardCases,separateCases} from "./catalog.mjs";
import {describeMeasurements,describeRunFile,descriptionDigest} from "./runDescription.mjs";
import {isOutdatedRun} from "./runOverview.mjs";

export const KNOWLEDGE_NOTE="Vertraulich – enthält Auszüge der Wissensbasis";
const hash=value=>createHash("sha256").update(typeof value==="string"?value:JSON.stringify(value)).digest("hex");
const reject=message=>{throw Object.assign(Error(message),{status:409});};
const standard=new Map([...standardCases,...separateCases].map(f=>[f.id,JSON.parse(JSON.stringify(f))]));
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
  const cases=run.plan.map(({fixture:f,model:m,index,repetition,templateDigest},i)=>{
    const {case_index,result:r}=rows[i];
    if(index!==i||case_index!==i||r.caseId!==f.id||r.task!==f.task||r.catalogVersion!==f.version||
      r.modelDigest!==m.digest||r.modelName!==m.name||r.profileId!==m.profile.id||r.serverId!==m.serverId||
      r.repetition!==repetition||typeof r.raw!=="string"||!r.evaluation)reject("Ergebnis passt nicht zum Laufplan");
    if((r.knowledgeDigest??undefined)!==fingerprint?.digest||fingerprint&&!Array.isArray(r.knowledge?.chunks))
      reject("Fundstellen passen nicht zum Fingerabdruck der Wissensbasis");
    // Text cases carry their complete fictional context in the catalog.
    const text=custom||["chat","summarization","situation-question","analysis","rag"].includes(f.task)&&isDeepStrictEqual(standard.get(f.id),f);
    if(!text)reject("Unbekannter Testfall. Kein Prüfpaket für diesen Lauf.");
    const {completed,firstSchemaValid,finalSchemaValid,applicationVerified,applicationRejected,rollbackVerified}=r.evaluation;
    return {index,task:f.task,caseId:f.id,repetition,version:f.version,templateVersion:templateDigest??r.promptVersion,
      model:m.name,modelDigest:m.digest,profileId:m.profile.id,serverId:m.serverId,
      input:f.prompt,criterion:f.criterion,expectedFacts:f.expectedFacts??[],reference:f.reference??null,...(f.source?{source:f.source}:{}),
      answer:r.raw,answerSha256:hash(r.raw),
      ...(f.task==="rag"?{geo:{corpus:f.fixture.corpus,bbox:f.fixture.bbox??null,expectedIds:f.expectedIds,rankedIds:r.rankedIds??null,exactSet:r.evaluation.retrieval?.exactSet??null}}:{}),
      ...(fingerprint?{knowledge:{intent:r.knowledge.intent,chunks:r.knowledge.chunks}}:{}),
      technical:{completed,firstSchemaValid,finalSchemaValid,applicationVerified,applicationRejected,rollbackVerified}};
  });
  const data={schemaVersion:fingerprint?2:1,...(fingerprint?{confidential:true,confidentialityNote:KNOWLEDGE_NOTE,knowledge:fingerprint}:{}),runId:run.id,planDigest:hash(run.plan),catalogVersion:run.catalog_version,
    cases};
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
