// SQL-only document inputs for PDF generation and journal downloads. PDF
// rendering is outside the database transaction; only the immutable
// revision actually rendered is recorded as a successful print receipt.
import {randomUUID} from "node:crypto";
import {businessCsv} from "../utils/geschaeftsbuch.mjs";
import {protocolHistoryCsv} from "../utils/protocolCsv.mjs";
import {projectLifecycleJournal} from "./operationalScenarioProjection.mjs";
import {needsProtocolConfirmation} from "../utils/protocolConfirmation.mjs";
import {isDiscarded} from "../utils/protocolDiscard.mjs";
const fail=(message,status=400)=>Object.assign(Error(message),{status});
function verify(state,scope){
  if(!state||state.scenario_id!==scope.id||state.generation!==scope.generation)throw fail("Arbeitsbereich oder Startgeneration veraltet",409);
}
export function createOperationalProtocolDocuments({domain,renderBundlePdf}){
  async function print({scope,nr,actor,expectedRevision,recipients=[],mode="bundle",internalAutoPrint=false,outputDir,printer=null}){
    if(!["bundle","single"].includes(mode)||typeof internalAutoPrint!=="boolean")throw fail("Druckmodus ungültig");
    const targets=mode==="single"?[""]:recipients;
    if(!Array.isArray(targets)||targets.length<1||targets.length>200||targets.some(r=>typeof r!=="string"||r.length>500))
      throw fail("Keine oder ungültige Empfänger");
    const item=await domain.snapshot(async(state,read)=>{
      verify(state,scope);
      return read.protocolEntry({nr});
    });
    if(expectedRevision!==undefined&&item.revision!==expectedRevision)throw fail("Meldung wurde bereits geändert",409);
    // Verworfene Meldungen werden nicht verteilt. Eine einzelne Kopie für die Ablage trägt den Vermerk „VERWORFEN“.
    if(mode==="bundle"&&isDiscarded(item))throw fail("DISCARDED",409);
    if(mode==="bundle"&&!internalAutoPrint){
      if(!item.DuMeBest)throw fail("NOT_FINALIZED",409);
      if(needsProtocolConfirmation(item)&&!item.otherRecipientConfirmation?.confirmed&&!item.msManualLtStbConfirmation?.confirmed)
        throw fail("CONFIRM_REQUIRED",409);
    }
    const command={id:item.id,revision:item.revision,attemptId:randomUUID(),actor,printer,mode,recipients:targets};
    let rendered;
    try{
      rendered=await renderBundlePdf(item,targets,nr,{outputDir,singleCopy:mode==="single"});
      if(!rendered||typeof rendered.fileName!=="string"||!Number.isSafeInteger(rendered.pageCount)||rendered.pageCount<1||
        (mode==="single"&&rendered.pageCount!==1))throw fail("Ungültiges Druckergebnis",503);
    }catch(error){
      // Do not convert a renderer failure into a successful print.
      await domain.atomic({scope},tx=>tx.protocol.recordPrint({...command,success:false,pageCount:0}));
      throw error;
    }
    await domain.atomic({scope},tx=>tx.protocol.recordPrint({...command,success:true,pageCount:rendered.pageCount,fileName:rendered.fileName}));
    return {ok:true,file:rendered.fileName,fileUrl:`/api/protocol/${nr}/print/file/${encodeURIComponent(rendered.fileName)}?coreScope=${encodeURIComponent(JSON.stringify(scope))}`,pages:rendered.pageCount};
  }
  async function journals({scope}){
    return domain.snapshot(async(state,read)=>{
      verify(state,scope);
      const items=await read.protocolEntries();
      return {geschaeftsbuch:businessCsv(items),meldungsverlauf:protocolHistoryCsv([...items,...projectLifecycleJournal(await read.lifecycleJournal())])};
    });
  }
  async function verifyFile({scope,nr,fileName}){
    if(typeof fileName!=="string"||!fileName.endsWith(".pdf")||fileName.includes("/")||fileName.includes(String.fromCharCode(92))||fileName.includes("\0"))
      throw fail("Druckdatei ungültig");
    return domain.snapshot(async(state,read)=>{
      verify(state,scope);
      const item=await read.protocolEntry({nr});
      const rows=await read.protocol.printHistory({id:item.id});
      if(!rows.some(row=>row.success===true&&row.file_name===fileName))throw fail("Druckdatei nicht gefunden",404);
      return fileName;
    });
  }
  return Object.freeze({print,journals,verifyFile});
}
