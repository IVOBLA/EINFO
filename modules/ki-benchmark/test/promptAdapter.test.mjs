import test from "node:test";
import assert from "node:assert/strict";
import {createProductionPromptPreparer,createCoreSequenceProvider} from "../promptAdapter.mjs";
import {buildSimulationRequest,buildModelRequestOptions} from "../../../chatbot/server/model_request.js";
import {simulationFormat} from "../../../chatbot/server/simulation_contract.js";
import {candidateProfiles} from "../profiles.mjs";

const lease={assertExclusive:async()=>{}},model={name:"test",digest:"sha",serverId:"local"};
function setup({context,templates={start:"v1",chat:"v2"}}={}){
  const events=[];let loads=0;
  let loaded=templates;
  const calls=(name,result)=>async(...args)=>{events.push({name,args});return result};
  const builders={
    buildStartPrompts:calls("start",{systemPrompt:"start system",userPrompt:"start user"}),
    buildSystemPrompt:calls("ops-system","ops system"),buildUserPrompt:calls("ops-user","ops user"),
    buildSystemPromptChat:calls("chat-system","chat system"),buildUserPromptChat:calls("chat-user","chat user")
  };
  const task={temperature:.1,numCtx:4096,maxTokens:100,topP:.9,topK:40,repeatPenalty:1.1};
  const prepare=createProductionPromptPreparer({promptBuilders:builders,loadTemplates:async()=>{loads++;return loaded;},
    loadTaskConfig:async()=>task,resolveContext:async()=>context,seed:77,numBatch:256});
  return {prepare,events,task,get loads(){return loads;},replaceTemplates:value=>{loaded=value;}};
}
test("start uses existing prompt builder, shared exact contract and deterministic baseline without changing config",async()=>{
  const context={roles:{active:["S2"]},scenario:{title:"Echte Testlage"}};
  const f=setup({context}),fixture={task:"start",context:{phase:"start"}};
  const result=await f.prepare({fixture,model,lease});
  assert.deepEqual(result.messages,buildSimulationRequest("start system","start user","start",["S2"]).messages);
  assert.deepEqual(result.format,simulationFormat("start",{activeRoles:["S2"]}));
  assert.deepEqual(result.options,buildModelRequestOptions(f.task,{seed:77},256));
  assert.equal(f.task.seed,undefined);assert.equal(f.events[0].args[0].allowScenarioFallback,false);
  assert.equal(f.events[0].args[0].scenario,context.scenario);
  assert.equal(f.events[0].args[0].snapshot.experimental,false);
  f.replaceTemplates({start:"modified"});
  const repeat=await f.prepare({fixture,model,lease});
  assert.equal(f.loads,1);assert.equal(repeat.promptVersion,result.promptVersion);
  assert.equal(f.events[1].args[0].snapshot.templates.start,"v1");
});
test("operations uses the real shared contract, case context and explicit experimental template choice",async()=>{
  const ctx={llmInput:{firstStep:false,roles:{active:["S3"]}},compressedBoard:null,compressedAufgaben:"A",compressedProtokoll:"P",knowledgeContext:"K",disasterContext:"D",learnedResponses:"L",memorySnippets:[],applicationContext:{scope:{id:"scope"},context:{stepId:"step"}}};
  const f=setup({context:ctx});
  const result=await f.prepare({fixture:{task:"operations",context:{phase:"experimental"}},model,lease});
  assert.deepEqual(result.format,simulationFormat("experimental",{activeRoles:["S3"]}));
  assert.equal(f.events[0].args[0].experimental,true);
  assert.equal(f.events[1].args[0].compressedBoard,null);
  assert.deepEqual(result.applicationContext,ctx.applicationContext);
});
test("chat reuses real history message composition and refuses unavailable production paths",async()=>{
  const f=setup({context:{question:"Lage?",knowledgeContext:"K",disasterContext:"D",learnedResponses:"L",history:[{question:"Vorher",answer:"Antwort"}]}});
  const result=await f.prepare({fixture:{task:"chat"},model,lease});
  assert.deepEqual(result.messages.map(m=>m.role),["system","user","assistant","user"]);
  assert.equal(result.messages[1].content,"Vorher");
  assert.equal(f.events[1].args[0],"Lage?");
  for(const task of ["scan"])await assert.rejects(f.prepare({fixture:{task},model,lease}),/Promptpfad/);
  await assert.rejects(f.prepare({fixture:{task:"summarization"},model,lease}),/Zusammenfassungspfad/);
  const missing=setup({context:{}});await assert.rejects(missing.prepare({fixture:{task:"operations"},model,lease}),/Operationskontext/);
});

