import React,{useRef,useState} from "react";
import {AdminSection,useAdminSaveState} from "./admin/AdminSave.jsx";
const API="/api/admin/ai-settings";
const MAX_BYTES=8*1024*1024;
const RESULT_KEY="einfo.admin.aiSettingsImported";
async function call(path,body){
  const response=await fetch(API+path,{credentials:"include",cache:"no-store",...(body?{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}:{})});
  const data=await response.json().catch(()=>({}));
  if(!response.ok||!data.ok)throw Error(response.status===413?"Die Datei ist zu groß":data.error||"KI-Einstellungen nicht verfügbar");
  return data;
}
// Nach dem Import lädt die Seite neu, damit kein Panel mit alten Werten weiterarbeitet. Die Meldung überlebt das Neuladen.
function takeResult(){
  try{const text=sessionStorage.getItem(RESULT_KEY)||"";sessionStorage.removeItem(RESULT_KEY);return text;}catch{return "";}
}
const timestamp=()=>{const d=new Date(),p=n=>String(n).padStart(2,"0");return `${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}`;};
const when=value=>{const d=new Date(value);return value&&!Number.isNaN(d.getTime())?d.toLocaleString("de-AT",{dateStyle:"medium",timeStyle:"short"}):"unbekannt";};
const selectable=section=>!section.error&&section.changeCount>0;

