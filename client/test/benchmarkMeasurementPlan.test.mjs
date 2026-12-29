import test from "node:test";
import assert from "node:assert/strict";
import {checkStage,executeStage,parsePlan,stageQuestion,stageSteps} from "../src/components/benchmarkMeasurementPlan.js";

const sample=()=>({format:"esas-ki-benchmark-messplan",formatVersion:1,titel:"Fiktiver Messplan",
  basis:{chat:{model:"basis:1b",temperature:0.3,numGpu:null,think:false}},
  etappen:[{id:"1",titel:"Suche",suchmodell:"suche-a",laeufe:[{nr:"A",test:"chat/knowledge-quick",schritte:20,modelle:["gross:9b"]},{nr:"B",test:"rag/quick",schritte:10,modelle:[]}]},
    {id:"2",titel:"Ohne Suche",laeufe:[{nr:"C",test:"chat/quick",schritte:10,modelle:[]}]}]});
const parsed=change=>{const plan=sample();change?.(plan);return parsePlan(JSON.stringify(plan));};
function server({embedding="suche-b",runs=[],names=["basis:1b","gross:9b"],task={},tasks={},summary={},ingest,total}={}){
  const calls=[],state={embedding,index:{builtWith:embedding,builtAt:"alt",fits:true}};
  const request=async(path,method="GET",body)=>{
    calls.push(method+" "+path);
    if(path.endsWith("/execution"))return {active:null,maintenance:null,queue:null};
    if(path==="/api/admin/llm-tasks")return {globalModelOverride:null,embedding:{model:state.embedding,server:"s1"},tasks:{chat:{model:"basis:1b",temperature:0.3,numGpu:null,...task},...tasks}};
    if(path.endsWith("/ai-analysis-config"))return {llmSummarization:{enabled:false,...summary}};
    if(path.endsWith("/models"))return body.serverId===undefined?{baseline:{serverId:"s1"}}:
      {models:[names[body.offset/20]].filter(Boolean).map(name=>({name,inventoryId:"id-"+name})),nextOffset:body.offset/20+1<names.length?body.offset+20:null};
    if(path.startsWith("/api/admin/llm-models"))return {models:[{name:"suche-a:latest"},{name:"suche-b:latest"}]};
    if(path.endsWith("/runs"))return {runs};
    if(path.endsWith("/files")&&state.offline-->0)throw Object.assign(Error("weg"),{status:503});
    if(path.endsWith("/files"))return {index:{...state.index}};
    if(path.endsWith("/embedding-model")){state.embedding=body.model;return {ok:true};}
    if(path.endsWith("/ingest")){if(ingest)await ingest(state);else state.index={builtWith:state.embedding,builtAt:"neu",fits:true};return {ok:true,message:"Chatbot bitte neu starten"};}
    if(path.endsWith("/prepare")){calls.push(body);return {total:total??(body.candidates.length+1)*10};}
    throw Error("unerwartet: "+path);
  };
  return {request,calls,writes:()=>calls.filter(c=>typeof c==="string"&&/embedding-model|ingest|prepare/.test(c))};
}

test("Messplan: gültige Datei, sonst eine verständliche Ablehnung",()=>{
  assert.equal(stageSteps(parsed().etappen[0]),30);
  assert.equal(parsePlan("\ufeff"+JSON.stringify(sample())).titel,"Fiktiver Messplan");
  assert.throws(()=>parsePlan("{"),/kein gültiges JSON/);
  assert.throws(()=>parsePlan('{"format":"esas-ki-einstellungen"}'),/keine Messplan-Datei/);
  assert.throws(()=>parsed(p=>{p.formatVersion=2;}),/Formatversion 2/);
  assert.throws(()=>parsed(p=>{p.start=true;}),/Feld ist unbekannt/);
  assert.throws(()=>parsed(p=>{p.basis.chat.temperature="0,3";}),/Basis für „chat“/);
  assert.throws(()=>parsed(p=>{p.etappen[1].id="1";}),/doppelt/);
  assert.throws(()=>parsed(p=>{p.etappen[0].laeufe[0].test="operations/quick";}),/unbekannten Test/);
  assert.throws(()=>parsed(p=>{p.etappen[0].laeufe[0].modelle=["basis:1b"];}),/doppelt/);
  assert.throws(()=>parsed(p=>{p.etappen[1].laeufe[0].test="analysis/quick";}),/Basis für „analysis“ fehlt/);
});

test("Etappe: Embedding-Modell, Index und Läufe in der Reihenfolge der Datei, ohne Start",async()=>{
  const s=server(),plan=parsed(),checked=await checkStage(plan,plan.etappen[0],s.request);
  assert.deepEqual(s.writes(),[],"die Prüfung ändert nichts");
  assert.match(stageQuestion(checked),/suche-a \(wird umgestellt\)[^]*Gestartet wird noch nichts/);
  assert.deepEqual(await executeStage(checked,{request:s.request}),{planned:["A","B"],skipped:[],notice:"Chatbot bitte neu starten"});
  assert.deepEqual(s.writes().map(c=>c.split("/").at(-1)),["embedding-model","ingest","prepare","prepare"]);
  const bodies=s.calls.filter(c=>typeof c==="object");
  assert.deepEqual(bodies[0],{mode:"knowledge-quick",tasks:["chat"],repetitions:1,candidates:[{task:"chat",serverId:"s1",name:"gross:9b",inventoryId:"id-gross:9b"}]});
  assert.deepEqual(bodies[1].tasks,["rag"]);
  assert.ok(!s.calls.some(c=>/\/(start|queue)$/.test(c)));
});