test("summarization reuses current production formatting, templates and overrides on isolated snapshot",async()=>{
  const [{buildSummarizationPromptData},promptBuilders,{readFile}]=await Promise.all([
    import("../../../chatbot/server/disaster_context.js"),import("../../../chatbot/server/prompts.js"),import("node:fs/promises")]);
  const templates=JSON.parse(await readFile(new URL("../../../server/db/seeds/prompt-templates.json",import.meta.url),"utf8"));
  const asOfMs=Date.UTC(2026,11,11,10,0);
  const summaryInput={
    board:[{column:"in-bearbeitung",type:"Hochwasser",location:"Testort",content:"2 Personen eingeschlossen",timestamp:asOfMs-30*60000,personnel:7},
      {column:"erledigt",type:"Abgeschlossen",location:"Anderer Testort",content:"Bereits erledigt"}],
    protokoll:[{infoTyp:"Lagemeldung",datum:"11.12.2026",zeit:"09:30",information:"13 Personen evakuiert",massnahmen:[{massnahme:"Unterkunft geklärt"}]}],
    aufgaben:[{status:"offen",_role:"S1",title:"Ablöse koordinieren"},{status:"erledigt",_role:"S3",title:"Nicht erneut vorschlagen"}]
  };
  const ctx={summaryInput,asOfMs};
  const task={numCtx:4096,maxTokens:100,temperature:.1};
  const overrides={temperature:0,maxTokens:300,model:"productive-model"};
  const prepare=createProductionPromptPreparer({promptBuilders,loadTemplates:async()=>templates,loadTaskConfig:async()=>task,
    resolveContext:async()=>ctx,buildSummaryData:buildSummarizationPromptData,loadSummaryOverrides:async()=>overrides,seed:77,numBatch:256});
  const args={fixture:{task:"summarization"},model,lease};
  const first=await prepare(args);
  const data=buildSummarizationPromptData(summaryInput,asOfMs);
  const expected=await promptBuilders.buildSummarizationPrompts(data,{templates,experimental:false});
  assert.deepEqual(first.messages,[{role:"system",content:expected.systemPrompt},{role:"user",content:expected.userPrompt}]);
  assert.match(first.messages[1].content,/30 Min/);
  assert.match(first.messages[1].content,/13 Personen evakuiert/);
  // Open tasks only as a number per role: the summary reaches all roles.
  assert.match(first.messages[1].content,/S1: 1 offen/);
  assert.doesNotMatch(first.messages[1].content,/Ablöse koordinieren|Nicht erneut vorschlagen|Anderer Testort/);
  assert.equal(first.options.temperature,0);assert.equal(first.options.num_predict,300);assert.equal(first.options.seed,77);
  assert.equal(first.format,undefined);assert.equal(task.maxTokens,100);assert.equal(model.name,"test");
  assert.deepEqual(await prepare(args),first);
  ctx.asOfMs=undefined;
  await assert.rejects(prepare(args),/Fallzeitpunkt/);
  ctx.asOfMs=asOfMs;ctx.summaryInput={board:[]};
  await assert.rejects(prepare(args),/Zusammenfassungskontext/);
  ctx.summaryInput=summaryInput;overrides.maxTokens=0;
  await assert.rejects(prepare(args),/Zusammenfassungsparameter/);
});