export default function AiSettingsTransferPanel({id,locked=false}){
  const [imported]=useState(takeResult);
  const [busy,setBusy]=useState(false),[error,setError]=useState("");
  const [file,setFile]=useState(null),[preview,setPreview]=useState(null),[selected,setSelected]=useState([]);
  const input=useRef(null),unsaved=useAdminSaveState()?.dirtyIds?.length>0;
  const run=async action=>{setBusy(true);setError("");try{await action();}catch(err){setError(err.message);}finally{setBusy(false);}};
  const clear=()=>{setFile(null);setPreview(null);setSelected([]);};
  const doExport=()=>run(async()=>{
    const data=await call("/export");
    const url=URL.createObjectURL(new Blob([JSON.stringify(data.file,null,2)+"\n"],{type:"application/json"}));
    const link=document.createElement("a");link.href=url;link.download=`ESAS-KI-Einstellungen_${timestamp()}.json`;link.click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  });
  const choose=picked=>{
    clear();
    if(picked)run(async()=>{
      if(picked.size>MAX_BYTES)throw Error("Die Datei ist zu groß (maximal 8 MB)");
      let content;
      try{content=JSON.parse((await picked.text()).replace(/^\ufeff/,""));}catch{throw Error("Die Datei enthält kein gültiges JSON");}
      const result=await call("/preview",{file:content});
      setFile(content);setPreview(result);
      setSelected(result.sections.filter(section=>selectable(section)&&!section.manual).map(section=>section.id));
    });
  };
  const doImport=()=>{
    const labels=preview.sections.filter(section=>selected.includes(section.id)).map(section=>section.label);
    if(!window.confirm(`Diese Einstellungen überschreiben?\n\n– ${labels.join("\n– ")}\n\nDie bisherigen Werte lassen sich nur mit einem vorher erstellten Export wiederherstellen.`))return;
    run(async()=>{
      try{
        const result=await call("/import",{file,sections:selected,token:preview.token});
        try{sessionStorage.setItem(RESULT_KEY,"Übernommen: "+result.sections.join(", ")+".");}catch{/* privat */}
        window.location.reload();
      }catch(err){
        // Stand und Datei passen nicht mehr zusammen: Auswahl verwerfen und neu prüfen lassen.
        clear();if(input.current)input.current.value="";
        throw err;
      }
    });
  };
  const toggle=(sectionId,on)=>setSelected(list=>on?[...list,sectionId]:list.filter(entry=>entry!==sectionId));
  return <AdminSection id={id} helpId="ki-transfer" title="KI-Einstellungen exportieren und importieren" forceOpen={!!imported}
    description="Sichert alle Einstellungen dieses Bereichs in einer Datei und übernimmt sie nach einer Prüfung auf derselben oder einer anderen ESAS-Anlage.">
    <div className="space-y-4 text-sm">
      {imported&&<p role="status" className="text-emerald-700">{imported}</p>}
      <div>
        <button type="button" data-help="ki-transfer.export" className="rounded border px-3 py-1 disabled:opacity-50" disabled={busy||unsaved} onClick={doExport}>Alle Einstellungen exportieren</button>
        <p className="mt-1 text-xs text-gray-600">Nicht enthalten: API-Schlüssel, Wissensbasis, KI-Gedächtnis, Rückmeldungen, gelernte Filtergewichte und Benchmarkdaten.</p>
      </div>
      <label className="block">Datei importieren{" "}
        <input ref={input} type="file" data-help="ki-transfer.file" accept=".json,application/json" disabled={locked||busy||unsaved} onChange={e=>choose(e.target.files?.[0])}/>
      </label>
      {unsaved&&<p className="text-amber-800">Zuerst die offenen Änderungen speichern oder verwerfen.</p>}
      {busy&&<p role="status" className="text-gray-600">Bitte warten …</p>}
      {error&&<p role="alert" className="text-red-700">{error}</p>}
      {preview&&<div className="space-y-3">
        <p>Export vom {when(preview.exportedAt)}{preview.source?`, erstellt auf ${preview.source}`:""}. Noch wurde nichts geändert.</p>
        {preview.missing.length>0&&<p className="text-amber-800">Nicht in der Datei, bleibt unverändert: {preview.missing.join(", ")}.</p>}
        {preview.unknown.length>0&&<p className="text-amber-800">Unbekannte Abschnitte werden ausgelassen: {preview.unknown.join(", ")}.</p>}
        <ul className="divide-y rounded border">
          {preview.sections.map(section=><li key={section.id} className="p-2">
            <label className="flex items-center gap-2">
              <input type="checkbox" data-help="ki-transfer.section" checked={selected.includes(section.id)} disabled={busy||!selectable(section)} onChange={e=>toggle(section.id,e.target.checked)}/>
              <span className="font-medium">{section.label}</span>
              <span className={section.error?"text-red-700":"text-gray-600"}>{section.error?"nicht übernehmbar":section.changeCount?`${section.changeCount} ${section.changeCount===1?"Änderung":"Änderungen"}`:"unverändert"}</span>
            </label>
            {section.error&&<p className="ml-6 text-red-700">{section.error}</p>}
            {selectable(section)&&section.note&&<p className="ml-6 text-xs text-gray-600">{section.note}</p>}
            {selectable(section)&&section.warnings.map(text=><p key={text} className="ml-6 text-xs text-amber-800">{text}</p>)}
            {selectable(section)&&<details className="ml-6 mt-1">
              <summary data-help="ki-transfer.details" className="cursor-pointer text-xs">Unterschiede anzeigen</summary>
              <div className="max-h-72 overflow-auto">
                <table className="w-full text-xs"><thead><tr className="text-left"><th className="pr-3">Einstellung</th><th className="pr-3">Bisher</th><th>Neu</th></tr></thead><tbody>
                  {section.changes.map(change=><tr key={change.path} className="align-top"><td className="pr-3">{change.path}</td><td className="break-all pr-3">{change.before}</td><td className="break-all">{change.after}</td></tr>)}
                </tbody></table>
                {section.changeCount>section.changes.length&&<p className="text-xs text-gray-600">Weitere {section.changeCount-section.changes.length} Änderungen werden nicht angezeigt.</p>}
              </div>
            </details>}
          </li>)}
        </ul>
        <button type="button" data-help="ki-transfer.import" className="rounded border px-3 py-1 font-medium disabled:opacity-50" disabled={locked||busy||unsaved||!selected.length} onClick={doImport}>Ausgewählte Einstellungen übernehmen</button>
      </div>}
    </div>
  </AdminSection>;
}
