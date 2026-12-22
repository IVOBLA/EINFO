// Identity checks for manually reviewed real scans. This module does not
// manufacture reference data or certify authenticity of caller-supplied images.
// The future admin importer must establish the reviewer's identity and consent.
import {BenchmarkFailure} from "./failureCatalog.mjs";
import {createHash} from "node:crypto";
import {isScanBenchmarkField} from "../../server/services/scan/scanAi.mjs";
const sha256=value=>createHash("sha256").update(value).digest("hex");
const digest=/^[a-f0-9]{64}$/;
const maxBytes=20*1024*1024;

function imageBytes(encoded){
  if(typeof encoded!=="string"||!encoded.length||encoded.length>Math.ceil(maxBytes/3)*4||!(/^[A-Za-z0-9+/]+={0,2}$/).test(encoded))
    throw Error("Scan-Bild muss als begrenztes Base64-Bild vorliegen");
  const bytes=Buffer.from(encoded,"base64");
  if(bytes.length>maxBytes||bytes.toString("base64")!==encoded)
    throw Error("Ungültige Scan-Bildkodierung");
  const png=bytes.length>=24&&bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
  const jpeg=bytes.length>=4&&bytes[0]===255&&bytes[1]===216&&bytes[2]===255&&bytes.at(-2)===255&&bytes.at(-1)===217;
  if(!png&&!jpeg)throw Error("Scan-Bild muss PNG oder JPEG sein");
  return bytes;
}
export function verifyReviewedOcrReference(fixture){
  const review=fixture?.review;
  if(fixture?.task!=="scan"||fixture.fixtureType!=="image"||
    typeof fixture.id!=="string"||!fixture.id.trim()||typeof fixture.version!=="string"||!fixture.version.trim()||
    typeof fixture.reference!=="string"||fixture.reference.length>100000||
    review?.approved!==true||review.privacyConfirmed!==true||review.sourceKind!=="real-scan"||
    typeof review.reviewerId!=="string"||!review.reviewerId.trim()||
    typeof review.reviewedAt!=="string"||!Number.isFinite(Date.parse(review.reviewedAt))||
    !digest.test(review.imageSha256??"")||!digest.test(review.referenceSha256??""))
    throw Error("Scan benötigt eine freigegebene Bildreferenz mit bestätigter Herkunft und Solltext");
  if(sha256(fixture.reference)!==review.referenceSha256)throw Error("Scan-Solltext stimmt nicht mit Freigabe überein");
  return {caseId:fixture.id,imageSha256:review.imageSha256,referenceSha256:review.referenceSha256};
}
export function verifyReviewedOcrFixture(fixture,encoded){
  const checked=verifyReviewedOcrReference(fixture);
  if(sha256(imageBytes(encoded))!==checked.imageSha256)throw new BenchmarkFailure("CUSTOM_CASE_CHANGED","Scan-Bild stimmt nicht mit Freigabe überein");
  return checked;
}
export function countReviewedOcrFixtures(entries){
  if(!Array.isArray(entries))throw TypeError("Scan-Referenzliste fehlt");
  const images=new Set(),ids=new Set();
  for(const entry of entries){
    const checked=verifyReviewedOcrFixture(entry.fixture,entry.image);
    if(images.has(checked.imageSha256)||ids.has(checked.caseId))throw Error("Doppelte Scan-Referenz");
    images.add(checked.imageSha256);ids.add(checked.caseId);
  }
  return ids.size;
}

// Executable own scan case: approved field crop with a known field.
export function isRunnableScanCase(fixture){
  if(fixture?.task!=="scan"||typeof fixture.version!=="string"||!fixture.version.startsWith("custom-")||
    fixture.context?.scanFormat!=="field-crop"||!isScanBenchmarkField(fixture.context.fieldKey))return false;
  try{verifyReviewedOcrReference(fixture);return true;}catch{return false;}
}
const sha=/^[a-f0-9]{64}$/i;
export function validateScanPlan(plan){
  for(const [index,item] of plan.entries()){
    const m=item?.model;
    if(item?.index!==index||item.textMode!=="scan"||item.sequence!==undefined||!isRunnableScanCase(item.fixture)||
      !Number.isSafeInteger(item.repetition)||item.repetition<0||m?.profile!==undefined||
      m?.tasks?.length!==1||m.tasks[0]!=="scan"||!sha.test(m.serverFingerprint??"")||!sha.test(m.taskConfigId??"")||
      !sha.test(m.digest??"")||!m.ollamaVersion||!m.name||!m.serverId)
      throw new BenchmarkFailure("PLAN_INVALID","Ungültiger Laufplan für Meldezettel-Scans",{status:409});
  }
}

// Coverage of approved own references (imported or entered in the panel).
// Uses the signed review data, never the image bytes; duplicates count once.
export function countApprovedScanReferences(rows){
  const images=new Set();
  for(const row of rows??[]){
    if(row?.enabled===true&&isRunnableScanCase(row.definition))images.add(row.definition.review.imageSha256);
  }
  return images.size;
}

// Resolve the exact immutable revision, not the latest enabled version.
// Custom scan bytes live in Config, never duplicated into Core run plans.
// A standard corpus must be separately linked when genuine fixtures exist.
export function createReviewedScanLoader({repository,loadStandardScan}){
  if(typeof repository?.loadCustomCase!=="function")throw TypeError("Scan-Referenzrepository fehlt");
  return async function loadScan({fixture}){
    if(fixture?.task!=="scan"||typeof fixture.version!=="string")throw Error("Scan-Referenz fehlt");
    let stored;
    if(fixture.version.startsWith("custom-")){
      if(!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(fixture.id))throw Error("Ungültige Scan-Revisions-ID");
      const row=await repository.loadCustomCase(fixture.id);
      if(!row||row.id!==fixture.id)throw new BenchmarkFailure("CUSTOM_CASE_CHANGED","Scan-Revision nicht vorhanden");
      stored=row.definition;
    }else{
      if(typeof loadStandardScan!=="function")throw Error("Freigegebener Standard-Scanbestand nicht verfügbar");
      stored=await loadStandardScan({id:fixture.id,version:fixture.version});
    }
    if(!stored||stored.id!==fixture.id||stored.version!==fixture.version||stored.reference!==fixture.reference||
      stored.review?.imageSha256!==fixture.review?.imageSha256||stored.review?.referenceSha256!==fixture.review?.referenceSha256)
      throw new BenchmarkFailure("CUSTOM_CASE_CHANGED","Scan-Revision stimmt nicht mit Testplan überein");
    verifyReviewedOcrFixture(stored,stored.image);
    verifyReviewedOcrFixture(fixture,stored.image);
    return stored.image;
  };
}