test("generative situation questions share the real role descriptions, evidence rule, context cap and history",async()=>{
  const [promptBuilders,{readFile}]=await Promise.all([
    import("../../../chatbot/server/prompts.js"),import("node:fs/promises")]);
  const templates=JSON.parse(await readFile(new URL("../../../server/db/seeds/prompt-templates.json",import.meta.url),"utf8"));
  const ctx={route:"generative",role:"s2",question:"Ist Entwarnung möglich?",disasterSummary:"Wetterdaten fehlen",
    ragContext:"Bestätigte Quelle: Pegel unbekannt. NICHT ÜBERNOMMEN",history:[{question:"Was ist bekannt?",answer:"Unbestätigt"}]};
  const task={numCtx:4096,maxTokens:100,temperature:.1,rag:{totalMaxChars:34}};
  const prepare=createProductionPromptPreparer({promptBuilders,loadTemplates:async()=>templates,
    loadTaskConfig:async()=>task,resolveContext:async()=>ctx,seed:77,numBatch:256});
  const args={fixture:{task:"situation-question"},model,lease};
  const first=await prepare(args);
  const expected=promptBuilders.fillTemplate(
    promptBuilders.resolvePromptTemplate(templates,"situation_question_system.txt",false),{
      role:"S2",roleDescription:promptBuilders.ROLE_DESCRIPTIONS.S2,operationalData:ctx.disasterSummary,
      ragContext:ctx.ragContext.slice(0,34)+"\n... (gekürzt)"
    })+"\n\nBei Fragen nach Maßnahmen gilt: "+promptBuilders.ACTION_EVIDENCE_RULE;
  assert.ok(first.messages[0].content.startsWith(expected));
  assert.match(first.messages[0].content,/Fehlende Daten sind keine Entwarnung/);
  assert.match(first.messages[0].content,/Stabsstelle 2 - Lage/);
  assert.doesNotMatch(first.messages[0].content,/NICHT ÜBERNOMMEN/);
  assert.match(first.messages[0].content,/Frühere Antworten sind keine verifizierten Quellen/);
  assert.deepEqual(first.messages.slice(1),[{role:"user",content:"Was ist bekannt?"},{role:"assistant",content:"Unbestätigt"},{role:"user",content:ctx.question}]);
  assert.equal(first.format,undefined);
  assert.equal(first.options.seed,77);
  assert.deepEqual(await prepare(args),first);
  ctx.route="geo_count";
  await assert.rejects(prepare(args),/Situationsfragekontext/);
  ctx.route=undefined;
  await assert.rejects(prepare(args),/Situationsfragekontext/);
  ctx.route="generative";ctx.role="S9";
  await assert.rejects(prepare(args),/Situationsfragekontext/);
  ctx.role="S2";ctx.ragContext=undefined;
  await assert.rejects(prepare(args),/Situationsfragekontext/);
  ctx.ragContext="";task.rag.totalMaxChars=-1;
  await assert.rejects(prepare(args),/RAG-Kontextlimit/);
});

test("analysis uses the production shared and isolated role prompt, evidence summary and JSON format",async()=>{
  const [promptBuilders,{readFile}]=await Promise.all([
    import("../../../chatbot/server/prompts.js"),import("node:fs/promises")]);
  const templates=JSON.parse(await readFile(new URL("../../../server/db/seeds/prompt-templates.json",import.meta.url),"utf8"));
  const roles=Object.keys(promptBuilders.ROLE_DESCRIPTIONS);
  const ctx={analysisScope:"shared",roles:[...roles],disasterSummary:"Testlage: Hochwasser",weatherBrief:"Wetterwarnung im Bereich",
    pegelBrief:"Pegel steigt im Bereich",excludeContext:"Ablöse bereits koordiniert",ragContext:"Gemeinsame Quelle"};
  const task={numCtx:4096,maxTokens:100,temperature:.1};
  const prepare=createProductionPromptPreparer({promptBuilders,loadTemplates:async()=>templates,
    loadTaskConfig:async()=>task,resolveContext:async()=>ctx,seed:77,numBatch:256});
  const args={fixture:{task:"analysis"},model,lease};
  const evidence=promptBuilders.ACTION_EVIDENCE_RULE;
  const summary=ctx.disasterSummary+"\n\n"+ctx.weatherBrief+"\n\n"+ctx.pegelBrief+"\n\n"+evidence;
  const expected=(isolated)=>[
    {role:"system",content:promptBuilders.fillTemplate(
      promptBuilders.resolvePromptTemplate(templates,"situation_analysis_system.txt",false),
      {rolesDescription:ctx.roles.map(role=>`- ${role}: ${promptBuilders.ROLE_DESCRIPTIONS[role]}`).join("\n")})
      +"\n\n"+(isolated?"VERBINDLICHE VORRANGREGEL: ":"VERBINDLICHE VORRANGREGEL (überschreibt Mindestanzahlen und Beispielvorgaben): ")+evidence},
    {role:"user",content:promptBuilders.fillTemplate(
      promptBuilders.resolvePromptTemplate(templates,"situation_analysis_user.txt",false),
      {disasterSummary:summary,excludeContext:ctx.excludeContext,ragContext:ctx.ragContext})}
  ];
  const first=await prepare(args);
  assert.deepEqual(first.messages,expected(false));assert.equal(first.format,"json");assert.equal(first.options.seed,77);
  assert.match(first.messages[1].content,/Pegel steigt im Bereich/);
  assert.match(first.messages[1].content,/Ablöse bereits koordiniert/);
  ctx.roles=["S2"];
  await assert.rejects(prepare(args),/Analysekontext/);
  ctx.analysisScope="isolated";ctx.ragContext="Rollenwissen S2";
  const isolated=await prepare(args);assert.deepEqual(isolated.messages,expected(true));assert.equal(isolated.format,"json");
  assert.doesNotMatch(first.messages[1].content,/Rollenwissen S2/);
  ctx.roles=["S2","S3"];await assert.rejects(prepare(args),/Analysekontext/);
  ctx.roles=["S9"];await assert.rejects(prepare(args),/Analysekontext/);
  ctx.roles=["S2"];ctx.pegelBrief=undefined;await assert.rejects(prepare(args),/Analysekontext/);
});

