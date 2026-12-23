import React,{useState} from "react";
import {RunCheckbox,RunSelectionBar} from "./BenchmarkRunSelection.jsx";
import {deleteQuestion,queueSelection,runActions,runFailure,runModel,runStatus,runTime,runTitle,visibleRuns} from "./benchmarkRunView.js";

const button="rounded border bg-white px-2 py-1 disabled:opacity-50";
// Laufliste: eine Zeile je Lauf, häufige Aktionen sichtbar, der Rest unter „Mehr“.
export default function BenchmarkRunList({runs,deletable,locked,busy,disabled,executionAvailable,reviewId,comparisonId,
  onCompare,onReview,onRetry,onDownload,onImport,onDelete,renderDetails,selection,control,canStart}){
  const [older,setOlder]=useState(false),[more,setMore]=useState(null),[continueOnFailure,setContinueOnFailure]=useState(true);
  const view=visibleRuns(runs,older);
  if(!runs.length)return <p className="text-gray-500">Keine gespeicherten Läufe.</p>;
  const queue=queueSelection(view.rows,selection.ids,canStart);
  return <div className="space-y-2">
    {control&&queue.possible.length>1&&<div className="flex flex-wrap items-center gap-3">
      <button type="button" className={button} data-help="ki-benchmark.queue" disabled={control.blocked} onClick={()=>control.queue(queue.runs,continueOnFailure)}>
        {queue.selected?"Auswahl":"Alle geplanten"} nacheinander starten ({queue.runs.length})</button>
      <label className="flex items-center gap-2"><input type="checkbox" data-help="ki-benchmark.queueContinue" disabled={control.blocked} checked={continueOnFailure} onChange={e=>setContinueOnFailure(e.target.checked)}/>
        Nach einem Fehler mit dem nächsten Lauf fortfahren</label>
    </div>}
    {view.older>0&&<label className="flex items-center gap-2">
      <input type="checkbox" data-help="ki-benchmark.showOlder" checked={older} onChange={e=>setOlder(e.target.checked)}/>
      Ältere Läufe anzeigen ({view.older})</label>}
    {!view.rows.length&&<p className="text-gray-500">Keine Läufe mit dem aktuellen Katalog.</p>}
    <RunSelectionBar runs={view.rows} selection={selection}/>
    {view.rows.length>0&&<div className="overflow-x-auto"><table className="w-full whitespace-nowrap text-left text-sm" data-testid="ki-benchmark-runs">
      <thead className="border-y bg-gray-50"><tr>{["Lauf","Modell","Zeitpunkt","Status","Aktionen"].map(label=><th key={label} scope="col" className="px-2 py-1">{label}</th>)}</tr></thead>
      {view.rows.map(run=>{
        const can=runActions(run,{locked,executionAvailable,deletable}),open=more===run.id,details=renderDetails(run);
        // Ein Lauf ist genau eine Zeile. Langer Text wird gekürzt und steht vollständig unter „Mehr“.
        const failure=runFailure(run),status=[runStatus(run),failure[0]].filter(Boolean).join(" · ");
        return <tbody key={run.id} className="border-b">
          <tr>
            <th scope="row" className="px-2 py-1 font-normal"><div className="flex items-center gap-2"><RunCheckbox run={run} selection={selection}/><b>{runTitle(run)}</b></div></th>
            <td className="px-2 py-1"><div className="max-w-40 truncate" title={runModel(run)}>{runModel(run)}</div></td>
            <td className="px-2 py-1 tabular-nums">{runTime(run)}</td>
            <td className={"px-2 py-1"+(run.outdated?" text-gray-600":"")}><div className="max-w-52 truncate" title={status}>{status}</div></td>
            <td className="px-2 py-1"><div className="flex gap-1">
              {control&&["queued","paused"].includes(run.status)&&canStart(run)&&<button type="button" className={button} data-help="ki-benchmark.start" disabled={control.blocked} onClick={()=>control.start(run.id)}>{run.status==="paused"?"Fortsetzen":"Starten"}</button>}
              {can.results&&<button type="button" className={button} data-help="ki-benchmark.comparison" disabled={busy} aria-expanded={comparisonId===run.id} onClick={()=>onCompare(run.id)}>Ergebnisse</button>}
              {can.review&&<button type="button" className={button} data-help="ki-benchmark.review" disabled={busy} aria-expanded={reviewId===run.id} onClick={()=>onReview(run.id)}>Fachprüfung</button>}
              <button type="button" className={button} data-help="ki-benchmark.more" aria-expanded={open} onClick={()=>setMore(open?null:run.id)}>{open?"Weniger":"Mehr"}</button>
            </div></td>
          </tr>
          {open&&<tr><td colSpan={5} className="whitespace-normal px-2 pb-2"><div className="space-y-2 rounded border bg-gray-50 p-2">
            {failure.length>0&&<div>{failure.map(line=><p key={line}>{line}</p>)}</div>}
            <div className="flex flex-wrap items-center gap-2">
              {can.exports&&<>
                <button type="button" className={button} data-help="ki-benchmark.csv" disabled={busy} onClick={()=>onDownload(run,"csv")}>CSV</button>
                <button type="button" className={button} data-help="ki-benchmark.json" disabled={busy} onClick={()=>onDownload(run,"json")}>JSON</button>
                <button type="button" className={button} data-help="ki-benchmark.pdf" disabled={busy} onClick={()=>onDownload(run,"pdf")}>PDF</button>
              </>}
              {can.package&&<button type="button" className={button} data-help="ki-benchmark.reviewPackage" disabled={busy} onClick={()=>onDownload(run,"package")}>Prüfpaket</button>}
              {can.retry&&<button type="button" className={button} data-help="ki-benchmark.retry" disabled={disabled} onClick={()=>onRetry(run)}>Fehlerwiederholung planen</button>}
              {can.remove&&<button type="button" className={button+" text-red-700"} data-help="ki-benchmark.deleteRun" disabled={disabled} onClick={()=>{if(window.confirm(deleteQuestion(run)))onDelete(run);}}>Lauf löschen</button>}
            </div>
            {can.package&&run.knowledge&&<p data-testid="ki-benchmark-confidential">Prüfpaket vertraulich – enthält Auszüge der Wissensbasis</p>}
            {can.package&&<label className="block">Bewertungen importieren <input data-help="ki-benchmark.importReviews" type="file" accept=".json" disabled={busy||reviewId===run.id}
              onChange={e=>{const file=e.target.files?.[0];e.target.value="";if(file)onImport(run,file);}}/></label>}
            {run.outdated&&run.status==="completed"&&<p>Der Lauf stammt aus einem älteren Katalog. Prüfpaket und Bewertungsimport gibt es nur für aktuelle Testfälle.</p>}
            {!deletable&&<p>Löschen ist nach dem Modulupdate mit <code>sudo bash script/deploy.sh --mit-benchmark</code> möglich.</p>}
            <p className="break-all text-xs text-gray-600">Kennung {run.id} · Katalog {run.catalog_version}{run.retryOf&&<> · Wiederholung zu {run.retryOf}</>}</p>
          </div></td></tr>}
          {details&&<tr><td colSpan={5} className="whitespace-normal px-2 pb-2">{details}</td></tr>}
        </tbody>;
      })}
    </table></div>}
  </div>;
}
