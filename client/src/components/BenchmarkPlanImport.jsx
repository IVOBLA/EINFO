import React,{useState} from "react";
import {PLAN_MAX_BYTES,checkStage,executeStage,parsePlan,stageQuestion,stageSteps} from "./benchmarkMeasurementPlan.js";

const button="rounded border bg-white px-2 py-1 disabled:opacity-50",field="w-full rounded border px-2 py-1";
// exclusive: führt die Planung aus, während die übrigen Aktionen des Panels gesperrt sind, und lädt danach die Laufliste.
export default function BenchmarkPlanImport({disabled,exclusive}){
  const [plan,setPlan]=useState(null),[stageId,setStageId]=useState(""),[progress,setProgress]=useState("");
  const [message,setMessage]=useState(""),[notice,setNotice]=useState(""),[error,setError]=useState(null);
  const stage=plan?.etappen.find(item=>item.id===stageId);
  async function choose(file){
    if(!file)return;
    setMessage("");setNotice("");setError(null);setPlan(null);
    try{
      if(file.size>PLAN_MAX_BYTES)throw Error("Messplan-Datei bis 1 MB auswählen.");
      const next=parsePlan(await file.text());
      setPlan(next);setStageId(next.etappen[0].id);
    }catch(e){setError(e);}
  }
  const submit=()=>exclusive(async()=>{
    setMessage("");setNotice("");setError(null);setProgress("Einstellungen und Modelle werden geprüft …");
    try{
      const checked=await checkStage(plan,stage);
      if(!window.confirm(stageQuestion(checked)))return;
      const {planned,skipped,notice:hint}=await executeStage(checked,{progress:setProgress});
      setNotice(hint);
      setMessage((planned.length?"Geplant: "+planned.join(", ")+".":"Kein neuer Lauf geplant.")+(skipped.length?" Schon vorhanden: "+skipped.join(", ")+".":"")+
        " Start in der Laufliste, bei mehreren Läufen mit „Alle geplanten nacheinander starten“.");
    }catch(e){setError(e);}
    finally{setProgress("");}
  });
  return <div className="space-y-2" data-testid="ki-benchmark-plan-import">
    <p>Plant mehrere Läufe aus einer Messplan-Datei (JSON). ESAS prüft vorher Einstellungen und Modelle. Weicht etwas ab, wird nichts geplant.</p>
    <label className="block">Messplan-Datei<input data-help="ki-benchmark.planFile" type="file" accept=".json,application/json" className={field} disabled={disabled}
      onChange={e=>{const file=e.target.files?.[0];e.target.value="";choose(file);}}/></label>
    {stage&&<>
      <p><b>{plan.titel}</b></p>
      <label className="block">Etappe<select data-help="ki-benchmark.planStage" className={field} value={stageId} disabled={disabled} onChange={e=>{setStageId(e.target.value);setMessage("");setNotice("");setError(null);}}>
        {plan.etappen.map(item=><option key={item.id} value={item.id}>{item.id} · {item.titel} ({stageSteps(item)} Schritte)</option>)}</select></label>
      <ul className="list-disc pl-5">{stage.laeufe.map(run=><li key={run.nr}><b>{run.nr}</b> · {run.test} · {run.schritte} Schritte{run.modelle.length>0&&<> · Basis und {run.modelle.join(", ")}</>}</li>)}</ul>
      {stage.suchmodell&&<p>Embedding-Modell: <b>{stage.suchmodell}</b>. ESAS stellt es ein und baut den Wissensindex bei Bedarf neu auf.</p>}
      <button type="button" data-help="ki-benchmark.planImport" className={button} disabled={disabled} onClick={submit}>Etappe planen</button>
    </>}
    {progress&&<p role="status">{progress}</p>}
    {message&&<p role="status">{message}</p>}
    {notice&&<p role="status" className="rounded border bg-amber-50 p-2">{notice}</p>}
    {error&&<div role="alert" className="text-red-700"><p>{error.message}</p>{error.details?.length>0&&<ul className="list-disc pl-5">{error.details.map(line=><li key={line}>{line}</li>)}</ul>}</div>}
  </div>;
}