test("selected profile changes only generation options and uses its context budget, rejecting baseline drift",async()=>{
  const history=[{question:"Q".repeat(200),answer:"A".repeat(200)}];
  const f=setup({context:{question:"Lage?",knowledgeContext:"K",disasterContext:"D",learnedResponses:"L",history}});
  const baseline=buildModelRequestOptions(f.task,{seed:77},256);
  const [base,small,thinking]=candidateProfiles("chat",baseline,{temperature:[],contexts:[128],baselineThink:false,thinking:[true]});
  const prepare=profile=>f.prepare({fixture:{task:"chat"},model:{...model,profile},lease});
  const full=await prepare(base);
  const compact=await prepare(small);
  assert.equal(full.options.num_ctx,4096);assert.equal(compact.options.num_ctx,128);
  assert.equal(full.messages[1].content.length,200);assert.equal(compact.messages[1].content.length,64);
  assert.equal(compact.messages[2].content.length,64);
  assert.equal(compact.options.seed,77);assert.equal(compact.think,false);
  assert.equal((await prepare(thinking)).think,true);
  assert.equal(f.task.numCtx,4096);
  f.task.numCtx=8192;
  await assert.rejects(prepare(small),/seit der Planung geändert/);
});

test("Core sequence provider binds persistent state to run, scope, step, and confirmed proof",async()=>{
  const scope={id:"test-scope",generation:null},runLease={...lease,operationId:"run-1"};
  const initialDigest="a".repeat(64),state0="b".repeat(64),state1="c".repeat(64);
  const seen=[];
  const snap=(history)=>({scope,validationContext:{activeRoles:[],incidentIds:history.length?["created"]:[],protocolNumbers:history.length?[17]:[],taskIds:[]}});
  const probe=Object.assign(async()=>assert.fail("single path"),{
    captureSequence:async({history,baselineDigest})=>{
      seen.push({history,baselineDigest});return {rollbackVerified:true,snapshot:snap(history),baselineDigest:initialDigest,stateDigest:history.length?state1:state0,base:{version:"leer-2026-12-21.1",digest:"f".repeat(64)}};
    },
    applySequence:async({scope,expectedStateDigest,stepId,capturedAt})=>{
      assert.equal(scope.id,"test-scope");assert.equal(expectedStateDigest,state0);
      const acceptedStep={stepId,capturedAt,activeRoles:[],stateDigest:state1,raw:"{\"operations\":{}}"};
      return {applicationVerified:true,rollbackVerified:true,acceptedStep,snapshot:snap([acceptedStep]),baselineDigest:initialDigest,stateDigest:state1,base:{version:"leer-2026-12-21.1",digest:"f".repeat(64)}};
    }
  });
  const provider=createCoreSequenceProvider({probe,resolveScope:async()=>scope,
    resolveStepTime:async({item})=>Date.UTC(2026,11,20,10,item.sequence.step),
    preparePrompt:async({coreSnapshot})=>({messages:[{role:"system",content:JSON.stringify(coreSnapshot.validationContext)}],options:{temperature:.02},promptVersion:"p",profileId:"p"})
  });
  const item=step=>({index:step,sequence:{startIndex:0,step,total:100},fixture:{task:"operations",context:{phase:"operations"}}});
  const p=await provider.prepareSequenceCase({item:item(0),fixture:item(0).fixture,model,lease:runLease,previousContext:null});
  const proof=await provider.applySimulationProbe({...p.applicationContext,phase:"operations",raw:"test",lease:runLease});
  const next=await provider.advanceSequenceContext({item:item(0),context:p.sequenceContext,proof,lease:runLease});
  const second=await provider.prepareSequenceCase({item:item(1),fixture:item(1).fixture,model,lease:runLease,previousContext:next});
  assert.deepEqual(second.validationContext.incidentIds,["created"]);
  assert.deepEqual(second.validationContext.protocolNumbers,[17]);
  assert.match(second.messages[0].content,/created/);
  assert.deepEqual(seen[1].history,[proof.acceptedStep]);
  assert.equal(second.applicationContext.sequence.expectedStateDigest,state1);
  await assert.rejects(provider.prepareSequenceCase({item:item(1),fixture:item(1).fixture,model,lease:{...runLease,operationId:"different"},previousContext:next}),/passt nicht/);
  await assert.rejects(provider.advanceSequenceContext({item:item(0),context:p.sequenceContext,proof:{...proof,rollbackVerified:false},lease:runLease}),/nicht bestätigt/);
  await assert.rejects(provider.prepareSequenceCase({item:item(1),fixture:item(1).fixture,model,lease:runLease,previousContext:{...next,stateDigest:"d".repeat(64)}}),/nicht bestätigt/);
  // The fictional starting state is part of the persistent sequence identity.
  assert.deepEqual(p.fictionalBase,{version:"leer-2026-12-21.1",digest:"f".repeat(64)});
  await assert.rejects(provider.advanceSequenceContext({item:item(0),context:p.sequenceContext,proof:{...proof,base:{...proof.base,digest:"e".repeat(64)}},lease:runLease}),/nicht bestätigt/);
  await assert.rejects(provider.prepareSequenceCase({item:item(1),fixture:item(1).fixture,model,lease:runLease,previousContext:{...next,base:{...next.base,version:"leer-alt"}}}),/Ausgangszustand/);
});

