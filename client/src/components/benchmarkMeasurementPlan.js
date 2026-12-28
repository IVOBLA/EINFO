// Messplan-Import des KI-Modellbenchmarks (ohne React, getestet). Eine JSON-Datei beschreibt Etappen mit mehreren
// Läufen. Geplant wird über dieselben Schnittstellen wie von Hand; gestartet wird hier nie.
export const PLAN_FORMAT="esas-ki-benchmark-messplan";
export const PLAN_VERSION=1;
export const PLAN_MAX_BYTES=1024*1024;
const API="/api/admin/ki-benchmark";
const TESTS=new Set([...["chat","summarization","situation-question","analysis","rag"].flatMap(task=>[task+"/quick",task+"/full"]),
  "chat/knowledge-quick","chat/knowledge-full","situation-question/knowledge-quick","situation-question/knowledge-full",
  "situation-question/operational-quick","situation-question/operational-full"]);
const SETTINGS={model:"Modell",temperature:"Temperature",maxTokens:"Max Tokens",topP:"Top P",topK:"Top K",numCtx:"Context Size",
  numGpu:"Num GPU",repeatPenalty:"Repeat Penalty",timeout:"Timeout",think:"Denkmodus"};
const plain=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);
const text=(value,max=200)=>typeof value==="string"&&value.trim()!==""&&value.length<=max;
const keysOnly=(value,keys)=>Object.keys(value).every(key=>keys.includes(key));
// „name“ und „name:latest“ sind in Ollama dasselbe Modell.
export const fullName=name=>name.lastIndexOf(":")>name.lastIndexOf("/")?name:name+":latest";
const same=(a,b)=>!!a&&!!b&&fullName(a)===fullName(b);
const taskOf=run=>run.test.split("/")[0];
const usesKnowledge=run=>run.test.includes("/knowledge-");
// Die Geo-Suche läuft mit den Einstellungen der Aufgabe „Chat“.
const configTask=task=>task==="rag"?"chat":task;
export const stageSteps=stage=>stage.laeufe.reduce((sum,run)=>sum+run.schritte,0);

export function parsePlan(source){
  const bad=message=>Error("Messplan ungültig: "+message);
  let plan;
  try{plan=JSON.parse(source.replace(/^\ufeff/,""));}catch{throw bad("Die Datei enthält kein gültiges JSON.");}
  if(!plain(plan)||plan.format!==PLAN_FORMAT)throw bad("Das ist keine Messplan-Datei.");
  if(plan.formatVersion!==PLAN_VERSION)throw bad("Formatversion "+plan.formatVersion+" wird nicht unterstützt.");
  if(!keysOnly(plan,["format","formatVersion","titel","basis","etappen"])||!text(plan.titel)||!plain(plan.basis))throw bad("Titel oder Basis fehlt oder ein Feld ist unbekannt.");
  for(const [task,values] of Object.entries(plan.basis))
    if(!plain(values)||!keysOnly(values,Object.keys(SETTINGS))||!text(values.model)||Object.entries(values).some(([key,value])=>
      key!=="model"&&!(key==="think"?typeof value==="boolean":value===null||Number.isFinite(value))))throw bad("Basis für „"+task+"“ ist fehlerhaft.");
  if(!Array.isArray(plan.etappen)||!plan.etappen.length||plan.etappen.length>30)throw bad("1 bis 30 Etappen sind nötig.");
  const ids=new Set();
  for(const stage of plan.etappen){
    if(!plain(stage)||!keysOnly(stage,["id","titel","suchmodell","indexNeu","laeufe"])||!text(stage.id,20)||!text(stage.titel)||ids.has(stage.id)||
      stage.suchmodell!==undefined&&!text(stage.suchmodell)||stage.indexNeu!==undefined&&(typeof stage.indexNeu!=="boolean"||!stage.suchmodell)||
      !Array.isArray(stage.laeufe)||!stage.laeufe.length||stage.laeufe.length>20)throw bad("Etappe „"+(stage?.id??"?")+"“ ist fehlerhaft oder doppelt.");
    ids.add(stage.id);
    for(const run of stage.laeufe){
      const label="Lauf „"+(run?.nr??"?")+"“ in Etappe „"+stage.id+"“";
      if(!plain(run)||!keysOnly(run,["nr","test","schritte","modelle"])||!text(run.nr,40)||!Number.isSafeInteger(run.schritte)||run.schritte<1||
        !Array.isArray(run.modelle)||run.modelle.length>32||run.modelle.some(name=>!text(name)))throw bad(label+" ist fehlerhaft.");
      if(!TESTS.has(run.test))throw bad(label+" nennt einen unbekannten Test: "+run.test);
      const base=plan.basis[configTask(taskOf(run))];
      if(!base)throw bad("Basis für „"+configTask(taskOf(run))+"“ fehlt ("+label+").");
      const names=[base.model,...run.modelle].map(fullName);
      if(new Set(names).size!==names.length)throw bad(label+" nennt ein Modell doppelt. Die Basis läuft immer mit.");
    }
  }
  return plan;
}

