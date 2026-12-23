// Optional HTTP surface. Every request stays in the normal Core auth and
// maintenance gate. Only the dedicated runtime handles control requests
// while its own exclusive lease is active.
import {compareRun} from "./runComparison.mjs";
import {createCustomCaseService} from "./customCases.mjs";
import {CATALOG_VERSION,standardCases,separateCases,catalogCoverage} from "./catalog.mjs";
import {countApprovedScanReferences} from "./ocrFixtures.mjs";
import {buildScanCases} from "./scanImport.mjs";
import {describeRunFile} from "./runDescription.mjs";
import {exportCsv,exportJson,exportPdf} from "./export.mjs";

const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const reject=(status,message)=>Object.assign(Error(message),{status});
// Piggyback on an existing admin-only request. No probe from a normal ESAS
// client to an absent endpoint. Optional failure leaves worker config usable.
export function benchmarkDiscovery(repository){
  return async (_req,res,next)=>{
    let state="unavailable";
    try{
      if(await repository.isInstalled()){
        const settings=await repository.settings();
        if(settings)state=settings.disabled?"disabled":settings.configurable?"available":"legacy";
      }
    }catch{/* No operational setting or error detail is exposed. */}
    res.set("Cache-Control","no-store");
    res.set("X-ESAS-KI-Benchmark",state);
    next();
  };
}

