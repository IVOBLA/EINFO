import React,{useEffect,useRef,useState} from "react";
import BenchmarkRunList from "./BenchmarkRunList.jsx";
import {TASKS,deleteRuns,deleteSummary,jobFailure,queueLines,queueQuestion,START_RESTART,runFileName,runLabel} from "./benchmarkRunView.js";
import BenchmarkScanImport,{SCAN_FIELDS} from "./BenchmarkScanImport.jsx";
import {AdminSection} from "./admin/AdminSave.jsx";
import {benchmarkCaseCanSave,benchmarkAdminState,benchmarkSweeps,benchmarkSweep} from "./benchmarkCaseDraft.js";

const section="rounded border p-3",heading="cursor-pointer font-medium";
const API="/api/admin/ki-benchmark";
const empty=()=>({task:"chat",group:"Eigene Testfälle",prompt:"",criterion:"",expectedFacts:"",mandatory:false,context:"",fieldKey:"information",reference:"",image:"",confirmRealScan:false,confirmPrivacy:false,confirmReference:false});
const SESSION_ENDED="Sitzung abgelaufen oder beendet. Seite neu laden und neu anmelden. Ein gestarteter Lauf läuft am Server weiter.";
async function call(path="",method="GET",body,signal){
  const res=await fetch(API+path,{method,signal,credentials:"include",cache:"no-store",headers:body?{"Content-Type":"application/json"}:undefined,body:body?JSON.stringify(body):undefined});
  if(res.status===401)throw Error(SESSION_ENDED);
  const data=await res.json().catch(()=>null);
  if(!res.ok||!data)throw Error(data?.error||`Benchmark nicht verfügbar (HTTP ${res.status})`);
  return data;
}
// Download with a readable reason in the panel instead of a browser error page.
async function download(path,filename){
  const res=await fetch(API+path,{credentials:"include",cache:"no-store"});
  if(res.status===401)throw Error(SESSION_ENDED);
  if(!res.ok)throw Error((await res.json().catch(()=>null))?.error||`Download nicht möglich (HTTP ${res.status})`);
  const url=URL.createObjectURL(await res.blob()),link=document.createElement("a");
  link.href=url;link.download=filename;document.body.append(link);link.click();link.remove();
  setTimeout(()=>URL.revokeObjectURL(url),60000);
}
// Texts of the confirmation dialogs (exported for tests).
export function benchmarkStartQuestion(label){
  return "Lauf „"+label+"“ starten oder fortsetzen?\n\nWährend des Laufs ist der Stabsbetrieb gesperrt. Fetcher, Chatbot und Worker werden gestoppt und danach wieder gestartet; geladene Modelle auf dem Modellserver werden entladen. "+START_RESTART+"\n\nMit OK bestätigen Sie außerdem, dass außer ESAS kein Programm (z. B. eigene Skripte oder Fremdimporte) in die ESAS-Datenbanken schreibt.";
}
export function benchmarkGrantQuestion(enabled){
  return enabled?"Benchmark-Ausführung freigeben?\n\nDanach können Administratoren Modellläufe starten. Während eines Laufs ist ESAS für den Stabsbetrieb gesperrt. Nach dem Messfenster wieder sperren.":
    "Benchmark-Ausführung sperren? Geplante und pausierte Läufe bleiben erhalten.";
}
export function grantActor(change){
  return change?.tool==="adminpanel"?(change.esasUser||"unbekannt")+" im Adminpanel":(change?.user||"unbekannt")+" auf "+(change?.host||"unbekannt")+" (install.sh)";
}
export function BenchmarkModuleSwitch({state,locked,onChange}){
  const [saving,setSaving]=useState(false),[error,setError]=useState("");
  const {visible,configurable,unavailable,legacy}=benchmarkAdminState(state);
  if(unavailable)return <p role="status">KI-Modellbenchmark derzeit nicht verfügbar. Die Modellverwaltung bleibt nutzbar.</p>;
  if(legacy)return <p role="status">Zum Deaktivieren des KI-Modellbenchmarks zuerst die Modulrechte mit --mit-benchmark aktualisieren.</p>;
  if(!configurable)return null;
  async function change(){
    if(locked||saving)return;
    if(visible&&!window.confirm("KI-Modellbenchmark deaktivieren? Nicht gespeicherte Entwürfe gehen verloren. Gespeicherte Testfälle und Ergebnisse bleiben erhalten."))return;
    setSaving(true);setError("");
    try{
      const data=await call("/disabled","PUT",{disabled:visible});
      if(data.disabled!==visible)throw Error("Modulstatus nicht bestätigt. Adminpanel neu laden.");
      onChange(data.disabled?"disabled":"available");
    }catch(e){setError(e.message);}
    finally{setSaving(false);}
  }
  return <div className="mb-3 rounded border p-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <strong>KI-Modellbenchmark · {visible?"verfügbar":"deaktiviert"}</strong>
      <button type="button" className={button} data-help="llm.benchmarkSwitch" disabled={locked||saving} onClick={change}>
        {visible?"Benchmark deaktivieren":"Benchmark aktivieren"}
      </button>
    </div>
    <p className="text-sm">Der Schalter steuert den Zugriff auf Katalog und Ergebnisse. Die Ausführungsfreigabe ist davon unabhängig.</p>
    {error&&<p role="alert" className="text-sm text-red-700">{error}</p>}
  </div>;
}
const field="w-full rounded border px-2 py-1";
const button="rounded border bg-white px-2 py-1 disabled:opacity-50";
const number=(n,unit="")=>Number.isFinite(n)?n.toLocaleString("de-AT",{maximumFractionDigits:2})+unit:"–";
const rate=metric=>metric.count?number(100*metric.valid/metric.count," %")+" ("+metric.valid+"/"+metric.count+")":"–";
const gib=value=>Number.isFinite(value)?(value/1073741824).toLocaleString("de-AT",{minimumFractionDigits:1,maximumFractionDigits:1})+" GiB":"–";
const mib=value=>Number.isFinite(value)?number(value/1048576," MiB"):"–";
const profileLabels={model:"Modell",server:"Server",think:"Thinking",temperature:"Temperatur",numCtx:"Kontext",numGpu:"GPU-Layer",maxTokens:"Max. Tokens",topP:"Top P",topK:"Top K",repeatPenalty:"Repeat Penalty"};
const showSetting=value=>value==null?"Auto":typeof value==="boolean"?(value?"Ein":"Aus"):String(value);
export function ProfileControl({selection,disabled,reload}){
  const [preview,setPreview]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState("");
  const {rollback,task}=selection;
  async function submit(confirm){
    if(busy||disabled)return;
    if(confirm&&!window.confirm(rollback?"Gesicherte Einstellungen für "+TASKS[task]+" wiederherstellen?":
      "Ich habe die Fachprüfung, den Einsatz auf der Zielhardware und die Modellversion geprüft. Profil für "+TASKS[task]+" produktiv übernehmen?"))return;
    setBusy(true);setError("");
    try{
      const data=await call("/profile","POST",confirm?{...selection,confirmed:true,confirmation:preview.confirmation}:selection);
      if(!confirm){setPreview(data);return;}
      if(!data.saved)throw Error("Speicherung nicht bestätigt");
      setPreview(null);
      window.alert("Einstellungen für "+TASKS[task]+" gespeichert. Bereits geöffnete Modellformulare vor dem Bearbeiten neu laden.");
      await reload();
    }catch(e){setPreview(null);setError(e.message);}
    finally{setBusy(false);}
  }
  return <div className="my-2 space-y-2">
    <button type="button" className={button} data-help="ki-benchmark.previewProfile" disabled={disabled||busy} onClick={()=>preview?setPreview(null):submit(false)}>
      {preview?"Vorschau schließen":rollback?"Rückfall prüfen · "+TASKS[task]:"Profil prüfen"}</button>
    {error&&<p role="alert" className="text-red-700">{error}</p>}
    {preview&&<div className="min-w-72 rounded border bg-gray-50 p-2">
      <strong>{TASKS[task]} · {rollback?"Rückfall":"Profilübernahme"}</strong>
      <p className="break-all">Lauf {preview.runId}</p>
      {!rollback&&<p>Vollständig fachlich geprüft. Qualitätskriterien erfüllt. Zeitdifferenz zur Basis (Median) {number(preview.deltaMs," ms")}. Vorherige Einstellungen werden gesichert.</p>}
      <table className="w-full text-left"><thead><tr><th>Parameter</th><th>Aktuell</th><th>Danach</th></tr></thead>
        <tbody>{Object.entries(profileLabels).map(([k,label])=><tr key={k} className={preview.before[k]!==preview.after[k]?"font-bold":""}>
          <td>{label}</td><td className="break-all">{showSetting(preview.before[k])}</td><td className="break-all">{showSetting(preview.after[k])}</td>
        </tr>)}</tbody></table>
      <button type="button" className={button} data-help="ki-benchmark.confirmProfile" disabled={disabled||busy} onClick={()=>submit(true)}>
        {rollback?"Gesicherte Einstellungen wiederherstellen":"Profil produktiv übernehmen"}</button>
    </div>}
  </div>;
}
function RunComparison({groups,runId,disabled,status,reload}){
  if(!groups.length)return <p>Keine Testfälle im Laufplan.</p>;
  const taskLabel=g=>g.simulationPhase==="experimental"?"ScenarioPack (experimentell)":g.task;
  const tasks=[...new Set(groups.map(taskLabel))];
  return <div className="w-full min-w-0 space-y-3">
    {tasks.map(task=><div key={task} className="overflow-x-auto">
      <table className="w-full text-left text-xs tabular-nums">
        <caption className="py-2 text-left text-sm font-medium">{TASKS[task]||task}</caption>
        <thead className="border-y bg-gray-50"><tr>{["Modell und Profil","Fälle","Format erst / final","Fachlich bestanden","Pflichtfälle","Laufzeit p50 / p95","Systemmaximum","Vergleich zur Basis"].map(label=><th key={label} scope="col" className="px-2 py-2">{label}</th>)}</tr></thead>
        <tbody>{groups.filter(g=>taskLabel(g)===task).map((g,index)=><tr key={index} className="border-b align-top">
          <th scope="row" className="min-w-40 px-2 py-2 font-normal"><strong className="break-all">{g.modelName}</strong>
            <div className="break-all">{g.serverId} · {g.profileLabel||"Standardprofil"}</div>
            <details className="max-w-60 break-all"><summary data-help="ki-benchmark.identity" className="cursor-pointer underline">Versionen</summary>
              <p>Digest {g.digest}</p><p>Ollama {g.versions.join(", ")||"–"}</p><p>Profil {g.profiles.join(", ")||g.profileId||"–"}</p>
              {g.knowledge&&<p>Wissensbasis {g.knowledge.documents} Dokumente, {g.knowledge.chunks} Abschnitte, {g.knowledge.embedding}, Fingerabdruck {g.knowledge.digest}</p>}
              <p>Fallrevisionen {g.revisions.join(", ")||"–"}</p><p>Prompts {g.prompts.join(", ")||"–"}</p>
            </details>
          </th>
          <td className="whitespace-nowrap px-2 py-2">{g.recorded} / {g.planned}<div className={g.failures?"font-semibold text-red-700":""}>{g.failures} nicht bestanden</div></td>
          <td className="whitespace-nowrap px-2 py-2">{rate(g.first)}<div>{rate(g.final)}</div></td>
          <td className="whitespace-nowrap px-2 py-2">{rate(g.quality)}<div>{g.recorded-g.quality.count} offen</div>{g.ocr&&<div>Zeichenfehler {number(g.ocr.cer==null?null:100*g.ocr.cer," %")} · Wortfehler {number(g.ocr.wer==null?null:100*g.ocr.wer," %")}<br/>{g.ocr.exact}/{g.ocr.count} exakt · {g.ocr.falseFill} falsch befüllt · {g.ocr.omitted} ausgelassen</div>}</td>
          <td className="whitespace-nowrap px-2 py-2">{g.mandatory?<><div className={g.mandatoryFailed?"font-semibold text-red-700":""}>{g.mandatoryFailed} gescheitert</div><div>{g.mandatoryOpen} offen</div></>:"–"}</td>
          <td className="whitespace-nowrap px-2 py-2">{number(g.latency.p50," ms")}<div>{number(g.latency.p95," ms")}</div></td>
          <td className="whitespace-nowrap px-2 py-2">CPU {number(g.resource.hostCpuPercent," %")} · GPU {number(g.resource.hostGpuPercent," %")}<div>RAM {mib(g.resource.hostRamBytes)} · VRAM {mib(g.resource.hostVramBytes)}</div></td>
          <td className="min-w-36 px-2 py-2">{g.reference?"Basis":!g.comparable?(g.incomparableReason||"Nicht vergleichbar"):g.deltaMs==null?"Messung unvollständig":(g.deltaMs>0?"+":"")+number(g.deltaMs," ms p50")}
            <div>Ø {number(g.meanScore)} · {g.fullScores} vollständig · {g.reviewerKinds?.join(", ")||"offen"}</div>
            <div>{g.reviewEligible?"Manuelle Prüfung möglich":"Keine Empfehlung"}</div>
            {status?.executionAvailable&&["chat","summarization"].includes(g.task)&&g.reviewEligible&&
              !groups.some(other=>other.reviewEligible&&other.meanScore===g.meanScore&&other.fullScores===g.fullScores&&other.deltaMs!=null&&other.deltaMs<g.deltaMs)&&!status.rollbackTasks?.includes(g.task)&&
              <ProfileControl key={runId+g.profileId+g.modelName} selection={{runId,index:groups.indexOf(g),task:g.task,rollback:false}} disabled={disabled} reload={reload}/>}</td>
        </tr>)}</tbody>
      </table>
    </div>)}
    <p className="text-xs text-gray-600">Ein Strich bedeutet, dass kein Messwert vorliegt. Die Systemwerte umfassen alle Prozesse. Eine negative Zeitdifferenz bedeutet eine kürzere mittlere Laufzeit (Median). Die Modellkonfiguration bleibt unverändert.</p>
  </div>;
}

