import {loadExerciseCases} from "./longExercise.mjs";
// Build and persist an administrator-selected run from authoritative ESAS
// configuration and installed Ollama models. Planning is read-only except
// for the optional Core queue entry; it does not acquire a lease or load a
// model. Execution remains the separate, exclusively guarded manager path.
import {randomUUID} from "node:crypto";
import {normalizeTaskConfig,selectTaskConfig,resolveLlmServerUrl} from "../../server/utils/llmTaskConfig.mjs";
import {buildModelRequestOptions} from "../../chatbot/server/model_request.js";
import {isScanBenchmarkField} from "../../server/services/scan/scanAi.mjs";
import {CATALOG_VERSION,standardCases,catalogCoverage} from "./catalog.mjs";
import {candidateProfiles,taskConfigurationFingerprint} from "./profiles.mjs";
import {verifyReviewedOcrFixture,verifyReviewedOcrReference} from "./ocrFixtures.mjs";
import {buildExecutionPlan} from "./runner.mjs";
import {createOllamaAdapter,isRemoteOllamaModel,assertBenchmarkModelCapabilities} from "./ollama.mjs";

const tasks=["start","operations","chat","situation-question","analysis","summarization","scan","rag"];
const dimensions=new Set(["temperature","contexts","gpuLayers","maxTokens","topP","topK","repeatPenalty","thinking","baselineThink"]);
const bad=message=>Object.assign(Error(message),{status:400});
const conflict=message=>Object.assign(Error(message),{status:409});
const digest=/^[a-f0-9]{64}$/i;
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const text=value=>typeof value==="string"&&value.trim().length>0;
import {modelKey,inventoryId} from "./modelInventory.mjs";
const plain=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);
const requireUnique=(values,message)=>{if(new Set(values).size!==values.length)throw bad(message);};
const requiredByTask=Object.fromEntries(catalogCoverage().map(row=>[row.task,row.required]));
const MAX_PLAN_BYTES=32*1024*1024;

