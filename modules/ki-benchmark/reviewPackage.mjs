import {createHash} from "node:crypto";
import {isDeepStrictEqual} from "node:util";
import {standardCases} from "./catalog.mjs";

const hash=value=>createHash("sha256").update(typeof value==="string"?value:JSON.stringify(value)).digest("hex");
const reject=message=>{throw Object.assign(Error(message),{status:409});};
const standard=new Map(standardCases.map(f=>[f.id,JSON.parse(JSON.stringify(f))]));
export function reviewPackage(run,rows){
  if(run?.status!=="completed"||!run.nextIndex||run.nextIndex!==run.plan.length||rows.length!==run.nextIndex)
    reject("Vollständig abgeschlossener Lauf erforderlich");
  const cases=run.plan.map(({fixture:f,model:m,index,repetition,templateDigest},i)=>{
    const {case_index,result:r}=rows[i];
    if(index!==i||case_index!==i||r.caseId!==f.id||r.task!==f.task||r.catalogVersion!==f.version||
      r.modelDigest!==m.digest||r.modelName!==m.name||r.profileId!==m.profile.id||r.serverId!==m.serverId||
      r.repetition!==repetition||typeof r.raw!=="string"||!r.evaluation)reject("Ergebnis passt nicht zum Laufplan");
    if(!["chat","summarization"].includes(f.task)||!isDeepStrictEqual(standard.get(f.id),f))
      reject("Fiktiver Ausgangszustand nicht nachgewiesen. Kein Prüfpaket für diesen Lauf.");
    const {completed,firstSchemaValid,finalSchemaValid,applicationVerified,applicationRejected,rollbackVerified}=r.evaluation;
    return {index,task:f.task,caseId:f.id,repetition,version:f.version,templateVersion:templateDigest??r.promptVersion,
      model:m.name,modelDigest:m.digest,profileId:m.profile.id,serverId:m.serverId,
      input:f.prompt,criterion:f.criterion,expectedFacts:f.expectedFacts??[],reference:f.reference??null,
      answer:r.raw,answerSha256:hash(r.raw),technical:{completed,firstSchemaValid,finalSchemaValid,applicationVerified,applicationRejected,rollbackVerified}};
  });
  const data={schemaVersion:1,runId:run.id,planDigest:hash(run.plan),catalogVersion:run.catalog_version,cases};
  return {...data,packageSha256:hash(data)};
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