test("new comparison sequence uses original baseline without replaying another model history",async()=>{
  const scope={id:"test-scope",generation:null},runLease={...lease,operationId:"run-1"};
  const expected="a".repeat(64),state="b".repeat(64),calls=[];
  let baseline=expected;
  const probe=Object.assign(async()=>assert.fail("single path"),{
    captureSequence:async args=>{calls.push(args);return {rollbackVerified:true,snapshot:{scope,validationContext:{activeRoles:[],incidentIds:[],protocolNumbers:[],taskIds:[]}},baselineDigest:baseline,stateDigest:state,base:{version:"leer-2026-12-21.1",digest:"f".repeat(64)}};},
    applySequence:async()=>assert.fail("no apply")
  });
  const provider=createCoreSequenceProvider({probe,resolveScope:async()=>scope,resolveStepTime:async()=>Date.UTC(2026,11,20),
    preparePrompt:async()=>({messages:[{role:"system",content:"test"}]})});
  const fixture={task:"operations",context:{phase:"operations"}},item={index:100,sequence:{startIndex:100,step:0,total:100},fixture};
  const referenceContext={version:1,runId:"run-1",startIndex:0,lastPreparedStep:0,scope,baselineDigest:expected,stateDigest:state,history:[{private:"previous-model"}],base:{version:"leer-2026-12-21.1",digest:"f".repeat(64)}};
  const args={item,fixture,model,lease:runLease,previousContext:null,referenceContext};
  const prepared=await provider.prepareSequenceCase(args);
  assert.deepEqual(calls[0].history,[]);assert.equal(calls[0].baselineDigest,expected);
  assert.deepEqual(prepared.sequenceContext.history,[]);
  baseline="c".repeat(64);
  await assert.rejects(provider.prepareSequenceCase(args),/nicht bestätigt/);
  await assert.rejects(provider.prepareSequenceCase({...args,referenceContext:null}),/vergleichsbasis/i);
  baseline=expected;
  await assert.rejects(provider.prepareSequenceCase({...args,referenceContext:{...referenceContext,base:{version:"leer-alt",digest:"f".repeat(64)}}}),/Ausgangszustand/);
});