const phases={starting:"Startprüfung",accepted:"Start angefordert",running:"Läuft",pausing:"Pause angefordert",paused:"Pausiert",
  aborting:"Abbruch angefordert",aborted:"Abgebrochen",cleaning:"Bereinigung",completed:"Abgeschlossen",failed:"Fehlgeschlagen",recovery:"Wiederherstellung erforderlich"};
const runModes={
  "operations/long":"Hochwasserübung · 100 Schritte",
  "operations/experimental":"ScenarioPack · 21 unabhängige Protokollfälle",
  "operations/pack-course":"ScenarioPack · durchgehender Verlauf mit 36 Takten",
  "chat/quick":"Stabschat · Kurztest mit 10 Fällen",
  "chat/full":"Stabschat · alle Standardfälle",
  "chat/knowledge-quick":"Stabschat · mit Wissensbasis · Kurztest",
  "chat/knowledge-full":"Stabschat · mit Wissensbasis · alle Standardfälle",
  "summarization/quick":"Zusammenfassung · Kurztest mit 10 Fällen",
  "summarization/full":"Zusammenfassung · alle Standardfälle",
  "analysis/quick":"Lageanalyse · Kurztest mit 10 Fällen",
  "analysis/full":"Lageanalyse · alle Standardfälle",
  "situation-question/quick":"Lagefragen · Kurztest mit 10 Fällen",
  "situation-question/full":"Lagefragen · alle Standardfälle",
  "situation-question/operational-quick":"Lagefragen · mit Einsatzdaten · Kurztest",
  "situation-question/operational-full":"Lagefragen · mit Einsatzdaten · alle Standardfälle",
  "situation-question/knowledge-quick":"Lagefragen · mit Wissensbasis · Kurztest",
  "situation-question/knowledge-full":"Lagefragen · mit Wissensbasis · alle Standardfälle",
  "rag/quick":"Geo-Suche · Kurztest mit 10 Fällen",
  "rag/full":"Geo-Suche · alle Standardfälle",
  "start/quick":"Simulationsstart · Kurztest mit 10 Fällen",
  "start/full":"Simulationsstart · alle Standardfälle",
  "operations/quick":"Einzelne Simulationsschritte · Kurztest mit 10 Fällen",
  "operations/full":"Einzelne Simulationsschritte · alle Standardfälle",
  "scan/scan":"Meldezettel-Scan · alle aktiven Feldreferenzen",
  "chat/custom":"Stabschat · aktive eigene Fälle",
  "summarization/custom":"Zusammenfassung · aktive eigene Fälle",
  "analysis/custom":"Lageanalyse · aktive eigene Fälle",
  "situation-question/custom":"Lagefragen · aktive eigene Fälle"
};
export function ExerciseControls({runs,locked,busy,reload,onActive,coverage=[],customCounts={},control}){
  const [live,setLive]=useState(null),[pending,setPending]=useState(false),[error,setError]=useState("");
  const [selection,setSelection]=useState("operations/long");
  const [task,mode]=selection.split("/");
  const [sweep,setSweep]=useState("baseline");
  const maxVariants=1+(benchmarkSweeps[sweep][1]?.length||0);
  const [inventory,setInventory]=useState(null),[models,setModels]=useState([]),[repetitions,setRepetitions]=useState("1");
  // Single standard steps exclude the 21 separate ScenarioPack cases.
  const steps=mode==="experimental"?21:mode==="pack-course"?36:mode==="long"?100:["quick","knowledge-quick","operational-quick"].includes(mode)?10:["custom","scan"].includes(mode)?(customCounts[task]??0):
    Math.max(0,(coverage.find(c=>c.task===task)?.provided??0)-(task==="operations"?21:0));
  const maxSteps=steps*maxVariants*(models.length+1);
  const maxRepetitions=maxSteps>0?Math.min(100,Math.floor(10000/maxSteps)):0;
  const [revision,setRevision]=useState(0);
  const controller=useRef(null),previous=useRef(false),sending=useRef(false);
  useEffect(()=>{
    const request=new AbortController();
    controller.current=request;
    return ()=>request.abort();
  },[]);
  useEffect(()=>{
    let timer;
    const poll=new AbortController();
    async function read(){
      try{
        const data=await call("/execution","GET",undefined,poll.signal);
        if(poll.signal.aborted)return;
        setLive(data);
        if(previous.current)setError("");
        const running=!!(data.active||data.maintenance||data.queue);
        onActive(running);
        const refresh=previous.current&&!running;
        previous.current=running;
        if(refresh)await reload(poll.signal);
        if(running&&!poll.signal.aborted)timer=setTimeout(read,2500);
      }catch(e){
        if(poll.signal.aborted)return;
        setLive(null);setError(e.message);
        if(previous.current)timer=setTimeout(read,5000);
      }
    }
    read();
    return ()=>{poll.abort();clearTimeout(timer);};
  },[revision,runs]);
  const active=live?.active,job=active||(live?.queue?.waiting?null:live?.last);
  const nameOf=id=>{const run=runs.find(r=>r.id===id);return run?runLabel(run):id;};
  const blocked=locked||busy||pending||!live||!!active||!!live.maintenance||!!live.queue;
  // The run list outside this section offers "Starten" for planned runs.
  const latestSend=useRef(null);
  useEffect(()=>{latestSend.current=send;});
  useEffect(()=>{control({blocked,start:id=>latestSend.current?.("start",id),queue:(rows,continueOnFailure)=>latestSend.current?.("queue",{rows,continueOnFailure})});},[blocked]);
  useEffect(()=>()=>control(null),[]);
  async function inspect(serverId,offset=0){
    if(sending.current||blocked)return;
    const signal=controller.current.signal;
    sending.current=true;setPending(true);setError("");
    try{
      const data=await call("/models","POST",serverId?{task,serverId,offset}:{task},signal);
      if(!signal.aborted)setInventory(data);
    }catch(e){if(!signal.aborted)setError(e.message);}
    finally{sending.current=false;setPending(false);}
  }
  async function send(action,id){
    if(sending.current||!controller.current||controller.current.signal.aborted)return;
    if(action==="start"&&!window.confirm(benchmarkStartQuestion(nameOf(id))))return;
    if(action==="queue"&&!window.confirm(queueQuestion(id.rows,id.continueOnFailure)))return;
    if(action==="abort"&&!window.confirm("Lauf kontrolliert abbrechen? Ein abgebrochener Lauf kann nicht fortgesetzt werden."))return;
    const signal=controller.current.signal;
    sending.current=true;setPending(true);setError("");
    try{
      if(action==="prepare"){
        const candidates=models;
        await call("/prepare","POST",{mode,tasks:[task],repetitions:Number(repetitions),candidates,...benchmarkSweep(sweep)},signal);
        await reload(signal);
      }else if(action==="queue"){
        await call("/queue","POST",{runIds:id.rows.map(run=>run.id),continueOnFailure:id.continueOnFailure,externalWritersConfirmed:true},signal);
        previous.current=true;onActive(true);setLive(null);
      }else{
        // OK in the start dialog also confirms that no program outside ESAS
        // writes to the databases (replaces EINFO_EXTERNAL_WRITERS=0).
        await call("/runs/"+encodeURIComponent(id)+"/"+action,"POST",action==="start"?{externalWritersConfirmed:true}:undefined,signal);
        previous.current=true;onActive(true);setLive(null);
      }
    }catch(e){if(!signal.aborted)setError(e.message);}
    finally{sending.current=false;setPending(false);setRevision(n=>n+1);}
  }
  return <section className="space-y-2 rounded border p-3">
    <h3 className="font-semibold">Modellläufe planen und steuern</h3>
    <details><summary data-help="ki-benchmark.conditions" className="cursor-pointer">Voraussetzungen für den Start</summary><p>Nur ohne aktiven Stab (Normalbetrieb oder beendeter Stab) und ohne Demomodus. Fetcher, Chatbot und Worker werden beim Start automatisch gestoppt und nach dem Lauf wieder gestartet; geladene Modelle auf dem Modellserver werden entladen. Scan und Sicherung müssen abgeschlossen sein. Datenbankprogramme wie psql oder pgAdmin schließen.</p></details>
    {error&&<p role="alert" className="text-red-700">{error}</p>}
    {!live&&<p role="status">Laufstatus wird geprüft. Bei Verbindungsfehlern den Status erneut abrufen.</p>}
    {job&&<div role="status" className="break-words">
      <strong>{phases[job.phase]||job.phase}</strong> · {nameOf(job.runId)}
      {!!job.total&&<div><progress max={job.total} value={job.nextIndex??0}/> {job.nextIndex??0} / {job.total}
        {job.currentModel&&<span> · {job.currentModel} auf {job.currentServerId} · {job.currentCaseId}</span>}
        {active&&Number.isFinite(job.estimatedRemainingMs)&&<span> · ca. {Math.ceil(job.estimatedRemainingMs/60000)} min verbleibend</span>}</div>}
      {jobFailure(job).map(line=><p key={line}>{line}</p>)}
    </div>}
    {queueLines(live,nameOf).map(line=><p key={line} role="status" data-testid="ki-benchmark-queue">{line}</p>)}
    {live?.maintenance?.recoveryRequired&&<p role="alert">Sperre bleibt bestehen. Systemadministration muss die Wiederherstellung prüfen.</p>}
    <div className="flex flex-wrap gap-2">
      <button type="button" className={button} data-help="ki-benchmark.poll" disabled={pending} onClick={()=>{setError("");setRevision(n=>n+1);}}>Laufstatus abrufen</button>
      {active&&<>
        <button type="button" className={button} data-help="ki-benchmark.pause" disabled={pending||["pausing","aborting","cleaning"].includes(active.phase)} onClick={()=>send("pause",active.runId)}>Pausieren</button>
        <button type="button" className={button} data-help="ki-benchmark.abort" disabled={pending||active.phase==="aborting"} onClick={()=>send("abort",active.runId)}>Abbrechen</button>
      </>}
      {!active&&live?.queue?.current&&<button type="button" className={button} data-help="ki-benchmark.queueStop" disabled={pending} onClick={()=>send("pause",live.queue.current)}>{live.queue.single?"Start abbrechen":"Warteschlange beenden"}</button>}
    </div>
    {!active&&!live?.maintenance&&!live?.queue&&<>
      <p>Das konfigurierte Modell der ausgewählten Aufgabe wird immer geprüft. Für weitere Modelle „Server abrufen“ wählen. Bis zu 32 Vergleichsmodelle und 128 Modell- und Parameterkombinationen sind möglich.</p>
      <div className="flex flex-wrap items-end gap-2">
        <label>Aufgabe und Umfang<select className={field} data-help="ki-benchmark.mode" disabled={blocked} value={selection} onChange={e=>{setSelection(e.target.value);setModels([]);setInventory(null);setSweep("baseline");}}>
          {Object.entries(runModes).map(([key,label])=><option key={key} value={key}>{label}</option>)}
        </select></label>
        <label>Parametervergleich<select className={field} data-help="ki-benchmark.sweep" disabled={blocked||task==="scan"} value={sweep} onChange={e=>setSweep(e.target.value)}>
          {Object.entries(benchmarkSweeps).map(([key,[label]])=><option key={key} value={key}>{label}</option>)}
        </select></label>
        <button type="button" className={button} data-help="ki-benchmark.servers" disabled={blocked} onClick={()=>inspect()}>Server abrufen</button>
        {inventory&&<>
          <label>Modellserver<select className={field} data-help="ki-benchmark.server" disabled={blocked} value={inventory.serverId||""} onChange={e=>inspect(e.target.value)}>
            <option value="" disabled>Server auswählen</option>
            {inventory.servers.map(s=><option key={s.id} value={s.id}>{s.label} · {s.id}</option>)}
          </select></label>
          {inventory.serverId&&<button type="button" className={button} data-help="ki-benchmark.refreshModels" disabled={blocked} onClick={()=>inspect(inventory.serverId)}>Modelle aktualisieren</button>}
        </>}
        <label>Wiederholungen<input className={field} data-help="ki-benchmark.repetitions" type="number" min="1" max={maxRepetitions} disabled={blocked} value={repetitions} onChange={e=>setRepetitions(e.target.value)}/></label>
        <button type="button" className={button} data-help="ki-benchmark.prepare" disabled={blocked||maxVariants*(models.length+1)>128||!Number.isInteger(Number(repetitions))||Number(repetitions)<1||Number(repetitions)>maxRepetitions} onClick={()=>send("prepare")}>Lauf planen</button>
      </div>
      {inventory&&<div className="space-y-2 rounded border p-2">
        <p>Basis · {inventory.baseline.name} auf {inventory.baseline.serverId} · Zeitlimit {number(inventory.baseline.timeoutMs/1000," s")}</p>
        {inventory.serverId&&<>
          <p>Ollama {inventory.version} · {inventory.excluded} ausgeschlossen oder nicht prüfbar · {models.length} ausgewählt</p>
          {!inventory.models.length&&<p>Keine geeigneten Vergleichsmodelle auf dieser Seite.</p>}
          {inventory.models.length>0&&<table className="w-full text-left text-sm" data-testid="ki-benchmark-models">
            <thead className="border-b bg-gray-50"><tr><th scope="col" className="px-2 py-1">Modell</th><th scope="col" className="px-2 py-1">Größe</th><th scope="col" className="px-2 py-1">Quantisierung</th><th scope="col" className="px-2 py-1">Denkmodus</th></tr></thead>
            <tbody>{inventory.models.map(m=>{
            const checked=models.some(c=>c.serverId===inventory.serverId&&c.name===m.name);
            const base=inventory.serverId===inventory.baseline.serverId&&[inventory.baseline.name,inventory.baseline.name+":latest"].includes(m.name);
            return <tr key={m.inventoryId} className={"border-b"+(checked||base?" bg-blue-50":"")}>
              <th scope="row" className="px-2 py-1 font-normal"><label className="flex items-center gap-2"><input type="checkbox" data-help="ki-benchmark.model" checked={checked||base} disabled={blocked||base||!checked&&models.length>=32}
                onChange={e=>setModels(e.target.checked?[...models,{task,serverId:inventory.serverId,name:m.name,inventoryId:m.inventoryId}]:models.filter(c=>c.serverId!==inventory.serverId||c.name!==m.name))}/>
                <span className="break-all" title={"Kennung "+m.digest.slice(0,12)}><b>{m.name}</b>{base?" (Basis, immer geprüft)":""}</span></label></th>
              <td className="whitespace-nowrap px-2 py-1">{gib(m.size)}</td><td className="px-2 py-1">{m.quantization||"–"}</td><td className="px-2 py-1">{m.thinking?"möglich":"–"}</td>
            </tr>;
            })}</tbody></table>}
          {inventory.nextOffset!=null&&<button type="button" className={button} data-help="ki-benchmark.nextModels" disabled={blocked} onClick={()=>inspect(inventory.serverId,inventory.nextOffset)}>Weitere Modelle prüfen</button>}
        </>}
      </div>}
      {models.length>0&&<div className="flex flex-wrap items-center gap-2"><span>Zum Vergleich ausgewählt:</span>{models.map(m=><button type="button" className={button} data-help="ki-benchmark.removeModel" disabled={blocked} key={m.serverId+m.inventoryId} onClick={()=>setModels(models.filter(c=>c!==m))}>{m.name} · {m.serverId} entfernen</button>)}</div>}
      {mode?.startsWith("knowledge-")&&<p className="rounded border bg-amber-50 p-2">Verwendet den aktuellen Wissensindex und das eingestellte Embedding-Modell. Nach „Indexierung starten“ einen neuen Lauf planen. Das Prüfpaket enthält Auszüge der Wissensbasis und ist vertraulich.</p>}
      {["chat","rag"].includes(task)&&<p className="rounded border bg-amber-50 p-2">Misst die Chatbot-Seite (Port 3100), nicht den Lage-Chat in ESAS. Dafür „Lagefragen · mit Einsatzdaten“ und „Lagefragen · mit Wissensbasis“ wählen.</p>}
      {mode?.startsWith("operational-")&&<p>Erfundene Übungslage mit 17 offenen Einsatzstellen und 60 Meldungen, aufbereitet wie im Lage-Chat. Enthalten sind nur Fragen, die ESAS nicht selbst beantwortet.</p>}
      {task==="scan"&&<p className="rounded border bg-amber-50 p-2">{steps?`${steps} aktive Feldreferenzen.`:"Zuerst unten Meldezettel importieren."} Es laufen nur Modelle mit Bilderkennung, jeweils mit den eingestellten Scan-Parametern. Ein Prüfpaket gibt es dafür nicht, die Bilder bleiben in ESAS.</p>}
      {mode==="pack-course"&&<p>Fiktives Hochwasser über sechs Stunden. Pegel, Dammstatus und Meldungen schreibt ESAS fort, das Modell beantwortet je Takt die offene Rückfrage. Die 21 Einzelfälle sind eine eigene Gruppe.</p>}
      <p className="text-xs">Bis zu {maxSteps} Schritte je Wiederholung. Maximal {maxRepetitions} Wiederholungen. Identische Profile werden nur einmal eingeplant. Die genaue Schrittzahl erscheint nach der Planung.</p>
    </>}
  </section>;
}

