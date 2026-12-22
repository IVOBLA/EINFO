// Administrative catalog operations. Standard fixtures remain immutable;
// each edit creates a newly identified version, so an already queued run
// never silently changes its reference image or expected answer.
import {createHash,randomUUID} from "node:crypto";
import {verifyReviewedOcrFixture} from "./ocrFixtures.mjs";
const tasks=new Set(["start","operations","chat","situation-question","analysis","summarization","scan","rag"]);
const fail=message=>Object.assign(Error(message),{status:400});
const text=(value,label,max)=>{
  if(typeof value!=="string"||!value.trim()||value.length>max)throw fail(label+" ungültig");
  return value.trim();
};
const hash=value=>createHash("sha256").update(value).digest("hex");
function definition(input,actor,id,previousId){
  if(!input||!tasks.has(input.task))throw fail("Unbekannte Aufgabenart");
  const task=input.task;
  const value={id,task,fixtureType:task==="scan"?"image":"text",prompt:text(input.prompt,"Prompt",120000),
    criterion:text(input.criterion,"Prüfkriterium",12000),group:text(input.group??"Eigene Testfälle","Testgruppe",200),
    mandatory:input.mandatory===true,assessment:"manual-and-rule",createdBy:String(actor),previousId:previousId??null};
  if(input.expectedFacts!==undefined&&(!Array.isArray(input.expectedFacts)||input.expectedFacts.length>100))
    throw fail("Referenzfakten ungültig");
  value.expectedFacts=(input.expectedFacts??[]).map(fact=>text(fact,"Referenzfakt",4000));
  if(input.context!==undefined){
    if(!input.context||typeof input.context!=="object"||Array.isArray(input.context)||Buffer.byteLength(JSON.stringify(input.context))>100000)
      throw fail("Testkontext ungültig");
    value.context=structuredClone(input.context);
  }
  if(task==="scan"){
    if(typeof input.reference!=="string"||input.reference.length>100000||input.confirmRealScan!==true||input.confirmPrivacy!==true||input.confirmReference!==true)
      throw fail("Manuelle Bestätigung von echtem Scan, Datenschutz und Solltext erforderlich");
    if(typeof input.image!=="string"||input.image.length>Math.ceil(20*1024*1024/3)*4)throw fail("Scan-Bild ungültig");
    value.reference=input.reference;value.image=input.image;
    value.review={approved:true,privacyConfirmed:true,sourceKind:"real-scan",reviewerId:String(actor),reviewedAt:new Date().toISOString(),
      imageSha256:hash(Buffer.from(input.image,"base64")),referenceSha256:hash(input.reference)};
  }
  const {image,...identity}=value;
  value.version="custom-"+hash(JSON.stringify(identity));
  if(task==="scan")verifyReviewedOcrFixture(value,image);
  return value;
}
export function createCustomCaseService({repository,authorize}){
  if(typeof authorize!=="function")throw TypeError("Adminprüfung fehlt");
  async function admin(actor){
    if(typeof actor!=="string"||!actor.trim()||await authorize(actor)!==true)throw Object.assign(Error("Administratorrechte erforderlich"),{status:403});
  }
  const validId=id=>typeof id==="string"&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id);
  async function add({actor,input}){
    await admin(actor);
    const id=randomUUID(),value=definition(input,actor,id);
    await repository.insertCustomCase({id,definition:value});return {id,version:value.version};
  }
  async function edit({actor,id,expectedVersion,input}){
    await admin(actor);
    if(!validId(id)||typeof expectedVersion!=="string"||!expectedVersion)throw fail("Testfall-Version erforderlich");
    const nextId=randomUUID(),value=definition(input,actor,nextId,id);
    await repository.replaceCustomCase({id,expectedVersion,nextId,definition:value});return {id:nextId,version:value.version};
  }
  async function setEnabled({actor,id,expectedVersion,enabled}){
    await admin(actor);
    if(!validId(id)||typeof expectedVersion!=="string"||typeof enabled!=="boolean")throw fail("Testfall-Version oder Status ungültig");
    await repository.setCustomCaseEnabled({id,expectedVersion,enabled});
  }
  // Whole Meldezettel sheets: every crop passes the same checks as a single
  // scan case. A repeated import of the same crop corrects its reference as a
  // new revision; an unchanged one is kept. All changes in one transaction.
  async function importScans({actor,cases,confirmed}){
    await admin(actor);
    if(confirmed!==true)throw fail("Bestätigung von echten Scans, Datenschutz und Solltexten erforderlich");
    if(!Array.isArray(cases)||!cases.length||cases.length>500||cases.some(c=>c?.task!=="scan"))throw fail("Keine Scan-Referenzen");
    const active=new Map((await repository.listCustomCases()).filter(row=>row.enabled&&row.definition?.task==="scan")
      .map(row=>[row.definition.review?.imageSha256,row]));
    const insert=[],replace=[];
    let unchanged=0;
    for(const input of cases){
      const id=randomUUID(),previous=active.get(hash(Buffer.from(String(input.image),"base64")));
      if(previous&&previous.definition.reference===input.reference&&previous.definition.context?.fieldKey===input.context?.fieldKey&&
        previous.definition.context?.scanFormat===input.context?.scanFormat){unchanged++;continue;}
      insert.push({id,definition:definition({...input,confirmRealScan:true,confirmPrivacy:true,confirmReference:true},actor,id,previous?.id)});
      if(previous)replace.push({id:previous.id,expectedVersion:previous.definition.version});
    }
    if(insert.length)await repository.importCustomCases({insert,replace});
    return {imported:insert.length-replace.length,revised:replace.length,unchanged};
  }
  return Object.freeze({add,importScans,edit,setEnabled,async list(actor){await admin(actor);return repository.listCustomCases();}});
}