test("passender Index bleibt, indexNeu erzwingt den Aufbau",async()=>{
  const plan=parsed(),s=server({embedding:"suche-a:latest"});
  assert.equal((await checkStage(plan,plan.etappen[0],s.request)).rebuild,false);
  plan.etappen[0].indexNeu=true;
  assert.equal((await checkStage(plan,plan.etappen[0],s.request)).rebuild,true);
  assert.equal((await checkStage(plan,plan.etappen[1],s.request)).rebuild,false);
});

test("Abweichung oder fehlendes Modell: alles auf einmal gemeldet, nichts geändert",async()=>{
  const plan=parsed();
  let s=server({task:{temperature:0.4,numGpu:20}});
  await assert.rejects(checkStage(plan,plan.etappen[0],s.request),error=>{
    assert.deepEqual(error.details,["chat · Temperature: eingestellt 0,4, laut Messplan 0,3","chat · Num GPU: eingestellt 20, laut Messplan leer"]);return true;});
  s=server({names:["basis:1b"]});
  await assert.rejects(checkStage(plan,plan.etappen[0],s.request),error=>{assert.deepEqual(error.details,["gross:9b"]);return true;});
  assert.deepEqual(s.writes(),[]);
});

test("Zusammenfassung: verglichen werden die wirksamen Werte der Lageanalyse",async()=>{
  const plan=parsed(p=>{p.basis.summarization={model:"gross:9b",temperature:0.2,maxTokens:1500,timeout:600000,topK:40};
    p.etappen[1].laeufe=[{nr:"Z",test:"summarization/quick",schritte:10,modelle:[]}];}),stage=plan.etappen[1];
  const tasks={summarization:{model:"basis:1b",temperature:0.7,maxTokens:99,timeout:1,topK:40}};
  const summary={model:"gross:9b",temperature:0.2,maxTokens:1500,timeout:600000};
  const s=server({tasks,summary});
  assert.equal((await checkStage(plan,stage,s.request)).runs.length,1);
  // Stimmen nur die Werte der Aufgabe, würde trotzdem mit anderen gemessen.
  await assert.rejects(checkStage(plan,stage,server({tasks:{summarization:{...summary,topK:40}},summary:{...summary,model:"basis:1b",temperature:0.7}}).request),error=>{
    assert.deepEqual(error.details,["summarization · Modell: eingestellt basis:1b, laut Messplan gross:9b","summarization · Temperature: eingestellt 0,7, laut Messplan 0,2"]);return true;});
  const other=server(),chat=parsed();
  await checkStage(chat,chat.etappen[1],other.request);
  assert.ok(!other.calls.some(c=>/ai-analysis/.test(c)),"nur für die Zusammenfassung abgefragt");
});

test("geplante Läufe: gleiche werden übersprungen, die Wissensbasis bleibt geschützt",async()=>{
  const plan=parsed(),open={kind:"chat/knowledge-quick",total:20,status:"queued",outdated:false,knowledge:true};
  await assert.rejects(checkStage(plan,plan.etappen[0],server({runs:[open]}).request),/Diesen Lauf zuerst ausführen oder löschen/);
  plan.etappen[0].indexNeu=true;
  const s=server({embedding:"suche-a",runs:[open]}),checked=await checkStage(plan,plan.etappen[0],s.request);
  assert.equal(checked.rebuild,false,"der Index des offenen Laufs bleibt");
  assert.deepEqual(await executeStage(checked,{request:s.request}),{planned:["B"],skipped:["A"],notice:""});
  const old=server({runs:[{...open,outdated:true}]});
  assert.equal((await checkStage(plan,plan.etappen[0],old.request)).runs[0].planned,false);
});

test("Indexaufbau: Zeitlimit des Proxys abwarten, echte Fehler und falscher Index planen nichts",async()=>{
  const plan=parsed(),fail=status=>Object.assign(Error("Fehler"),{status});
  async function go(ingest,pause=async()=>{}){
    const s=server({ingest}),checked=await checkStage(plan,plan.etappen[0],s.request);
    return {s,result:executeStage(checked,{request:s.request,pause})};
  }
  let state;
  const late=await go(async current=>{state=current;throw fail(504);},async()=>{state.index={builtWith:"suche-a",builtAt:"neu",fits:true};});
  const lateResult=await late.result;
  assert.deepEqual(lateResult.planned,["A","B"]);
  assert.match(lateResult.notice,/Rückmeldung dazu ging verloren/);
  // Nach dem Abbruch ist auch der Stand zweimal nicht abrufbar, der Aufbau läuft aber weiter.
  let waits=0;
  const shaky=await go(async current=>{state=current;state.offline=2;throw fail(504);},async()=>{if(++waits===4)state.index={builtWith:"suche-a",builtAt:"neu",fits:true};});
  assert.deepEqual((await shaky.result).planned,["A","B"]);
  assert.equal(waits,4);
  for(const ingest of [async()=>{throw fail(500);},async current=>{current.index={builtWith:"suche-b",builtAt:"neu",fits:false};}]){
    const {s,result}=await go(ingest);
    await assert.rejects(result,/Wissensindex/);
    assert.ok(!s.writes().some(c=>c.endsWith("/prepare")));
  }
});

test("falsche Schrittzahl hält an und nennt die schon geplanten Läufe",async()=>{
  const plan=parsed(),s=server({total:11}),checked=await checkStage(plan,plan.etappen[1],s.request);
  await assert.rejects(executeStage(checked,{request:s.request}),/C hat 11 statt 10 Schritte[^]*Bereits geplant: C/);
  const other=server({total:11}),both=await checkStage(plan,plan.etappen[0],other.request);
  await assert.rejects(executeStage(both,{request:other.request}),/Bereits geplant: A\. Chatbot bitte neu starten/,"der Hinweis bleibt auch bei einem Fehler sichtbar");
});
