import React,{useEffect,useRef,useState} from "react";
import {AdminSection} from "./admin/AdminSave.jsx";
import {benchmarkCaseCanSave} from "./benchmarkCaseDraft.js";

const API="/api/admin/ki-benchmark";
const TASKS={"start":"Simulationsstart","operations":"Simulationsschritte","chat":"Stabschat","situation-question":"Lagefragen","analysis":"Lageanalyse","summarization":"Zusammenfassung","scan":"Meldezettel-Scan","rag":"Wissenssuche"};
const empty=()=>({task:"chat",group:"Eigene Testfälle",prompt:"",criterion:"",expectedFacts:"",mandatory:false,context:"",reference:"",image:"",confirmRealScan:false,confirmPrivacy:false,confirmReference:false});
async function call(path="",method="GET",body,signal){
  const res=await fetch(API+path,{method,signal,credentials:"include",cache:"no-store",headers:body?{"Content-Type":"application/json"}:undefined,body:body?JSON.stringify(body):undefined});
  const data=await res.json().catch(()=>null);
  if(!res.ok||!data)throw Error(data?.error||`Benchmark nicht verfügbar (HTTP ${res.status})`);
  return data;
}
export async function benchmarkAvailable(signal){
  try{return (await call("","GET",undefined,signal)).installed===true;}catch{return false;}
}
const field="w-full rounded border px-2 py-1";
const button="rounded border bg-white px-2 py-1 disabled:opacity-50";
export default function BenchmarkAdminPanel({id,locked=false}){
  const [catalog,setCatalog]=useState(null),[runs,setRuns]=useState([]),[status,setStatus]=useState(null);
  const [draft,setDraft]=useState(empty),[editing,setEditing]=useState(null),[filter,setFilter]=useState(""),[busy,setBusy]=useState(false),[error,setError]=useState("");
  const inputRef=useRef(null),requestRef=useRef(null),busyRef=useRef(false),imageGeneration=useRef(0);
  const update=(key,value)=>setDraft(prev=>({...prev,[key]:value}));
  async function reload(signal){
    const [a,b,c]=await Promise.all([call("","GET",undefined,signal),call("/catalog","GET",undefined,signal),call("/runs","GET",undefined,signal)]);
    if(signal?.aborted)return;
    setStatus(a);setCatalog(b);setRuns(c.runs);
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
  function reset(){
    imageGeneration.current++;setEditing(null);setDraft(empty());if(inputRef.current)inputRef.current.value="";
  }
  function edit(row){
    const d=row.definition;imageGeneration.current++;
    setEditing({id:row.id,version:d.version});
    setDraft({...empty(),task:d.task,group:d.group,prompt:d.prompt,criterion:d.criterion,expectedFacts:(d.expectedFacts||[]).join("\n"),mandatory:d.mandatory===true,context:d.context?JSON.stringify(d.context,null,2):"",reference:d.reference||""});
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
      const {expectedFacts,context,...rest}=draft;
      const definition={...rest,expectedFacts:expectedFacts.split("\n").map(x=>x.trim()).filter(Boolean)};
      if(context.trim())definition.context=JSON.parse(context);
      if(editing)await call("/cases/"+editing.id,"PUT",{expectedVersion:editing.version,definition});
      else await call("/cases","POST",definition);
      reset();
    });
  }
  const disabled=locked||busy,scan=draft.task==="scan",canSave=benchmarkCaseCanSave(draft,{disabled});
  return <AdminSection helpId="ki-benchmark" id={id} title="KI-Modellbenchmark (Zusatzmodul)" description="Katalog und geprüfte Referenzen pflegen, Laufhistorie einsehen und Messwerte exportieren. Keine Änderung der produktiven KI-Konfiguration.">
    <div className="space-y-4 text-sm">
      {error&&<p role="alert" className="text-red-700">{error}</p>}
      <p className="rounded border bg-amber-50 p-2">{status?.executionAvailable?"Ausführungsdienst verfügbar.":"Die Benchmark-Ausführung ist noch nicht freigegeben. Es werden hier keine Modelle gestartet."}</p>
      <button data-help="ki-benchmark.refresh" type="button" className={button} disabled={busy} onClick={()=>operate(async()=>{})}>Aktualisieren</button>
      {catalog&&<>
        <h3 className="font-medium">Standardkatalog • {catalog.version}</h3>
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
        <fieldset disabled={disabled} className="space-y-2 rounded border p-3">
          <legend className="px-1 font-medium">{editing?"Neue Revision erfassen":"Eigener Testfall"}</legend>
          <label className="block">Aufgabenart<select data-help="ki-benchmark.task" className={field} value={draft.task} onChange={e=>{imageGeneration.current++;setDraft(prev=>({...prev,task:e.target.value,image:"",confirmRealScan:false,confirmPrivacy:false,confirmReference:false}));if(inputRef.current)inputRef.current.value="";}}>{Object.entries(TASKS).map(([v,label])=><option key={v} value={v}>{label}</option>)}</select></label>
          <label className="block">Testgruppe<input data-help="ki-benchmark.group" className={field} value={draft.group} maxLength={200} onChange={e=>update("group",e.target.value)}/></label>
          <label className="block">Testauftrag<textarea data-help="ki-benchmark.prompt" className={field} rows={3} value={draft.prompt} maxLength={120000} onChange={e=>update("prompt",e.target.value)}/></label>
          <label className="block">Prüfkriterium<textarea data-help="ki-benchmark.criterion" className={field} rows={3} value={draft.criterion} maxLength={12000} onChange={e=>update("criterion",e.target.value)}/></label>
          <label className="block">Referenzfakten (je Zeile ein Fakt)<textarea data-help="ki-benchmark.facts" className={field} rows={3} value={draft.expectedFacts} onChange={e=>update("expectedFacts",e.target.value)}/></label>
          <label className="block">Testkontext (optionales JSON-Objekt)<textarea data-help="ki-benchmark.context" className={field} rows={3} value={draft.context} onChange={e=>update("context",e.target.value)}/></label>
          <label className="flex gap-2"><input data-help="ki-benchmark.mandatory" type="checkbox" checked={draft.mandatory} onChange={e=>update("mandatory",e.target.checked)}/> Pflichtfall</label>
          {scan&&<div className="space-y-2 border rounded p-2">
            <label className="block">Echtes Scan-Bild (JPEG/PNG, maximal 7 MiB)<input ref={inputRef} data-help="ki-benchmark.image" type="file" accept="image/png,image/jpeg" className={field} onChange={e=>image(e.target.files?.[0])}/></label>
            <label className="block">Manuell geprüfter Solltext<textarea data-help="ki-benchmark.reference" rows={5} className={field} value={draft.reference} maxLength={100000} placeholder="Bei tatsächlich leerem Feld leer lassen und bestätigen." onChange={e=>{update("reference",e.target.value);update("confirmReference",false);}}/></label>
            <label className="flex gap-2"><input data-help="ki-benchmark.realScan" type="checkbox" checked={draft.confirmRealScan} onChange={e=>update("confirmRealScan",e.target.checked)}/> Echtheit des Scans bestätigt</label>
            <label className="flex gap-2"><input data-help="ki-benchmark.privacy" type="checkbox" checked={draft.confirmPrivacy} onChange={e=>update("confirmPrivacy",e.target.checked)}/> Datenschutz geprüft</label>
            <label className="flex gap-2"><input data-help="ki-benchmark.confirmReference" type="checkbox" checked={draft.confirmReference} onChange={e=>update("confirmReference",e.target.checked)}/> Solltext mit Original verglichen</label>
          </div>}
          <div className="flex gap-2"><button data-help="ki-benchmark.save" type="button" className={button} disabled={!canSave} onClick={save}>{editing?"Revision speichern":"Testfall anlegen"}</button><button data-help="ki-benchmark.cancel" type="button" className={button} onClick={reset}>Entwurf verwerfen</button></div>
        </fieldset>
      </>}
      <h3 className="font-medium">Läufe und Ergebnisexport</h3>
      {!runs.length&&<p className="text-gray-500">Keine gespeicherten Läufe.</p>}
      {runs.map(run=><div key={run.id} className="flex flex-wrap gap-2 items-center rounded border p-2"><span className="flex-1">{run.id} – {run.status} ({run.nextIndex}/{run.total})</span>
        {run.status!=="running"&&<><a data-help="ki-benchmark.csv" className="underline" href={API+"/runs/"+encodeURIComponent(run.id)+"/export/csv"} download>CSV</a><a data-help="ki-benchmark.json" className="underline" href={API+"/runs/"+encodeURIComponent(run.id)+"/export/json"} download>JSON</a><a data-help="ki-benchmark.pdf" className="underline" href={API+"/runs/"+encodeURIComponent(run.id)+"/export/pdf"} download>PDF</a></>}
      </div>)}
    </div>
  </AdminSection>;
}