export function createBenchmarkAdminRoutes({router,repository,hasAdmin,isUnlocked,runtime,uploadParser,prepareSheet}){
  if(typeof hasAdmin!=="function"||typeof isUnlocked!=="function")throw TypeError("Adminprüfung fehlt");
  // No request body or route parameter can substitute for the session actor.
  function actor(req){
    if(!req.user)throw reject(401,"Nicht angemeldet");
    if(hasAdmin(req.user)!==true)throw reject(403,"Administratorrechte erforderlich");
    if(req.user.id===null||req.user.id===undefined||!String(req.user.id).trim())throw reject(403,"Benutzeridentität fehlt");
    return String(req.user.id);
  }
  function handle(fn,{write=false,management=false}={}){
    return async(req,res,next)=>{
      try{
        const id=actor(req);
        if(write&&isUnlocked()!==true)throw reject(423,"Master-Lock aktiv");
        res.set("Cache-Control","no-store");
        // An explicitly configured but uninstalled module is not a Core error.
        if(await repository.isInstalled()!==true)throw reject(503,"Benchmark-Modul nicht vollständig installiert");
        const settings=await repository.settings();
        if(!settings)throw reject(503,"Benchmark-Modul nicht installiert");
        if(!management&&settings.disabled===true)throw reject(409,"Benchmark-Modul deaktiviert");
        const cases=createCustomCaseService({repository,authorize:async candidate=>candidate===id&&hasAdmin(req.user)===true});
        await fn({req,res,id,settings,cases});
      }catch(error){
        if(error?.code==="42P01")return next(reject(503,"Benchmark-Modul nicht installiert"));
        return next(error);
      }
    };
  }
  if(runtime){
    router.post("/models",(req,res)=>runtime.handle(req,res,"models"));
    router.post("/profile",(req,res)=>runtime.handle(req,res,"profile"));
    router.get("/execution",(req,res)=>runtime.handle(req,res,"status"));
    // Execution grant in the admin panel: Administrator, enable only with
    // unlocked master key; logged with ESAS user (Config revision 3).
    router.put("/execution-grant",(req,res)=>runtime.handle(req,res,"grant"));
    router.post("/prepare",(req,res)=>runtime.handle(req,res,"prepare"));
    router.post("/queue",(req,res)=>runtime.handle(req,res,"queue"));
    for(const action of ["start","pause","abort"])
      router.post("/runs/:id/"+action,(req,res)=>runtime.handle(req,res,action,req.params.id));
  }
  router.get("/",handle(async({res,settings})=>{
    // Grant status with its last change (install.sh or admin panel).
    const grant=typeof repository.executionStatus==="function"?await repository.executionStatus():null;
    res.json({
      installed:true,rollbackTasks:runtime?["chat","summarization"].filter(t=>settings.settings?.profileBackups?.[t]):[],disabled:settings.disabled===true,enabled:settings.enabled===true,executionAvailable:!!runtime&&settings.enabled===true,catalogVersion:CATALOG_VERSION,
      execution:{granted:grant?.enabled===true,lastChange:grant?.lastChange??null,adminPanel:!!runtime&&grant?.adminPanel===true}
    });
  },{management:true}));
  router.put("/disabled",handle(async({req,res,id})=>{
    if(typeof req.body?.disabled!=="boolean"||Object.keys(req.body).length!==1)
      throw reject(400,"Modulstatus muss eindeutig angegeben werden");
    const result=await repository.setModuleDisabled({disabled:req.body.disabled,actor:id});
    res.json({...result,executionAvailable:false});
  },{management:true,write:true}));
  router.get("/catalog",handle(async({res,id,cases})=>{
    const custom=await cases.list(id);
    res.json({version:CATALOG_VERSION,standard:[...standardCases,...separateCases],custom,scanImport:!!uploadParser&&!!prepareSheet,
      coverage:catalogCoverage({approvedScans:countApprovedScanReferences(custom)})});
  }));
  if(typeof uploadParser==="function"&&typeof prepareSheet==="function"){
    // All checks run before the body is read; the master key is checked again
    // after the upload and preparation, directly before anything is stored.
    router.post("/scan-import",handle(async({req,res,id,cases})=>{
      if(req.query?.confirmed!=="real-scan,privacy,reference")throw reject(400,"Echtheit, Datenschutz und Solltexte bestätigen");
      await new Promise((resolve,rejectBody)=>uploadParser(req,res,error=>error?
        rejectBody(reject(error.status===413?413:400,error.status===413?"ZIP-Datei überschreitet 200 MB":"ZIP-Datei nicht lesbar")):resolve()));
      if(!Buffer.isBuffer(req.body)||!req.body.length)throw reject(400,"ZIP-Datei fehlt");
      try{
        const {cases:scans,sheets}=await buildScanCases({archive:req.body,prepareSheet});
        if(isUnlocked()!==true)throw reject(423,"Master-Lock aktiv");
        res.status(201).json({...await cases.importScans({actor:id,cases:scans,confirmed:true}),sheets});
      }catch(error){
        // Line-by-line messages without reference text, for the panel only.
        if(!Array.isArray(error?.details))throw error;
        res.status(400).json({error:error.message,details:error.details});
      }
    },{write:true}));
  }
  router.post("/cases",handle(async({req,res,id,cases})=>{
    res.status(201).json(await cases.add({actor:id,input:req.body}));
  },{write:true}));
  router.put("/cases/:id",handle(async({req,res,id,cases})=>{
    res.status(201).json(await cases.edit({actor:id,id:req.params.id,expectedVersion:req.body?.expectedVersion,input:req.body?.definition}));
  },{write:true}));
  router.patch("/cases/:id/enabled",handle(async({req,res,id,cases})=>{
    await cases.setEnabled({actor:id,id:req.params.id,expectedVersion:req.body?.expectedVersion,enabled:req.body?.enabled});
    res.json({ok:true});
  },{write:true}));
  router.get("/runs",handle(async({res})=>res.json({runs:await repository.listRuns(),
    deletable:typeof repository.canDeleteRuns==="function"&&await repository.canDeleteRuns()===true})));
  router.delete("/runs/:id",handle(async({req,res,id:actor})=>{
    if(!uuid.test(req.params.id))throw reject(400,"Ungültige Lauf-ID");
    res.json(await repository.deleteRun({id:req.params.id.toLowerCase(),actor}));
  },{write:true}));
  router.get("/runs/:id/review-package",handle(async({req,res})=>{
    if(!uuid.test(req.params.id))throw reject(400,"Ungültige Lauf-ID");
    if(isUnlocked()!==true)throw reject(423,"Master-Lock aktiv");
    const packet=await repository.exportReviews(req.params.id);
    res.set("Content-Disposition",'attachment; filename="Fachpruefung-'+req.params.id+'.json"');
    res.json(packet);
  }));
  router.post("/runs/:id/review-package",handle(async({req,res,id:actor})=>{
    if(!uuid.test(req.params.id))throw reject(400,"Ungültige Lauf-ID");
    res.status(201).json(await repository.importReviews({id:req.params.id,actor,body:req.body}));
  },{write:true}));
  function reviewKey({id,index}){
    if(!uuid.test(id)||!/^([0-9]|[1-9][0-9]{1,3})$/.test(index))throw reject(400,"Ungültige Lauf-ID oder Fallnummer");
    return {id,index:Number(index)};
  }
  // Raw model output is sensitive. Never reuse this response for export.
  router.get("/runs/:id/reviews/:index",handle(async({req,res})=>{
    if(isUnlocked()!==true)throw reject(423,"Master-Lock aktiv");
    const {id,index}=reviewKey(req.params);
    const row=await repository.reviewDetail(id,index);
    const {prompt,criterion,expectedFacts,reference}=row.fixture;
    res.json({id,index,total:row.total,task:row.task,caseId:row.caseId,version:row.version,
      model:row.model,server:row.server,prompt,criterion,expectedFacts,reference,answer:row.answer,
      completed:row.evaluation.completed===true,firstSchemaValid:row.evaluation.firstSchemaValid,
      finalSchemaValid:row.evaluation.finalSchemaValid,rollbackVerified:row.evaluation.rollbackVerified,
      revision:row.revision??0,factsValid:row.factsValid,contextValid:row.contextValid,note:row.note,reviewedAt:row.reviewedAt,score:row.score,reviewerLabel:row.reviewerLabel,reviewerKind:row.reviewerKind,actor:row.actor});
  }));
  router.post("/runs/:id/reviews/:index",handle(async({req,res,id:actor})=>{
    const key=reviewKey(req.params),body=req.body;
    if(!body||typeof body!=="object"||Array.isArray(body)||Object.keys(body).length!==5||
      !Number.isInteger(body.score)||body.score<0||body.score>3||
      !Number.isSafeInteger(body.revision)||body.revision<0||body.revision>=2147483647||
      typeof body.factsValid!=="boolean"||typeof body.contextValid!=="boolean"||
      typeof body.note!=="string"||!body.note.trim()||body.note.length>1000||body.note.includes("\0"))
      throw reject(400,"Revision, Faktenprüfung, Kontextprüfung und Begründung erforderlich");
    res.status(201).json(await repository.recordReview({...key,actor,score:body.score,revision:body.revision,
      factsValid:body.factsValid,contextValid:body.contextValid,note:body.note.trim()}));
  },{write:true}));
  router.get("/runs/:id/comparison",handle(async({req,res})=>{
    const {id}=req.params;
    if(!uuid.test(id))throw reject(400,"Ungültige Lauf-ID");
    const run=await repository.load(id);
    if(!run)throw reject(404,"Benchmarklauf nicht vorhanden");
    if(!["completed","paused","aborted","failed"].includes(run.status))throw reject(409,"Lauf nicht auswertbar");
    if(!Array.isArray(run.plan)||run.plan.length>10000)throw reject(413,"Ergebnisvergleich überschreitet das Limit");
    const rows=await repository.comparisonRows(id);
    res.json({runId:id,status:run.status,groups:compareRun(run,rows)});
  }));
  router.get("/runs/:id/export/:format",handle(async({req,res})=>{
    const {id,format}=req.params;
    if(!uuid.test(id)||!["json","csv","pdf"].includes(format))throw reject(400,"Ungültiger Export");
    const run=await repository.runSummary(id);
    if(!run)throw reject(404,"Benchmarklauf nicht vorhanden");
    if(run.status==="running")throw reject(409,"Benchmarklauf läuft");
    if(run.nextIndex>10000)throw reject(413,"Ergebnisexport überschreitet das Limit");
    // Avoid loading raw responses and growing replay histories for exports.
    const stored=await repository.comparisonRows(id);
    if(stored.length>10000)throw reject(413,"Ergebnisexport überschreitet das Limit");
    if(stored.length!==run.nextIndex||stored.some((row,index)=>row?.case_index!==index||!row.result)||
       run.nextIndex>run.total||(run.status==="completed"&&run.nextIndex!==run.total))
      throw reject(409,"Ergebnisse und gespeicherter Fortschritt stimmen nicht überein");
    const rows=stored.map(row=>row.result);
    const meta={runId:id,catalogVersion:run.catalog_version,status:run.status,nextIndex:run.nextIndex,total:run.total};
    // Generate before setting download headers so validation errors remain
    // normal JSON error responses, not corrupt attachments.
    const data=format==="pdf"?await exportPdf(rows,meta):
      format==="csv"?exportCsv(rows):exportJson(rows,{...meta,run:describeRunFile(await repository.load(id))});
    res.set("Content-Disposition","attachment; filename=ki-benchmark-"+id+"."+format);
    res.type(format==="pdf"?"application/pdf":format==="csv"?"text/csv":"application/json").send(data);
  }));
  return router;
}
