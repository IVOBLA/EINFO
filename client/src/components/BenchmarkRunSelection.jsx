import React from "react";
import {deleteManyQuestion,removableRuns,runLabel} from "./benchmarkRunView.js";

// Mehrfachauswahl der Laufliste.
export function RunCheckbox({run,selection}){
  if(!selection.deletable)return null;
  const possible=removableRuns([run],true).length>0;
  return <input type="checkbox" data-help="ki-benchmark.selectRun" aria-label={"Auswählen: "+runLabel(run)}
    checked={possible&&selection.ids.has(run.id)} disabled={selection.disabled||!possible} onChange={e=>selection.set([run],e.target.checked)}/>;
}
export function RunSelectionBar({runs,selection}){
  const possible=removableRuns(runs,selection.deletable),chosen=possible.filter(run=>selection.ids.has(run.id));
  if(!possible.length)return null;
  return <div className="flex flex-wrap items-center gap-3">
    <label className="flex items-center gap-2"><input type="checkbox" data-help="ki-benchmark.selectAll" disabled={selection.disabled}
      ref={node=>{if(node)node.indeterminate=chosen.length>0&&chosen.length<possible.length;}}
      checked={chosen.length===possible.length} onChange={e=>selection.set(possible,e.target.checked)}/> Alle auswählen</label>
    <button type="button" data-help="ki-benchmark.deleteSelected" className="rounded border bg-white px-2 py-1 text-red-700 disabled:opacity-50" disabled={selection.disabled||!chosen.length}
      onClick={()=>{if(window.confirm(deleteManyQuestion(chosen)))selection.remove(chosen);}}>Auswahl löschen{chosen.length>0&&" ("+chosen.length+")"}</button>
  </div>;
}
