import React,{useState} from "react";
import {deleteQuestion,runActions,runFailure,runStatus,runSubtitle,runTitle,visibleRuns} from "./benchmarkRunView.js";

const button="rounded border bg-white px-2 py-1 disabled:opacity-50";
// Laufliste: eine Zeile je Lauf, häufige Aktionen sichtbar, der Rest unter „Mehr“.
export default function BenchmarkRunList({runs,deletable,locked,busy,disabled,executionAvailable,reviewId,comparisonId,
  onCompare,onReview,onRetry,onDownload,onImport,onDelete,renderDetails}){
  const [older,setOlder]=useState(false),[more,setMore]=useState(null);
  const view=visibleRuns(runs,older);
  if(!runs.length)return <p className="text-gray-500">Keine gespeicherten Läufe.</p>;
  return <div className="space-y-2">
    {view.older>0&&<label className="flex items-center gap-2">
      <input type="checkbox" data-help="ki-benchmark.showOlder" checked={older} onChange={e=>setOlder(e.target.checked)}/>
      Ältere Läufe anzeigen ({view.older})</label>}
    {!view.rows.length&&<p className="text-gray-500">Keine Läufe mit dem aktuellen Katalog.</p>}
    {view.rows.length>0&&<table className="w-full text-left text-sm" data-testid="ki-benchmark-runs">
      <thead className="border-y bg-gray-50"><tr><th scope="col" className="w-2/5 px-2 py-1">Lauf</th><th scope="col" className="px-2 py-1">Status</th><th scope="col" className="px-2 py-1">Aktionen</th></tr></thead>
      {view.rows.map(run=>{
        const can=runActions(run,{locked,executionAvailable,deletable}),open=more===run.id,details=renderDetails(run);
        return <tbody key={run.id} className="border-b">
          <tr className="align-top">
            <th scope="row" className="px-2 py-2 font-normal"><b>{runTitle(run)}</b><div className="break-words text-xs text-gray-600">{runSubtitle(run)}</div>
              {run.knowledge&&run.status==="completed"&&<div className="text-xs" data-testid="ki-benchmark-confidential">Prüfpaket vertraulich – enthält Auszüge der Wissensbasis</div>}</th>
            <td className={"px-2 py-2"+(run.outdated?" text-gray-600":"")}>{runStatus(run)}
              {runFailure(run).map(line=><div key={line} className="text-xs text-gray-700">{line}</div>)}</td>
            <td className="px-2 py-2"><div className="flex flex-wrap gap-2">
              {can.results&&<button type="button" className={button} data-help="ki-benchmark.comparison" disabled={busy} aria-expanded={comparisonId===run.id} onClick={()=>onCompare(run.id)}>{comparisonId===run.id?"Ergebnisse schließen":"Ergebnisse"}</button>}
              {can.review&&<button type="button" className={button} data-help="ki-benchmark.review" disabled={busy} aria-expanded={reviewId===run.id} onClick={()=>onReview(run.id)}>{reviewId===run.id?"Fachprüfung schließen":"Fachprüfung"}</button>}
              <button type="button" className={button} data-help="ki-benchmark.more" aria-expanded={open} onClick={()=>setMore(open?null:run.id)}>{open?"Weniger":"Mehr"}</button>
            </div></td>
          </tr>
          {open&&<tr><td colSpan={3} className="px-2 pb-2"><div className="space-y-2 rounded border bg-gray-50 p-2">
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
            {can.package&&<label className="block">Bewertungen importieren <input data-help="ki-benchmark.importReviews" type="file" accept=".json" disabled={busy||reviewId===run.id}
              onChange={e=>{const file=e.target.files?.[0];e.target.value="";if(file)onImport(run,file);}}/></label>}
            {run.outdated&&run.status==="completed"&&<p>Der Lauf stammt aus einem älteren Katalog. Prüfpaket und Bewertungsimport gibt es nur für aktuelle Testfälle.</p>}
            {!deletable&&<p>Löschen ist nach dem Modulupdate mit <code>sudo bash script/deploy.sh --mit-benchmark</code> möglich.</p>}
            <p className="break-all text-xs text-gray-600">Kennung {run.id} · Katalog {run.catalog_version}{run.retryOf&&<> · Wiederholung zu {run.retryOf}</>}</p>
          </div></td></tr>}
          {details&&<tr><td colSpan={3} className="px-2 pb-2">{details}</td></tr>}
        </tbody>;
      })}
    </table>}
  </div>;
}