export function createConfiguredRunPlanner({repository,authorize,loadConfiguration,localBaseUrl,
  executionTasks,experimentalOnly=false,standardSimulationOnly=false,loadSummaryOverrides,loadEmbeddingConfig,loadStandardScans,loadLongCases=loadExerciseCases,
  createClient=baseUrl=>createOllamaAdapter({baseUrl}),seed=12345,numBatch=512}){
  if(typeof repository?.create!=="function"||typeof repository?.settings!=="function"||
    typeof repository?.listCustomCases!=="function"||typeof authorize!=="function"||
    typeof loadConfiguration!=="function"||!text(localBaseUrl)||!Array.isArray(executionTasks)||
    executionTasks.some(task=>!tasks.includes(task))||!Number.isSafeInteger(seed)||seed<0||
    !Number.isSafeInteger(numBatch)||numBatch<1)
    throw TypeError("Benchmark-Laufplanung nicht vollständig konfiguriert");
  const executable=new Set(executionTasks);
  async function requireEnabledAdmin(actor){
    if(!text(actor)||await authorize(actor)!==true)throw Object.assign(Error("Administratorrechte erforderlich"),{status:403});
    if((await repository.settings())?.enabled!==true)throw conflict("Benchmark-Modul nicht aktiviert");
  }
  async function prepare({actor,request,signal}){
    await requireEnabledAdmin(actor);
    signal?.throwIfAborted();
    if(!plain(request)||Object.keys(request).some(key=>!["tasks","mode","repetitions","candidates","customCaseIds","includeStandard","profileChoices"].includes(key)))
      throw bad("Ungültige Benchmark-Laufanfrage");
    const {tasks:selectedTasks,mode="full",repetitions=1,candidates=[],customCaseIds=[],includeStandard=true,profileChoices}=request;
    if(!Array.isArray(selectedTasks)||!selectedTasks.length||selectedTasks.some(task=>!tasks.includes(task))||
      !["quick","full","long"].includes(mode)||!Number.isSafeInteger(repetitions)||repetitions<1||repetitions>100||
      typeof includeStandard!=="boolean"||!Array.isArray(candidates)||candidates.length>32||
      !Array.isArray(customCaseIds)||customCaseIds.length>500||customCaseIds.some(id=>typeof id!=="string"||!uuid.test(id)))
      throw bad("Ungültige Auswahl für Benchmarklauf");
    requireUnique(selectedTasks,"Doppelte Aufgabenart");
    requireUnique(customCaseIds,"Doppelte eigene Testfall-ID");
    if(selectedTasks.some(task=>!executable.has(task)))throw conflict("Produktiver Ausführungspfad für ausgewählte Aufgabenart fehlt");
    if(experimentalOnly&&(mode!=="full"||selectedTasks.length!==1||selectedTasks[0]!=="operations"||!includeStandard||customCaseIds.length))
      throw conflict("ScenarioPack benötigt die vollständige getrennte Prüfgruppe");
    if(mode==="long"&&(selectedTasks.length!==1||selectedTasks[0]!=="operations"||
      customCaseIds.length||!includeStandard||typeof loadLongCases!=="function"))
      throw conflict("Langzeittest benötigt eine bereitgestellte zusammenhängende Simulationsfolge");
    if(profileChoices!==undefined&&(!plain(profileChoices)||Object.keys(profileChoices).some(key=>!dimensions.has(key))||
      selectedTasks.length!==1||["scan","rag"].includes(selectedTasks[0])))
      throw bad("Parameteroptimierung benötigt genau eine generative Aufgabenart");
    for(const entry of candidates){
      if(!plain(entry)||Object.keys(entry).some(key=>!["task","serverId","name","inventoryId"].includes(key))||
        (entry.inventoryId!==undefined&&(typeof entry.inventoryId!=="string"||!digest.test(entry.inventoryId)))||!selectedTasks.includes(entry.task)||!text(entry.serverId)||!text(entry.name)||entry.name.length>200)
        throw bad("Modellauswahl benötigt Aufgabenart, konfigurierte Server-ID und installierten Modellnamen");
    }

    // Standard cases remain immutable; custom cases are selected by enabled
    // immutable revision. Never silently replace a missing mandatory corpus.
    let cases=[];
    if(mode==="long"){
      cases=await loadLongCases({signal});
      if(!Array.isArray(cases)||cases.length<100||cases.some(f=>f?.task!=="operations"||!text(f.version)))
        throw conflict("Keine vollständige versionierte Langzeittestfolge verfügbar");
    }else if(includeStandard){
      cases=standardCases.filter(f=>selectedTasks.includes(f.task));
      if(selectedTasks.includes("scan")){
        if(typeof loadStandardScans!=="function")throw conflict("Freigegebener Standard-Scanbestand fehlt");
        const scans=await loadStandardScans({signal});
        if(!Array.isArray(scans))throw conflict("Freigegebener Standard-Scanbestand fehlt");
        for(const entry of scans){
          verifyReviewedOcrFixture(entry.fixture,entry.image);
          if(entry.fixture.version!==CATALOG_VERSION)throw conflict("Standard-Scanrevision stimmt nicht mit Katalog überein");
          cases.push(entry.fixture);
        }
      }
      for(const task of selectedTasks){
        if(cases.filter(f=>f.task===task).length<requiredByTask[task])
          throw conflict("Standardtestkatalog für "+task+" unvollständig");
      }
    }
    if(experimentalOnly){
      cases=cases.filter(f=>f.context?.phase==="experimental");
      if(cases.length<21)throw conflict("ScenarioPack unvollständig");
    }
    // Single standard start/step cases exclude the separate ScenarioPack group.
    if(standardSimulationOnly)cases=cases.filter(f=>f.context?.phase!=="experimental");
    if(customCaseIds.length){
      const rows=await repository.listCustomCases();
      const indexed=new Map(rows.map(row=>[row.id,row]));
      for(const id of customCaseIds){
        const row=indexed.get(id),fixture=row?.definition;
        if(row?.enabled!==true||fixture?.id!==id||!selectedTasks.includes(fixture.task)||!text(fixture.version)||!fixture.version.startsWith("custom-"))
          throw conflict("Eigener Testfall fehlt, ist deaktiviert oder passt nicht zur Aufgabe");
        cases.push(fixture);
      }
    }
    const scanHashes=new Set();
    for(const fixture of cases.filter(f=>f.task==="scan")){
      const {imageSha256}=verifyReviewedOcrReference(fixture);
      if(fixture.context?.scanFormat!=="field-crop"||!isScanBenchmarkField(fixture.context?.fieldKey))
        throw conflict("Produktiver Scanpfad benötigt einen gültigen Feld-Ausschnitt");
      if(scanHashes.has(imageSha256))throw conflict("Doppelte Scan-Referenz im Lauf");
      scanHashes.add(imageSha256);
    }
    for(const task of selectedTasks){
      const count=cases.filter(f=>f.task===task).length;
      if(count<(mode==="quick"?5:1))throw conflict("Zu wenige ausgewählte Testfälle für "+task);
    }

    // Authoritative config snapshot; callers cannot supply URLs, digests,
    // prompts, arbitrary profiles or a substitute production baseline.
    const config=normalizeTaskConfig(await loadConfiguration());
    const servers=new Set(["local",...config.servers.map(server=>server.id)]);
    const clients=new Map(),initialInventories=new Map(),descriptions=new Map();
    const seenSelections=new Set(),variants=[];
    async function inventory(serverId){
      if(!servers.has(serverId))throw bad("Unbekannter konfigurierter Ollama-Server");
      if(!clients.has(serverId)){
        const url=serverId==="local"?localBaseUrl:resolveLlmServerUrl(config,serverId);
        if(!url)throw conflict("Konfigurierter Ollama-Server nicht verfügbar");
        const client=createClient(url);
        if(typeof client?.inventory!=="function"||typeof client?.describeModel!=="function"||!digest.test(client.serverFingerprint??""))
          throw conflict("Modellinventar nicht vollständig konfiguriert");
        clients.set(serverId,client);
        initialInventories.set(serverId,await client.inventory(signal));
      }
      const result=initialInventories.get(serverId);
      if(!text(result?.version)||!Array.isArray(result.models)||result.models.some(model=>!text(model?.name)||!text(model.digest)))
        throw conflict("Ollama-Modellinventar nicht verfügbar");
      return result;
    }
    for(const task of selectedTasks){
      signal?.throwIfAborted();
      const taskConfig=selectTaskConfig(config,task);
      let baselineName=taskConfig.model,baselineServer=taskConfig.server,timeout=taskConfig.timeout;
      let overrides={},configOverrides=null;
      if(task==="summarization"){
        if(typeof loadSummaryOverrides!=="function")throw conflict("Produktive Zusammenfassungsparameter fehlen");
        const summary=await loadSummaryOverrides();
        if(!plain(summary))throw conflict("Produktive Zusammenfassungsparameter fehlen");
        if(summary.temperature!=null&&(!Number.isFinite(summary.temperature)||summary.temperature<0)||
          summary.maxTokens!=null&&(!Number.isSafeInteger(summary.maxTokens)||summary.maxTokens<1))
          throw conflict("Ungültige produktive Zusammenfassungsparameter");
        overrides={temperature:summary.temperature,maxTokens:summary.maxTokens};
        configOverrides={model:summary.model,temperature:summary.temperature,maxTokens:summary.maxTokens,timeout:summary.timeout};
        baselineName=summary.model||baselineName;timeout=summary.timeout??timeout;
      }else if(task==="rag"){
        if(typeof loadEmbeddingConfig!=="function")throw conflict("Produktive Embedding-Konfiguration fehlt");
        const embedding=await loadEmbeddingConfig();
        baselineName=embedding?.model;baselineServer=config.embedding.server;timeout=embedding?.timeout??timeout;
        configOverrides=embedding;
      }
      if(!text(baselineName)||!text(baselineServer)||!Number.isSafeInteger(timeout)||timeout<1||timeout>3600000||
        !Number.isSafeInteger(taskConfig.numCtx)||taskConfig.numCtx<1||!Number.isSafeInteger(taskConfig.maxTokens)||taskConfig.maxTokens<1)
        throw conflict("Produktive Modellkonfiguration für "+task+" unvollständig");
      const selections=[{task,serverId:baselineServer,name:baselineName},...candidates.filter(entry=>entry.task===task)];
      const effectiveOptions=buildModelRequestOptions(taskConfig,{...overrides,seed},numBatch);
      for(const selection of selections){
        signal?.throwIfAborted();
        const inv=await inventory(selection.serverId);
        const matches=inv.models.filter(model=>modelKey(model.name)===modelKey(selection.name));
        if(matches.length!==1)throw conflict("Installiertes Modell nicht eindeutig verfügbar: "+selection.name);
        const installed=matches[0];
        if(!digest.test(installed.digest))throw conflict("Installierter Modell-Digest nicht bestätigt");
        if(isRemoteOllamaModel(installed.name,installed))throw conflict("Remote-Ollama-Modell nicht zugelassen");
        const key=JSON.stringify([selection.serverId,installed.name,installed.digest]);
        if(selection.inventoryId!==undefined&&selection.inventoryId!==inventoryId(clients.get(selection.serverId),inv.version,installed))
          throw conflict("Installiertes Modell oder Server geändert. Modellliste aktualisieren.");
        const taskKey=JSON.stringify([task,key]);
        if(seenSelections.has(taskKey))continue; // same explicitly selected baseline, never duplicate measurement
        seenSelections.add(taskKey);
        const client=clients.get(selection.serverId);
        if(!descriptions.has(key))descriptions.set(key,await client.describeModel(installed.name,signal));
        const details=descriptions.get(key);
        try{assertBenchmarkModelCapabilities(task,details);}
        catch(error){throw conflict(error.message+": "+installed.name);}
        const model={name:installed.name,serverId:selection.serverId,digest:installed.digest,serverFingerprint:client.serverFingerprint,
          ollamaVersion:inv.version,timeoutMs:timeout,tasks:[task],baseline:selection===selections[0],
          taskConfigId:taskConfigurationFingerprint(task,taskConfig,configOverrides)};
        if(["scan","rag"].includes(task)){
          // Scan/retrieval have independent options; no false chat profile.
          variants.push(model);
        }else{
          // Match applyThink in the production chatbot. A client cannot
          // select a different setting and mark it as the reference.
          const baselineThink=taskConfig.think===true&&details.capabilities.includes("thinking");
          if(profileChoices?.baselineThink!==undefined&&profileChoices.baselineThink!==baselineThink)
            throw bad("Thinking-Modus der produktiven Basis darf nicht überschrieben werden");
          const choices={...(profileChoices??{temperature:[],contexts:[]}),baselineThink};
          for(const profile of candidateProfiles(task,effectiveOptions,choices)){
            try{assertBenchmarkModelCapabilities(task,details,profile.think);}
            catch(error){throw conflict(error.message+": "+installed.name);}
            variants.push({...model,profile});
          }
        }
        if(variants.length>128)throw conflict("Zu viele Modell-/Profilvarianten");
      }
    }

    // Check the installed identities again after /api/show before storing a
    // run. Execution must independently recheck the same identity and lease.
    for(const [serverId,client] of clients){
      const before=initialInventories.get(serverId),after=await client.inventory(signal);
      if(after.version!==before.version||!Array.isArray(after.models)||variants.filter(v=>v.serverId===serverId).some(model=>{
        const match=after.models.filter(value=>value.name===model.name);
        return match.length!==1||match[0].digest!==model.digest;
      }))throw conflict("Ollama-Modellinventar während Planung geändert");
    }
    // Bound serialized plan before the runner copies fixtures per repetition.
    const selectedCounts=new Map(),selectedSizes=new Map();
    for(const fixture of cases){
      const count=selectedCounts.get(fixture.task)??0;
      if(mode==="quick"&&count>=10)continue;
      selectedCounts.set(fixture.task,count+1);
      const {image,...reference}=fixture;
      selectedSizes.set(fixture.task,(selectedSizes.get(fixture.task)??0)+Buffer.byteLength(JSON.stringify(reference)));
    }
    let bytes=0;
    for(const model of variants)for(const task of model.tasks)
      bytes+=repetitions*((selectedSizes.get(task)??0)+(selectedCounts.get(task)??0)*(Buffer.byteLength(JSON.stringify(model))+256));
    if(bytes>MAX_PLAN_BYTES)throw conflict("Benchmark-Testplan überschreitet 32 MiB");
    const plan=buildExecutionPlan({cases,models:variants,mode,repetitions});
    if(Buffer.byteLength(JSON.stringify(plan))>MAX_PLAN_BYTES)throw conflict("Benchmark-Testplan überschreitet 32 MiB");
    await requireEnabledAdmin(actor);signal?.throwIfAborted();
    const id=randomUUID();
    await repository.create({id,plan,catalogVersion:CATALOG_VERSION,actor});
    return {runId:id,status:"queued",total:plan.length,catalogVersion:CATALOG_VERSION};
  }
  return Object.freeze({prepare});
}