export function CaseReview({run,locked,onSaved}){
  const [index,setIndex]=useState(0),[detail,setDetail]=useState(null),[error,setError]=useState("");
  const [score,setScore]=useState("");
  const [facts,setFacts]=useState(""),[context,setContext]=useState(""),[note,setNote]=useState("");
  const [saving,setSaving]=useState(false),[revision,setRevision]=useState(0),[dirty,setDirty]=useState(false);
  const savingRef=useRef(false);
  const url="/runs/"+encodeURIComponent(run.id)+"/reviews/"+index;
  useEffect(()=>{
    const request=new AbortController();
    setDetail(null);setError("");setDirty(false);setScore("");setFacts("");setContext("");setNote("");
    if(!locked)call(url,"GET",undefined,request.signal).then(data=>{
      if(request.signal.aborted)return;
      if(data.id!==run.id||data.index!==index||data.total!==run.total)throw Error("Falsche Fallzuordnung");
      setDetail(data);
      setScore(String(data.score??""));
      setFacts(data.factsValid==null?"":String(data.factsValid));
      setContext(data.contextValid==null?"":String(data.contextValid));
      setNote(data.note??"");
    }).catch(e=>{if(!request.signal.aborted)setError(e.message);});
    return ()=>request.abort();
  },[url,revision,locked,run.id,index,run.total]);
  if(locked)return null;
  const current=detail?.index===index&&detail?.id===run.id?detail:null;
  const canSave=current&&dirty&&score!==""&&facts&&context&&note.trim()&&!saving;
  function change(next){
    if(!savingRef.current&&(!dirty||window.confirm("Ungespeicherte Bewertung verwerfen?")))setIndex(next);
  }
  async function save(){
    if(!canSave||savingRef.current)return;
    savingRef.current=true;setSaving(true);setError("");
    try{
      const data=await call(url,"POST",{revision:current.revision,score:Number(score),factsValid:facts==="true",contextValid:context==="true",note:note.trim()});
      if(data.revision!==current.revision+1)throw Error("Revision nicht bestätigt");
      setDirty(false);setRevision(n=>n+1);onSaved();
    }catch(e){setError(e.message);}
    finally{savingRef.current=false;setSaving(false);}
  }
  return <section className="w-full min-w-0 space-y-3 rounded border bg-gray-50 p-3">
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" className={button} data-help="ki-benchmark.prevReview" disabled={!index||saving} onClick={()=>change(index-1)}>Zurück</button>
      <strong>Fall {index+1} von {run.total}</strong>
      <button type="button" className={button} data-help="ki-benchmark.nextReview" disabled={index+1>=run.total||saving} onClick={()=>change(index+1)}>Weiter</button>
    </div>
    {error&&<p role="alert" className="text-red-700">{error}</p>}
    {!current&&!error&&<p role="status">Lade Fall …</p>}
    {current&&<>
      <p className="break-all">{current.caseId} · {current.model} auf {current.server} · {current.version}</p>
      <div className="grid gap-3 md:grid-cols-2">
        <div className="min-w-0 space-y-2 break-words"><strong>Auftrag</strong><p className="whitespace-pre-wrap">{current.prompt}</p>
          <strong>Prüfkriterium</strong><p>{current.criterion}</p>
          {!!current.expectedFacts?.length&&<p>Referenzfakten · {current.expectedFacts.join(" · ")}</p>}
          {current.reference!=null&&<p className="whitespace-pre-wrap">Solltext · {current.reference||"(leer)"}</p>}
        </div>
        <div className="min-w-0"><strong>Modellantwort · vertraulich</strong>
          <pre className="max-h-80 overflow-auto whitespace-pre-wrap break-words rounded bg-white p-2 text-xs">{current.answer||"(leer)"}</pre>
        </div>
      </div>
      {!current.completed&&<p className="text-red-700">Antwort unvollständig. Die Fachprüfung hebt technische Fehler nicht auf.</p>}
      {["start","operations"].includes(current.task)&&<p>Erstes Format / finales Format / Rücknahme · {[current.firstSchemaValid,current.finalSchemaValid,current.rollbackVerified].map(v=>v===true?"bestätigt":v===false?"fehlgeschlagen":"offen").join(" / ")}</p>}
      <p role="status">{current.revision?"Revision "+current.revision+" · "+current.reviewerLabel+" · Admin "+current.actor+" · "+new Date(current.reviewedAt).toLocaleString("de-AT"):"Noch nicht fachlich geprüft"}</p>
      <div className="grid gap-2 md:grid-cols-2">
        <label>Fachliche Qualität<select className={field} data-help="ki-benchmark.reviewScore" disabled={saving} value={score} onChange={e=>{setScore(e.target.value);setDirty(true);}}>
          <option value="">Bitte bewerten</option><option value="0">0 – falsch</option><option value="1">1 – wesentliche Lücken</option>
          <option value="2">2 – kleine Lücken</option><option value="3">3 – vollständig richtig</option>
        </select></label>
        <label>Fakten vollständig und korrekt<select className={field} data-help="ki-benchmark.reviewFacts" disabled={saving} value={facts} onChange={e=>{setFacts(e.target.value);setDirty(true);}}><option value="">Bitte prüfen</option><option value="true">Ja</option><option value="false">Nein</option></select></label>
        <label>Kontext und Prüfkriterium erfüllt<select className={field} data-help="ki-benchmark.reviewContext" disabled={saving} value={context} onChange={e=>{setContext(e.target.value);setDirty(true);}}><option value="">Bitte prüfen</option><option value="true">Ja</option><option value="false">Nein</option></select></label>
      </div>
      <label className="block">Begründung<textarea className={field} data-help="ki-benchmark.reviewNote" maxLength={1000} disabled={saving} value={note} onChange={e=>{setNote(e.target.value);setDirty(true);}}/></label>
      <button type="button" className={button} data-help="ki-benchmark.saveReview" disabled={!canSave} onClick={save}>Fachprüfung speichern</button>
    </>}
  </section>;
}