export async function planRequest(path,method="GET",body){
  const res=await fetch(path,{method,credentials:"include",cache:"no-store",headers:body?{"Content-Type":"application/json"}:undefined,body:body?JSON.stringify(body):undefined});
  const data=await res.json().catch(()=>null);
  if(res.status===401)throw Object.assign(Error("Sitzung abgelaufen oder beendet. Seite neu laden und neu anmelden."),{status:401});
  if(!res.ok||!data||data.ok===false)throw Object.assign(Error(data?.error||"Anfrage nicht möglich (HTTP "+res.status+")"),{status:res.status});
  return data;
}
const show=value=>value===null||value===undefined?"leer":value===true?"ein":value===false?"aus":typeof value==="number"?value.toLocaleString("de-AT",{useGrouping:false}):String(value);
const indexStatus=async request=>(await request("/api/user/admin/knowledge/files")).index??null;
const indexFits=(index,model)=>!!index&&index.fits!==false&&!index.reloaded&&same(index.builtWith,model);

// Liest nur. Meldet alle Hindernisse, bevor irgendetwas geändert oder geplant wird.
export async function checkStage(plan,stage,request=planRequest){
  const state=await request(API+"/execution");
  if(state.active||state.maintenance||state.queue)throw Error("Es läuft bereits ein Benchmark. Das Ende abwarten.");
  const config=await request("/api/admin/llm-tasks"),problems=[];
  if(config.globalModelOverride)problems.push("Globale Modellvorgabe ist gesetzt: "+config.globalModelOverride);
  const tasks=[...new Set(stage.laeufe.map(taskOf))];
  // Bei der Zusammenfassung gelten Modell, Temperature, Max Tokens und Timeout der Lageanalyse, wie in runPlanning.mjs.
  const summary=tasks.includes("summarization")?(await request("/api/admin/filtering-rules/ai-analysis-config")).llmSummarization:null;
  for(const task of new Set(tasks.map(configTask)))for(const [key,wanted] of Object.entries(plan.basis[task])){
    const own=task==="summarization"&&["model","temperature","maxTokens","timeout"].includes(key)?summary?.[key]:null;
    const actual=(key==="model"?own||null:own)??config.tasks?.[task]?.[key]??null;
    if(key==="model"?!same(actual,wanted):key==="think"?(actual===true)!==wanted:actual!==wanted)
      problems.push(task+" · "+SETTINGS[key]+": eingestellt "+show(actual)+", laut Messplan "+show(wanted));
  }
  if(problems.length)throw Object.assign(Error("Die KI-Einstellungen weichen vom Messplan ab."),{details:problems});
  const inventory={};
  for(const task of tasks){
    const {baseline}=await request(API+"/models","POST",{task}),models=[];
    for(let offset=0;offset!=null;){
      const page=await request(API+"/models","POST",{task,serverId:baseline.serverId,offset});
      models.push(...page.models);offset=page.nextOffset;
    }
    inventory[task]={serverId:baseline.serverId,models};
  }
  const find=(task,name)=>inventory[task].models.find(model=>same(model.name,name)),missing=new Set();
  for(const run of stage.laeufe)for(const name of [plan.basis[configTask(taskOf(run))].model,...run.modelle])
    if(!find(taskOf(run),name))missing.add(name);
  if(stage.suchmodell){
    const {models}=await request("/api/admin/llm-models?server="+encodeURIComponent(config.embedding?.server||"local"));
    if(!models.some(model=>same(model.name,stage.suchmodell)))missing.add(stage.suchmodell);
  }
  if(missing.size)throw Object.assign(Error("Diese Modelle fehlen am Modellserver oder sind dort nicht verwendbar:"),{details:[...missing]});
  // Offene Läufe: gleiche werden übersprungen, solche mit Wissensbasis dürfen ihren Index nicht verlieren.
  const open=(await request(API+"/runs")).runs.filter(run=>["queued","paused"].includes(run.status)&&!run.outdated);
  const bound=open.some(run=>run.knowledge),index=stage.suchmodell?await indexStatus(request):null;
  const switchModel=!!stage.suchmodell&&!same(config.embedding?.model||config.defaults?.embeddingModel,stage.suchmodell);
  const unfit=!!stage.suchmodell&&(switchModel||!indexFits(index,stage.suchmodell));
  if(unfit&&bound)throw Error("Ein Lauf mit Wissensbasis ist noch geplant oder pausiert. Der neue Wissensindex würde ihn ungültig machen. Diesen Lauf zuerst ausführen oder löschen.");
  return {stage,switchModel,rebuild:unfit||stage.indexNeu===true&&!bound,builtAt:index?.builtAt??null,
    runs:stage.laeufe.map(run=>({run,planned:open.some(item=>item.kind===run.test&&item.total===run.schritte),
      request:{mode:run.test.split("/")[1],tasks:[taskOf(run)],repetitions:1,candidates:run.modelle.map(name=>{
        const model=find(taskOf(run),name);
        return {task:taskOf(run),serverId:inventory[taskOf(run)].serverId,name:model.name,inventoryId:model.inventoryId};
      })}}))};
}
export function stageQuestion({stage,runs,switchModel,rebuild}){
  return "Etappe „"+stage.titel+"“ planen?\n\n"+runs.map(({run,planned})=>"• "+run.nr+" · "+(planned?"schon geplant, wird übersprungen":
    (run.modelle.length+1)+(run.modelle.length?" Modelle, ":" Modell, ")+run.schritte+" Schritte")).join("\n")+
    (stage.suchmodell?"\n\nEmbedding-Modell: "+stage.suchmodell+(switchModel?" (wird umgestellt)":"")+(rebuild?"\nDer Wissensindex wird neu aufgebaut. Das kann einige Minuten dauern, die Seite offen lassen.":""):"")+
    "\n\nGestartet wird noch nichts.";
}
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function rebuildIndex({stage,builtAt},request,pause){
  let cut=false,message="";
  try{message=(await request("/api/user/admin/knowledge/ingest","POST")).message||"";}
  catch(error){
    // Zeitlimit des Reverse Proxys oder Verbindungsabbruch: Der Aufbau läuft am Server weiter.
    if(error.status!==undefined&&![502,504].includes(error.status))throw Error("Wissensindex nicht aufgebaut: "+error.message);
    cut=true;
  }
  // undefined: Stand gerade nicht abrufbar, weiter warten. Nur ein nachweislich neuer Index beendet das Warten.
  const read=()=>indexStatus(request).catch(()=>undefined);
  let index=await read();
  for(let i=0;(index===undefined||cut&&(index?.builtAt??null)===builtAt)&&i<180;i++){await pause(10000);index=await read();}
  if(index===undefined)throw Error("Der Stand des Wissensindex ist nicht abrufbar. Unter „Wissensbasis“ prüfen, dann die Etappe erneut planen.");
  if((index?.builtAt??null)===builtAt||!indexFits(index,stage.suchmodell))
    throw Error("Der Wissensindex passt nicht zum Embedding-Modell "+stage.suchmodell+". Unter „Wissensbasis“ prüfen.");
  // Die Antwort sagt, ob der Chatbot von Hand neu zu starten ist. Nach einem Abbruch fehlt sie.
  return cut?"Wissensindex aufgebaut, die Rückmeldung dazu ging verloren. Läuft der Chatbot, ihn neu starten, damit er das Embedding-Modell übernimmt.":message;
}
// Reihenfolge der Datei = Reihenfolge der Warteschlange (nach Planungszeit).
export async function executeStage(checked,{request=planRequest,progress=()=>{},pause=wait}={}){
  const planned=[],skipped=[];
  let notice="";
  try{
    if(checked.switchModel){
      progress("Embedding-Modell wird umgestellt …");
      await request("/api/llm/embedding-model","POST",{model:checked.stage.suchmodell});
    }
    if(checked.rebuild){progress("Wissensindex wird aufgebaut, Seite offen lassen …");notice=await rebuildIndex(checked,request,pause);}
    for(const item of checked.runs){
      if(item.planned){skipped.push(item.run.nr);continue;}
      progress(item.run.nr+" wird geplant …");
      const result=await request(API+"/prepare","POST",item.request);
      planned.push(item.run.nr);
      if(result.total!==item.run.schritte)throw Error(item.run.nr+" hat "+result.total+" statt "+item.run.schritte+" Schritte. Diesen Lauf löschen und den Messplan prüfen.");
    }
    return {planned,skipped,notice};
  }catch(error){
    const done=[...(planned.length?["Bereits geplant: "+planned.join(", ")+"."]:[]),...(notice?[notice]:[])];
    throw done.length?Object.assign(Error([error.message,...done].join(" ")),{status:error.status,details:error.details}):error;
  }
}
