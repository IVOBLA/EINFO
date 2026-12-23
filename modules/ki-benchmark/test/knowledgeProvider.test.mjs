import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {existsSync} from "node:fs";
import {applyEmbeddingSettings} from "../../../chatbot/server/config.js";
import {createExerciseManager} from "../exerciseManager.mjs";
import {chunksInContext,createKnowledgeProvider,validKnowledgeFingerprint,KNOWLEDGE_CHANGED,KNOWLEDGE_OUTDATED} from "../knowledgeProvider.mjs";
import {compareRun} from "../runComparison.mjs";
import {reviewPackage,KNOWLEDGE_NOTE} from "../reviewPackage.mjs";
import {validateTextPlan} from "../textProvider.mjs";
import {selectWinner} from "../profileDecision.mjs";
import {exportJson} from "../export.mjs";
import {standardCases,casesFor,CATALOG_VERSION} from "../catalog.mjs";
import {EMBEDDING_RELOADED} from "../../../server/utils/knowledgeIndex.mjs";
import {defaultChatbotBehavior} from "../../../server/utils/chatbotBehaviorConfig.mjs";
import {knowledgeIndex,ollamaDouble,fictionalChunks,embedding,model} from "./support/knowledgeFixture.mjs";

const templates=JSON.parse(await readFile(new URL("../../../server/db/seeds/prompt-templates.json",import.meta.url),"utf8"));
const readBehavior=async()=>({rows:[{settings:{...defaultChatbotBehavior,ragScoreThreshold:0}}]});
async function setup(t){
  const index=await knowledgeIndex(t),ollama=await ollamaDouble(t);
  let run,rows=[],held=false,behavior=readBehavior;
  const repository={settings:async()=>({enabled:true}),listCustomCases:assert.fail,
    create:async data=>{rows=[];run=JSON.parse(JSON.stringify({...data,catalog_version:data.catalogVersion,status:"queued",nextIndex:0}));},
    load:async()=>structuredClone(run),start:async()=>{run.status="running";},finish:async(_,status)=>{run.status=status;},
    checkpoint:async(_,i,result)=>{assert.equal(i,rows.length);rows.push({case_index:i,result:JSON.parse(JSON.stringify(result))});run.nextIndex++;},
    markRecovery:assert.fail};
  const maintenance={status:()=>held?{id:run.id}:null,acquire:async({id})=>{held=true;return {operationId:id,
    assertExclusive:async()=>assert.equal(held,true),release:async()=>{held=false;},requireRecovery:()=>{}};}};
  const task={model:model.name,server:"local",timeout:10000};
  const configuration={tasks:{chat:{...task},"situation-question":{...task,numCtx:8192,maxTokens:800}}};
  const manager=createExerciseManager({repository,maintenance,authorize:async()=>true,loadConfiguration:async()=>configuration,
    localBaseUrl:ollama.baseUrl,probe:Object.assign(assert.fail,{captureSequence:assert.fail,applySequence:assert.fail}),
    resolveScope:assert.fail,loadTemplates:async()=>templates,readBehavior:()=>behavior(),loadSummaryOverrides:assert.fail});
  const prepare=(mode,extra={})=>manager.prepare({actor:"a",request:{mode,tasks:["chat"],...extra}});
  const execute=async runId=>{await manager.start({runId,actor:"a"});return manager.settle();};
  return {index,ollama,configuration,prepare,execute,run:()=>run,rows:()=>rows,setBehavior:fn=>{behavior=fn;}};
}

