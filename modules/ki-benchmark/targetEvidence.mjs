// Offline evidence only. No database or ESAS credentials, no model invocation.
import {createHash} from "node:crypto";
import {readFileSync,statSync} from "node:fs";
import {cpus,totalmem,arch,release,platform} from "node:os";
import {execFileSync} from "node:child_process";
import {pathToFileURL} from "node:url";
import {loadExerciseCases} from "./longExercise.mjs";
import {latencySummary} from "./metrics.mjs";
const hash=/^[a-f0-9]{64}$/i;
const validText=v=>typeof v==="string"&&v.trim().length>0&&v.length<=256&&!/[\x00-\x1f]/.test(v);
function check(ok,message){if(!ok)throw Error(message);}
const identity=["serverId","modelName","modelDigest","profileId","promptVersion","baseVersion","baseDigest","ollamaVersion","catalogVersion","quantization"];
const required=["completed","firstSchemaValid","finalSchemaValid","rolesValid","applicationVerified","rollbackVerified"];
const metrics=["durationMs","ttftMs","loadMs","tokensPerSecond","hostCpuPercentMax","hostRamBytesMax","hostGpuPercentMax","hostVramBytesMax"];
export function exerciseEvidence(input){
  const cases=loadExerciseCases();
  check(input?.formatVersion===2&&validText(input.catalogVersion)&&
    /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(input.runId),"Kein gültiger Laufexport");
  const {results,total,nextIndex,status}=input;
  check(status==="completed"&&Array.isArray(results)&&total===nextIndex&&total===results.length&&
    total>0&&total<=10000&&total%cases.length===0,"Lauf unvollständig oder Abschluss nicht belegt");
  const groups=[],seen=new Map();
  for(let offset=0;offset<total;offset+=cases.length){
    const rows=results.slice(offset,offset+cases.length),r=rows[0];
    check(r&&identity.slice(0,-1).every(k=>validText(r[k]))&&hash.test(r.modelDigest)&&hash.test(r.profileId)&&
      hash.test(r.promptVersion)&&hash.test(r.baseDigest)&&(r.quantization==null||validText(r.quantization)),"Modell-, Versions- oder Ausgangszustandsnachweis fehlt");
    const key=JSON.stringify([r.serverId,r.modelName,r.profileId]);
    const prior=seen.get(key);
    check(r.repetition===(prior?.repetition??-1)+1,"Wiederholung doppelt oder lückenhaft");
    check(!prior||identity.every(k=>prior[k]===r[k]),"Versionswechsel zwischen Wiederholungen");
    seen.set(key,r);
    const failed=[];
    for(const [i,row] of rows.entries()){
      check(row?.retryOf==null&&row?.caseId===cases[i].id&&row.catalogVersion===cases[i].version&&row.task==="operations"&&
        row.simulationPhase==="operations"&&row.repetition===r.repetition&&identity.every(k=>row[k]===r[k]),
        "Abweichende Übung, Reihenfolge oder Identität bei Schritt "+(offset+i+1));
      const missing=required.filter(k=>row[k]!==true);
      if(row.invalidApplied!==0)missing.push("invalidApplied");
      if(row.applicationRejected!==false&&row.applicationRejected!==null)missing.push("applicationRejected");
      if(!Number.isFinite(row.durationMs)||row.durationMs<0)missing.push("durationMs");
      if(missing.length)failed.push({caseId:row.caseId,missing});
    }
    const summaries=Object.fromEntries(metrics.map(k=>[k,latencySummary(rows.map(row=>row[k]).filter(n=>Number.isFinite(n)&&n>=0))]));
    groups.push({...Object.fromEntries(identity.map(k=>[k,r[k]])),repetition:r.repetition,
      steps:rows.length,failed,metrics:summaries,manualReview:"offen"});
  }
  return {runId:input.runId,catalogVersion:input.catalogVersion,total,groups,
    technicalChecksPassed:groups.every(g=>!g.failed.length),modelApproval:false,originVerified:false};
}

function localInventory(){
  const capture=(file,args)=>{
    try{return execFileSync(file,args,{timeout:5000,encoding:"utf8",stdio:["ignore","pipe","ignore"],
      cwd:new URL(".",import.meta.url),maxBuffer:65536}).trim()||null;}catch{return null;}
  };
  const processors=cpus();
  return {capturedAt:new Date().toISOString(),os:platform(),release:release(),architecture:arch(),
    cpu:processors[0]?.model??null,logicalCpus:processors.length,ramBytes:totalmem(),node:process.version,
    gpuInventory:capture("nvidia-smi",["--query-gpu=name,memory.total,driver_version","--format=csv,noheader"]),
    checkoutAtInspection:capture("git",["rev-parse","HEAD"])};
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  try{
    const [mode,file,...rest]=process.argv.slice(2);
    check(!rest.length&&((mode==="inventory"&&!file)||(mode==="verify"&&file)),
      "Aufruf: node targetEvidence.mjs inventory | verify EXPORT.json");
    if(mode==="inventory")console.log(JSON.stringify(localInventory(),null,2));
    else{
      const info=statSync(file);
      check(info.isFile()&&info.size<=64*1024*1024,"Nur reguläre JSON-Dateien bis 64 MiB");
      const bytes=readFileSync(file);
      let input;
      try{input=JSON.parse(bytes.toString("utf8"));}catch{throw Error("Ungültiges JSON");}
      const report=exerciseEvidence(input);
      console.log(JSON.stringify({...report,exportSha256:createHash("sha256").update(bytes).digest("hex")},null,2));
      if(!report.technicalChecksPassed)process.exitCode=2;
    }
  }catch(error){console.error(error.message);process.exitCode=1;}
}