export default function BenchmarkAdminPanel({id,locked=false}){
  const [running,setRunning]=useState(false);
  const [review,setReview]=useState(null),[selected,setSelected]=useState(()=>new Set()),[control,setControl]=useState(null);
  const [comparison,setComparison]=useState(null);
  const [catalog,setCatalog]=useState(null),[runs,setRuns]=useState([]),[deletable,setDeletable]=useState(false),[status,setStatus]=useState(null);
  const [draft,setDraft]=useState(empty),[editing,setEditing]=useState(null),[filter,setFilter]=useState(""),[busy,setBusy]=useState(false),[error,setError]=useState("");
  const caseRef=useRef(null); // opened when a stored case is edited
  const inputRef=useRef(null),requestRef=useRef(null),busyRef=useRef(false),imageGeneration=useRef(0);
  const update=(key,value)=>setDraft(prev=>({...prev,[key]:value}));
  async function reload(signal){
    const [a,b,c]=await Promise.all([call("","GET",undefined,signal),call("/catalog","GET",undefined,signal),call("/runs","GET",undefined,signal)]);
    if(signal?.aborted)return;
    setStatus(a);setCatalog(b);setRuns(c.runs);setDeletable(c.deletable===true);setComparison(null);
  }
  useEffect(()=>{
    const controller=new AbortController();requestRef.current=controller;
    reload(controller.signal).catch(e=>{if(!controller.signal.aborted)setError(e.message);});
    return ()=>{controller.abort();imageGeneration.current++;};
  },[]);
  async function operate(fn){
    if(busyRef.current)return;busyRef.current=true;setBusy(true);setError("");
    try{await fn();await reload(requestRef.current?.signal);}
    catch(e){setError(e.message);}
    finally{busyRef.current=false;setBusy(false);}
  }
  // Downloads change nothing: no reload, open review drafts stay.
  async function fetchFile(fn){
    if(busyRef.current)return;busyRef.current=true;setBusy(true);setError("");
    try{await fn();}
    catch(e){setError(e.message);}
    finally{busyRef.current=false;setBusy(false);}
  }
  async function compare(id){
    if(busyRef.current)return;
    if(comparison?.runId===id){setComparison(null);return;}
    busyRef.current=true;setBusy(true);setError("");setComparison(null);
    const signal=requestRef.current?.signal;
    try{
      const data=await call("/runs/"+encodeURIComponent(id)+"/comparison","GET",undefined,signal);
      if(!signal?.aborted&&data.runId===id)setComparison(data);
    }catch(error){if(!signal?.aborted)setError(error.message);}
    finally{busyRef.current=false;if(!signal?.aborted)setBusy(false);}
  }
  function reset(){
    imageGeneration.current++;setEditing(null);setDraft(empty());if(inputRef.current)inputRef.current.value="";
  }
  function edit(row){
    const d=row.definition;imageGeneration.current++;
    setEditing({id:row.id,version:d.version});
    if(caseRef.current){caseRef.current.open=true;caseRef.current.scrollIntoView({block:"nearest"});}
    setDraft({...empty(),task:d.task,group:d.group,prompt:d.prompt,criterion:d.criterion,expectedFacts:(d.expectedFacts||[]).join("\n"),mandatory:d.mandatory===true,fieldKey:d.context?.fieldKey||"information",context:d.context?JSON.stringify(d.context,null,2):"",reference:d.reference||""});
    if(inputRef.current)inputRef.current.value="";
  }
  async function image(file){
    const generation=++imageGeneration.current;
    setDraft(prev=>({...prev,image:"",confirmRealScan:false,confirmPrivacy:false,confirmReference:false}));setError("");
    if(!file)return;
    if(!["image/png","image/jpeg"].includes(file.type)||file.size>7*1024*1024){setError("JPEG oder PNG bis 7 MiB auswählen.");return;}
    const reader=new FileReader();
    reader.onload=()=>{if(generation===imageGeneration.current)update("image",String(reader.result).split(",")[1]||"");};
    reader.onerror=()=>{if(generation===imageGeneration.current)setError("Bild konnte nicht gelesen werden.");};
    reader.readAsDataURL(file);
  }
  async function save(){
    await operate(async()=>{
      const {expectedFacts,context,fieldKey,...rest}=draft;
      const definition={...rest,expectedFacts:expectedFacts.split("\n").map(x=>x.trim()).filter(Boolean)};
      if(draft.task==="scan")definition.context={scanFormat:"field-crop",fieldKey};
      else if(context.trim())definition.context=JSON.parse(context);
      if(editing)await call("/cases/"+editing.id,"PUT",{expectedVersion:editing.version,definition});
      else await call("/cases","POST",definition);
      reset();
    });
  }
  async function removeRun(run){
    const result=await call("/runs/"+encodeURIComponent(run.id),"DELETE");
    if(result.deleted!==true)throw Error("Löschen nicht bestätigt. Liste neu laden.");
    if(review===run.id)setReview(null);
  }
  const disabled=locked||busy||running,scan=draft.task==="scan",canSave=benchmarkCaseCanSave(draft,{disabled});
  const selection={ids:selected,deletable,disabled,
    set:(rows,on)=>setSelected(prev=>{const next=new Set(prev);for(const run of rows)on?next.add(run.id):next.delete(run.id);return next;}),
    // Failed runs stay selected; the message survives the following reload.
    remove:rows=>operate(async()=>{setError(deleteSummary(await deleteRuns(rows,removeRun)));})};
  return <AdminSection helpId="ki-benchmark" id={id} title="KI-Modellbenchmark (Zusatzmodul)" description="Katalog und geprüfte Referenzen pflegen, Laufhistorie einsehen und Messwerte exportieren. Eine Profilübernahme erfordert eine gesonderte Bestätigung.">
    <div className="space-y-4 text-sm">
      {error&&<p role="alert" className="text-red-700">{error}</p>}
      {status?.rollbackTasks?.map(task=><ProfileControl key={task} selection={{task,rollback:true}} disabled={disabled} reload={reload}/>)}
      {status?.execution&&<div className="space-y-2 rounded border p-2" data-testid="ki-benchmark-grant">
        <p>Ausführungsfreigabe: <b>{status.execution.granted?"freigegeben":"gesperrt"}</b>{status.execution.lastChange?<> – letzte Änderung {new Date(status.execution.lastChange.changedAt).toLocaleString("de-AT")} durch {grantActor(status.execution.lastChange)} ({status.execution.lastChange.enabled?"freigegeben":"gesperrt"})</>:" – noch keine protokollierte Änderung"}.</p>
        {status.execution.adminPanel?<button type="button" className={button} data-help="ki-benchmark.grant" disabled={busy||running||(!status.execution.granted&&locked)}
          onClick={()=>{const enabled=!status.execution.granted;if(window.confirm(benchmarkGrantQuestion(enabled)))operate(()=>call("/execution-grant","PUT",{enabled}));}}>
          {status.execution.granted?"Ausführung sperren":"Ausführung freigeben"}</button>
          :<p>Freigabe im Adminpanel nach Aktualisierung mit <code>sudo bash script/deploy.sh --mit-benchmark</code>; bis dahin <code>install.sh enable</code> bzw. <code>disable</code>.</p>}
        {!status.execution.granted&&locked&&status.execution.adminPanel&&<p>Zum Freigeben zuerst den Master-Key entsperren.</p>}
      </div>}
      {status?.executionAvailable?<ExerciseControls coverage={catalog?.coverage} customCounts={Object.fromEntries(Object.keys(TASKS).map(t=>[t,(catalog?.custom??[]).filter(c=>c.enabled&&c.definition?.task===t&&(t==="scan"?c.definition.context?.scanFormat==="field-crop"&&Object.hasOwn(SCAN_FIELDS,c.definition.context.fieldKey):!Object.keys(c.definition?.context??{}).length)).length]))} runs={runs} control={setControl} locked={locked} busy={busy} reload={reload} onActive={setRunning}/>:<p className="rounded border bg-amber-50 p-2">Die Benchmark-Ausführung ist nicht freigegeben. Es werden hier keine Modelle gestartet. Mit „Ausführung freigeben“ freischalten.</p>}
      {!running&&<>
      <button data-help="ki-benchmark.refresh" type="button" className={button} disabled={busy} onClick={()=>operate(async()=>{})}>Aktualisieren</button>
      <h3 className="font-medium">Läufe und Ergebnisse</h3>
      <BenchmarkRunList runs={runs} deletable={deletable} locked={locked} busy={busy} disabled={disabled} executionAvailable={status?.executionAvailable===true}
        reviewId={review} comparisonId={comparison?.runId} onCompare={compare} onReview={runId=>setReview(review===runId?null:runId)}
        onRetry={run=>operate(()=>call("/prepare","POST",{retryOf:run.id}))}
        onDownload={(run,kind)=>fetchFile(()=>kind==="package"?download("/runs/"+encodeURIComponent(run.id)+"/review-package",runFileName(run,"_Pruefpaket.json")):
          download("/runs/"+encodeURIComponent(run.id)+"/export/"+kind,runFileName(run,(kind==="json"?"_Messwerte":"")+"."+kind)))}
        onImport={(run,file)=>operate(async()=>{
          const result=await call("/runs/"+encodeURIComponent(run.id)+"/review-package","POST",JSON.parse(await file.text()));
          window.alert(result.imported+" Bewertungen als neue Revisionen gespeichert.");
        })}
        canStart={run=>!run.outdated&&(run.exercise===true||Object.hasOwn(runModes,run.textRun))} control={status?.executionAvailable?control:null}
        onDelete={run=>operate(()=>removeRun(run))} selection={selection}
        renderDetails={run=>{
          const reviewing=review===run.id&&!locked&&run.status==="completed",comparing=comparison?.runId===run.id;
          return reviewing||comparing?<div className="min-w-0 space-y-3">
            {reviewing&&<CaseReview run={run} locked={locked} onSaved={()=>setComparison(null)}/>}
            {comparing&&<RunComparison groups={comparison.groups} runId={run.id} status={status} disabled={disabled} reload={reload}/>}
          </div>:null;
        }}/>
      {catalog&&<>
        <details className={section}><summary data-help="ki-benchmark.catalog" className={heading}>Testkatalog und eigene Fälle ({catalog.version})</summary><div className="mt-2 space-y-2">
        <div className="grid gap-1 sm:grid-cols-2">{catalog.coverage.map(c=><div key={c.task} className="rounded border p-2"><b>{TASKS[c.task]||c.task}</b> {c.provided}/{c.required} {c.provided<c.required?"– unvollständig":""}</div>)}</div>
        <label className="block">Aufgabenart filtern
          <select data-help="ki-benchmark.filter" className={field} value={filter} onChange={e=>setFilter(e.target.value)}><option value="">Alle</option>{Object.entries(TASKS).map(([v,label])=><option key={v} value={v}>{label}</option>)}</select>
        </label>
        <details><summary data-help="ki-benchmark.standard" className="cursor-pointer">Standardfälle anzeigen</summary>
          <div className="max-h-80 overflow-auto">{catalog.standard.filter(c=>!filter||c.task===filter).map(c=><article key={c.id} className="border-b p-2"><b>{c.id}</b><p>{c.prompt}</p><p className="text-gray-600">{c.criterion}</p></article>)}</div>
        </details>
        <h3 className="font-medium">Eigene Fälle / Revisionen</h3>
        {catalog.custom.filter(c=>!filter||c.definition.task===filter).map(row=><div key={row.id} className="flex flex-wrap items-center gap-2 rounded border p-2">
          <div className="min-w-0 flex-1"><b>{TASKS[row.definition.task]}</b> – {row.definition.group} {row.enabled?"(aktiv)":"(deaktiviert)"}<p className="truncate">{row.definition.prompt}</p></div>
          <button data-help="ki-benchmark.edit" type="button" className={button} disabled={disabled||!row.enabled} onClick={()=>edit(row)}>Bearbeiten</button>
          <button data-help="ki-benchmark.enabled" type="button" className={button} disabled={disabled} onClick={()=>operate(()=>call("/cases/"+row.id+"/enabled","PATCH",{expectedVersion:row.definition.version,enabled:!row.enabled}))}>{row.enabled?"Deaktivieren":"Aktivieren"}</button>
        </div>)}
        </div></details>
        {catalog.scanImport&&<details className={section}><summary data-help="ki-benchmark.importSection" className={heading}>Meldezettel importieren</summary><div className="mt-2"><BenchmarkScanImport disabled={disabled} onImported={()=>reload(requestRef.current?.signal)}/></div></details>}
        <details ref={caseRef} className={section}><summary data-help="ki-benchmark.caseSection" className={heading}>{editing?"Eigenen Testfall bearbeiten":"Eigenen Testfall anlegen"}</summary><div className="mt-2">
        <fieldset disabled={disabled} className="space-y-2 rounded border p-3">
          <legend className="px-1 font-medium">{editing?"Neue Revision erfassen":"Eigener Testfall"}</legend>
          <label className="block">Aufgabenart<select data-help="ki-benchmark.task" className={field} value={draft.task} onChange={e=>{imageGeneration.current++;setDraft(prev=>({...prev,task:e.target.value,image:"",confirmRealScan:false,confirmPrivacy:false,confirmReference:false}));if(inputRef.current)inputRef.current.value="";}}>{Object.entries(TASKS).map(([v,label])=><option key={v} value={v}>{label}</option>)}</select></label>
          <label className="block">Testgruppe<input data-help="ki-benchmark.group" className={field} value={draft.group} maxLength={200} onChange={e=>update("group",e.target.value)}/></label>
          <label className="block">Testauftrag<textarea data-help="ki-benchmark.prompt" className={field} rows={3} value={draft.prompt} maxLength={120000} onChange={e=>update("prompt",e.target.value)}/></label>
          <label className="block">Prüfkriterium<textarea data-help="ki-benchmark.criterion" className={field} rows={3} value={draft.criterion} maxLength={12000} onChange={e=>update("criterion",e.target.value)}/></label>
          <label className="block">Referenzfakten (je Zeile ein Fakt)<textarea data-help="ki-benchmark.facts" className={field} rows={3} value={draft.expectedFacts} onChange={e=>update("expectedFacts",e.target.value)}/></label>
          {!scan&&<label className="block">Testkontext (optionales JSON-Objekt)<textarea data-help="ki-benchmark.context" className={field} rows={3} value={draft.context} onChange={e=>update("context",e.target.value)}/></label>}
          <label className="flex gap-2"><input data-help="ki-benchmark.mandatory" type="checkbox" checked={draft.mandatory} onChange={e=>update("mandatory",e.target.checked)}/> Pflichtfall</label>
          {scan&&<div className="space-y-2 border rounded p-2">
            <label className="block">Feld des Ausschnitts<select data-help="ki-benchmark.fieldKey" className={field} value={draft.fieldKey} onChange={e=>update("fieldKey",e.target.value)}>{Object.entries(SCAN_FIELDS).map(([v,label])=><option key={v} value={v}>{label}</option>)}</select></label>
            <label className="block">Echter Feld-Ausschnitt (JPEG/PNG, maximal 7 MiB)<input ref={inputRef} data-help="ki-benchmark.image" type="file" accept="image/png,image/jpeg" className={field} onChange={e=>image(e.target.files?.[0])}/></label>
            <label className="block">Manuell geprüfter Solltext<textarea data-help="ki-benchmark.reference" rows={5} className={field} value={draft.reference} maxLength={100000} placeholder="Bei tatsächlich leerem Feld leer lassen und bestätigen." onChange={e=>{update("reference",e.target.value);update("confirmReference",false);}}/></label>
            <label className="flex gap-2"><input data-help="ki-benchmark.realScan" type="checkbox" checked={draft.confirmRealScan} onChange={e=>update("confirmRealScan",e.target.checked)}/> Echtheit des Scans bestätigt</label>
            <label className="flex gap-2"><input data-help="ki-benchmark.privacy" type="checkbox" checked={draft.confirmPrivacy} onChange={e=>update("confirmPrivacy",e.target.checked)}/> Datenschutz geprüft</label>
            <label className="flex gap-2"><input data-help="ki-benchmark.confirmReference" type="checkbox" checked={draft.confirmReference} onChange={e=>update("confirmReference",e.target.checked)}/> Solltext mit Original verglichen</label>
          </div>}
          <div className="flex gap-2"><button data-help="ki-benchmark.save" type="button" className={button} disabled={!canSave} onClick={save}>{editing?"Revision speichern":"Testfall anlegen"}</button><button data-help="ki-benchmark.cancel" type="button" className={button} onClick={reset}>Entwurf verwerfen</button></div>
        </fieldset></div></details>
      </>}
      {error&&<p aria-hidden="true" className="text-red-700">{error}</p>}
      </>}
    </div>
  </AdminSection>;
}