test("Stabschat mit Wissensbasis: produktive Suche, Fingerabdruck, Embedding-Ausnahme, Fundstellen im Prüfpaket",async t=>{
  const f=await setup(t);
  const {runId,total}=await f.prepare("knowledge-quick");
  assert.equal(total,10);
  const plan=f.run().plan,fingerprint=plan[0].knowledge;
  assert.ok(validKnowledgeFingerprint(fingerprint));
  // jsonb reorders object keys; the digest must not depend on their order.
  const reversed=v=>v&&typeof v==="object"?Object.fromEntries(Object.entries(v).reverse().map(([k,x])=>[k,reversed(x)])):v;
  assert.ok(validKnowledgeFingerprint(reversed(fingerprint)));
  assert.equal(validKnowledgeFingerprint({...fingerprint,index:{...fingerprint.index,chunks:4}}),false);
  assert.deepEqual({name:fingerprint.embedding.name,digest:fingerprint.embedding.digest},embedding);
  assert.equal(fingerprint.index.documents,2);assert.equal(fingerprint.index.chunks,3);
  assert.ok(plan.every(item=>item.textMode==="knowledge-quick"));
  const result=await f.execute(runId);
  assert.equal(result.phase,"completed",result.error??"");
  const chats=f.ollama.requests.filter(r=>r.path==="/api/chat"&&r.body.keep_alive!==0);
  assert.equal(chats.length,10);
  // The formatted context of the production router (file name and score).
  assert.ok(chats.every(({body})=>/\[fiktiv_\w+\.txt\|/.test(body.messages.at(-1).content)));
  assert.ok(chats.every(({body})=>!JSON.stringify(body).includes("Keine Fundstelle")));
  assert.equal(f.ollama.resident.size,0,"Server nach dem Lauf leer, auch Embedding-Modell entladen");
  for(const {result:r} of f.rows()){
    assert.equal(r.knowledgeDigest,fingerprint.digest);
    assert.equal(r.knowledge.intent,"semantic");
    assert.ok(r.knowledge.chunks.length>0&&r.knowledge.chunks.every(c=>fictionalChunks.some(([file,text])=>c.fileName===file&&c.text===text)&&Number.isFinite(c.score)));
  }
  const packet=reviewPackage(f.run(),f.rows());
  assert.equal(packet.confidential,true);assert.equal(packet.confidentialityNote,KNOWLEDGE_NOTE);
  assert.deepEqual(packet.knowledge,fingerprint);
  assert.ok(packet.cases.every(c=>c.knowledge.chunks.every(k=>k.id&&k.fileName&&k.text&&"score" in k)&&"file" in c.source));
  // One file is enough for the evaluation: test, all settings and times.
  assert.deepEqual([packet.run.test.kind,packet.run.test.title,packet.run.test.steps],["chat/knowledge-quick","Stabschat · mit Wissensbasis · Kurztest",10]);
  assert.deepEqual([packet.run.knowledge.embeddingModel,packet.run.knowledge.topK],[embedding.name,fingerprint.limits.topK]);
  assert.equal(packet.run.settingsComplete,true);
  assert.equal(packet.measurements.length,10);
  assert.ok(packet.measurements.every((m,i)=>m.index===i&&m.durationMs>0));
  const broken=structuredClone(f.rows());broken[3].result.knowledgeDigest="0".repeat(64);
  assert.throws(()=>reviewPackage(f.run(),broken),/Fundstellen/);
  // Exports never contain document text.
  assert.doesNotMatch(exportJson(f.rows().map(r=>r.result)),/FIKTIV-/);
});

test("Übergabe an die nächste Schicht sucht in der Wissensbasis statt nach Orten",async t=>{
  const f=await setup(t);
  const {runId}=await f.prepare("knowledge-full");
  const result=await f.execute(runId);
  assert.equal(result.phase,"completed",result.error??"");
  const {knowledge}=f.rows().map(r=>r.result).find(r=>r.caseId==="chat-fachfrage-18");
  assert.equal(knowledge.intent,"semantic");
  assert.ok(knowledge.chunks.length>0);
});

test("Gruppen ohne Wissensbasis bleiben unverändert und ohne Suche",async t=>{
  const f=await setup(t);
  const {runId}=await f.prepare("quick");
  assert.equal(f.run().plan[0].knowledge,undefined);
  assert.equal((await f.execute(runId)).phase,"completed");
  assert.ok(!f.ollama.requests.some(r=>r.path==="/api/embed"));
  assert.ok(f.rows().every(r=>r.result.knowledge===undefined&&r.result.knowledgeDigest===undefined));
  assert.equal(reviewPackage(f.run(),f.rows()).confidential,undefined);
  await assert.rejects(f.prepare("knowledge-full",{tasks:["summarization"]}),{status:409});
  const plan=f.run().plan;
  assert.throws(()=>validateTextPlan(plan.map(i=>({...i,textMode:"knowledge-quick"}))),{status:409});
  assert.throws(()=>validateTextPlan(plan.map(i=>({...i,knowledge:{}}))),{status:409});
});

test("geänderter Index, Embedding-Fehler und fremde Modelle brechen ab",async t=>{
  const f=await setup(t);
  let {runId}=await f.prepare("knowledge-quick");
  await f.index.write([...fictionalChunks,["fiktiv_neu.txt","FIKTIV-D"]]);
  let result=await f.execute(runId);
  assert.equal(result.phase,"failed");assert.equal(result.errorCode,"KNOWLEDGE_CHANGED");assert.equal(f.rows().length,0);
  // Same number of chunks, only the text differs.
  await f.index.write();({runId}=await f.prepare("knowledge-quick"));
  await f.index.write(fictionalChunks.map(([file,text],i)=>[file,i?text:text+" geändert"]));
  assert.equal((await f.execute(runId)).errorCode,"KNOWLEDGE_CHANGED");
  // Same texts, but different vectors or metadata rank and filter differently.
  await f.index.write();({runId}=await f.prepare("knowledge-quick"));
  await f.index.write(fictionalChunks,undefined,{shift:1});
  assert.equal((await f.execute(runId)).errorCode,"KNOWLEDGE_CHANGED");
  await f.index.write();({runId}=await f.prepare("knowledge-quick"));
  await f.index.write(fictionalChunks,undefined,{meta:{doc_type:"address"}});
  assert.equal((await f.execute(runId)).errorCode,"KNOWLEDGE_CHANGED");
  await f.index.write();
  // Search limits are part of the fingerprint.
  ({runId}=await f.prepare("knowledge-quick"));
  f.setBehavior(async()=>({rows:[{settings:{...defaultChatbotBehavior,ragScoreThreshold:0,ragTopK:2}}]}));
  assert.equal((await f.execute(runId)).errorCode,"KNOWLEDGE_CHANGED");
  // Foreign model next to the allowed embedding model.
  ({runId}=await f.prepare("knowledge-quick"));
  f.ollama.state.foreign={name:"fremd:latest",digest:"f".repeat(64)};
  result=await f.execute(runId);
  assert.equal(result.phase,"recovery");assert.match(result.error,/Fremdes/);
});

test("Embedding-Ausfall liefert keinen stillen Lauf ohne Fundstellen",async t=>{
  const f=await setup(t);
  f.ollama.state.embedStatus=500;
  // Own questions: the process-wide embedding cache must not hide the failure.
  const knowledge=createKnowledgeProvider({loadConfiguration:async()=>f.configuration,localBaseUrl:f.ollama.baseUrl,readBehavior});
  const expected=await knowledge.fingerprint();
  const taskConfig={rag:{totalMaxChars:5000},geo:{geoSource:"db"}};
  await assert.rejects(knowledge.retrieve({question:"Fiktive Frage ohne Zwischenspeicher?",expected,taskConfig}),/Embedding error/);
  f.ollama.state.embedStatus=200;
  // Production routing stays intact: „nächste …“ with a place goes to the (empty) Geo source, live data is never read.
  const geo=await knowledge.retrieve({question:"Wo ist der nächste Sammelplatz?",expected,taskConfig});
  assert.equal(geo.intent,"geo_nearest_poi");assert.deepEqual(geo.chunks,[]);assert.match(geo.context,/0 gefunden/);
  const session=await knowledge.retrieve({question:"Welche Straßen sind gesperrt?",expected,taskConfig});
  assert.equal(session.intent,"session");assert.match(session.context,/Keine relevanten/);
  await assert.rejects(knowledge.retrieve({question:"Adresse von Haus Nord",expected,taskConfig}),{code:"ISOLATED_QUERY_UNSUPPORTED"});
});

test("jeder Fall bettet seine Frage neu ein, für alle Profile gleich; Abbruch beendet die laufende Einbettung",async t=>{
  const f=await setup(t);
  const provider=createKnowledgeProvider({loadConfiguration:async()=>f.configuration,localBaseUrl:f.ollama.baseUrl,readBehavior});
  const taskConfig={rag:{totalMaxChars:5000},geo:{geoSource:"db"}},question="Fiktive Frage zur Modellidentität?";
  const embeds=()=>f.ollama.requests.filter(r=>r.path==="/api/embed").length;
  await provider.retrieve({question,expected:await provider.fingerprint(),taskConfig});
  await provider.retrieve({question,expected:await provider.fingerprint(),taskConfig});
  assert.equal(embeds(),2);
  f.ollama.state.embedTag="9".repeat(64); // replaced model under the same name
  await provider.retrieve({question,expected:await provider.fingerprint(),taskConfig});
  assert.equal(embeds(),3);
  const controller=new AbortController(),hanging=new Promise(resolve=>{f.ollama.state.embedHang=resolve;});
  const task=provider.retrieve({question:"Fiktive hängende Frage?",expected:await provider.fingerprint(),taskConfig,signal:controller.signal});
  const rejected=assert.rejects(task,/Abbruch/);
  await hanging;controller.abort(Error("Abbruch"));
  await rejected;
});

test("abweichender Digest des Embedding-Modells ist nicht ausgenommen",async t=>{
  const f=await setup(t);
  const {runId}=await f.prepare("knowledge-quick");
  f.ollama.state.embedDigest="0".repeat(64);
  const provider=createKnowledgeProvider({loadConfiguration:async()=>f.configuration,localBaseUrl:f.ollama.baseUrl,readBehavior});
  await provider.verify({expected:f.run().plan[0].knowledge});
  f.ollama.state.foreign={name:embedding.name,digest:"0".repeat(64)};
  const result=await f.execute(runId);
  assert.notEqual(result.phase,"completed");
});

test("Vergleich nur mit gleichem Fingerabdruck; vollständiger Lauf mit Wissensbasis bleibt übernehmbar",async t=>{
  const f=await setup(t);
  await f.prepare("knowledge-full");
  const run=f.run(),n=run.plan.length;
  assert.equal(n,40);
  const candidate=run.plan.map((item,i)=>({...structuredClone(item),index:n+i,model:{...structuredClone(item.model),name:"andere:test",digest:"c".repeat(64),baseline:false}}));
  run.plan.push(...candidate);run.status="completed";run.nextIndex=2*n;run.catalog_version=CATALOG_VERSION;
  const rows=run.plan.map((item,i)=>({case_index:i,reviewRevision:1,result:{caseId:item.fixture.id,task:"chat",repetition:0,modelName:item.model.name,
    modelDigest:item.model.digest,serverId:"local",profileId:item.model.profile.id,ollamaVersion:item.model.ollamaVersion,catalogVersion:item.fixture.version,
    promptVersion:item.templateDigest,durationMs:i<n?100:50,knowledgeDigest:item.knowledge.digest,
    evaluation:{completed:true,qualityPassed:true,manualReviewRequired:false,score:i<n?2:3}}}));
  const groups=compareRun(run,rows);
  assert.equal(groups[1].comparable,true);assert.equal(groups[1].reviewEligible,true);assert.equal(groups[1].knowledge.chunks,3);
  assert.equal(selectWinner(run,rows,1).model.name,"andere:test");
  const changed=structuredClone(rows);
  for(const row of changed.slice(n))row.result.knowledgeDigest="d".repeat(64);
  const [,other]=compareRun(run,changed);
  assert.equal(other.comparable,false);assert.equal(other.incomparableReason,KNOWLEDGE_CHANGED);assert.equal(other.reviewEligible,false);
  assert.throws(()=>selectWinner(run,changed,1),{status:409});
  const all=structuredClone(rows);for(const row of all)row.result.knowledgeDigest="d".repeat(64);
  assert.equal(compareRun(run,all)[1].incomparableReason,KNOWLEDGE_CHANGED);
});

test("Referenzfakten: jeder Stabschat-Fall nennt die maßgebliche Quelldatei oder ausdrücklich keine",()=>{
  const cases=standardCases.filter(c=>c.task==="chat");
  assert.equal(cases.length,40);
  for(const c of cases){
    assert.ok(c.expectedFacts.length>0&&c.criterion.length>10,c.id);
    if(c.source.file===null)assert.equal(c.source.page,null);
    else assert.ok(existsSync(new URL("../../../chatbot/knowledge/"+c.source.file,import.meta.url)),c.source.file);
  }
  assert.ok(standardCases.filter(c=>c.task!=="chat").every(c=>c.source===undefined));
});

test("Fundstellen entsprechen dem gekürzten Kontext, den das Modell erhält",async t=>{
  const chunks=[{id:1,text:"A".repeat(30)},{id:2,text:"Dieser Abschnitt wird mitten im Text abgeschnitten."},{id:3,text:"Dieser Abschnitt fehlt vollständig im Kontext."}];
  const full=chunks.map(c=>"[datei|0.90]\n"+c.text).join("\n\n");
  assert.deepEqual(chunksInContext(chunks,full),chunks);
  const context=full.slice(0,85)+"\n... (gekürzt)",kept=chunksInContext(chunks,context);
  assert.deepEqual(kept.map(c=>c.id),[1,2]);
  assert.ok(chunks[1].text.startsWith(kept[1].text)&&kept[1].text.length<chunks[1].text.length&&context.includes(kept[1].text));
  const f=await setup(t);
  const provider=createKnowledgeProvider({loadConfiguration:async()=>f.configuration,localBaseUrl:f.ollama.baseUrl,readBehavior});
  const limited=await provider.retrieve({question:"Wer führt die Liste der Kräfte?",expected:await provider.fingerprint(),taskConfig:{rag:{totalMaxChars:120},geo:{geoSource:"db"}}});
  assert.match(limited.context,/gekürzt/);
  assert.ok(limited.chunks.length<3&&limited.chunks.every(c=>limited.context.includes(c.text)));
});

test("Embedding-Modell auf eigenem Server wird am Laufende entladen; nicht erreichbar blockiert nicht",async t=>{
  const f=await setup(t),other=await ollamaDouble(t);
  f.configuration.servers=[{id:"embed",label:"Embedding",baseUrl:other.baseUrl}];
  f.configuration.embedding={...f.configuration.embedding,server:"embed"};
  const {runId}=await f.prepare("knowledge-quick");
  assert.equal(f.run().plan[0].knowledge.embedding.serverId,"embed");
  assert.equal((await f.execute(runId)).phase,"completed");
  assert.ok(other.requests.some(r=>r.path==="/api/generate"&&r.body.keep_alive===0));
  assert.equal(other.resident.size,0);assert.equal(f.ollama.resident.size,0);
  const provider=createKnowledgeProvider({loadConfiguration:async()=>f.configuration,localBaseUrl:f.ollama.baseUrl,readBehavior});
  const expected=await provider.fingerprint();
  assert.equal(await provider.release({expected}),true);
  await other.close();
  assert.equal(await provider.release({expected}),false);
});

test("Embedding-Modell aus dem Adminpanel gilt ohne Neustart auch für den Benchmark",async t=>{
  const f=await setup(t);
  t.after(()=>applyEmbeddingSettings(null));
  f.configuration.embedding={server:"local",model:"anderes-embedding"};
  await assert.rejects(f.prepare("knowledge-quick"),/passt nicht zum Embedding-Modell/);
  f.configuration.embedding.model=embedding.name;
  const {total}=await f.prepare("knowledge-quick");
  assert.equal(total,10);
  assert.equal(f.run().plan[0].knowledge.embedding.name,embedding.name);
});

test("Lagefragen mit Wissensbasis und mit Einsatzdaten: Vorlage, Suche und Aufbereitung des Lage-Chats",async t=>{
  const f=await setup(t),tasks=["situation-question"];
  let {runId,total}=await f.prepare("knowledge-quick",{tasks});
  assert.equal(total,10);
  let result=await f.execute(runId);
  assert.equal(result.phase,"completed",result.error??"");
  const chats=()=>f.ollama.requests.filter(r=>r.path==="/api/chat"&&r.body.keep_alive!==0).map(r=>r.body.messages);
  const knowledge=chats();
  assert.equal(knowledge.length,10);
  assert.ok(knowledge.every(([system,user],i)=>system.content.includes("FACHLICHES WISSEN (Knowledge-Base):\n")&&fictionalChunks.some(([,text])=>system.content.includes(text))&&
    system.content.includes("LAGE IN ZAHLEN")&&user.content===casesFor("situation-question","knowledge-quick")[i].prompt));
  assert.ok(f.rows().every(({result:r})=>r.knowledge.intent==="situation"&&r.knowledge.chunks.length>0));
  assert.equal(reviewPackage(f.run(),f.rows()).run.test.title,"Lagefragen · mit Wissensbasis · Kurztest");
  ({runId,total}=await f.prepare("operational-quick",{tasks}));
  assert.equal(total,10);
  assert.equal(f.run().plan[0].knowledge,undefined);
  result=await f.execute(runId);
  assert.equal(result.phase,"completed",result.error??"");
  const operational=chats().slice(10);
  assert.equal(operational.length,10);
  assert.ok(operational.every(([system])=>/LAGE IN ZAHLEN, Stand 01\.06\.2026, 10:40 Uhr/.test(system.content)&&system.content.includes("Offene Einsatzstellen: 17")&&
    system.content.length<=(8192-800-500)*3&&!system.content.includes("{{")));
  const packet=reviewPackage(f.run(),f.rows());
  assert.equal(packet.confidential,undefined);
  assert.equal(packet.run.test.title,"Lagefragen · mit Einsatzdaten · Kurztest");
  await assert.rejects(f.prepare("operational-quick"),{status:409}); // Stabschat hat keine Einsatzdaten
  await assert.rejects(f.prepare("operational-full",{tasks,customCaseIds:[]}),{status:409});
});

test("Neu geladenes Embedding-Modell gleichen Namens: Hinweis statt Lauf, Indizes ohne Kennung bleiben verwendbar",async t=>{
  const f=await setup(t);
  await f.index.write(undefined,undefined,{embedDigest:"andere-kennung"});
  await assert.rejects(f.prepare("knowledge-quick"),new RegExp(EMBEDDING_RELOADED));
  await f.index.write(undefined,undefined,{embedDigest:embedding.digest});
  assert.equal((await f.prepare("knowledge-quick")).total,10);
});
