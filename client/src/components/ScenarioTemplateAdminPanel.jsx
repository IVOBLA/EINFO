import React,{useEffect,useState} from "react";
import {useAdminSave} from "./admin/AdminSave.jsx";
const API="/api/admin/scenario-templates";
async function call(path="",method="GET",body){
  const r=await fetch(API+path,{method,credentials:"include",cache:"no-store",
    ...(body?{headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}:{})});
  const out=await r.json().catch(()=>({}));
  if(!r.ok||out.ok===false)throw Error(out.error||"Szenariovorlagen nicht verfügbar");
  return out;
}
const fresh={id:"",title:"",description:"",difficulty:"medium",mode:"free",duration_minutes:60};
export default function ScenarioTemplateAdminPanel({locked=false}){
  const [rows,setRows]=useState(null),[selected,setSelected]=useState(null),[draft,setDraft]=useState(null),
    [error,setError]=useState(""),[version,setVersion]=useState(0);
  function choose(row){
    setSelected(row);
    setDraft({text:JSON.stringify(row?.template||fresh,null,2),remove:false});
    setVersion(v=>v+1);
  }
  async function load(id){
    const data=await call();
    setRows(data.templates);
    choose(data.templates.find(r=>r.template.id===id)||data.templates[0]||null);
  }
  useEffect(()=>{load().catch(e=>setError(e.message));},[]);
  useAdminSave("scenario-templates",{label:"Szenariovorlagen",value:draft??undefined,setValue:setDraft,baseKey:version,
    enabled:!!rows&&!!draft,
    save:async()=>{
      setError("");
      try{
        if(draft.remove){
          await call("/"+encodeURIComponent(selected.template.id),"DELETE",{revision:selected.revision});
          await load();
          return;
        }
        let template;
        try{template=JSON.parse(draft.text);}catch{throw Error("Vorlage enthält ungültiges JSON");}
        if(selected&&template.id!==selected.template.id)throw Error("Die ID einer bestehenden Vorlage kann nicht geändert werden.");
        if(typeof template.id!=="string"||!template.id)throw Error("Vorlagen-ID fehlt");
        await call("/"+encodeURIComponent(template.id),"PUT",{template,revision:selected?.revision||0});
        await load(template.id);
      }catch(e){setError(e.message);throw e;}
    }
  });
  if(!rows||!draft)return <div className="text-sm">{error||"Lade Szenariovorlagen …"}</div>;
  const dirty=draft.text!==JSON.stringify(selected?.template||fresh,null,2)||draft.remove;
  return <div className="space-y-3 text-sm">
    <p>Übungsszenarien in der Config-Datenbank. Der Abschnitt „drehbuch“ legt Einsatzstellen, Gefahren, Fristen, Vorräte und Auskünfte fest und wird beim Speichern geprüft. Änderungen gelten für neu gestartete Übungen. Speichern und Abbrechen erfolgen über die Schaltflächen des Admin-Bereichs.</p>
    {error&&<div className="text-red-700">{error}</div>}
    <div className="flex gap-2">
      <select data-help="scenario-templates.select" className="border rounded px-2 py-1" value={selected?.template.id||""} disabled={locked||dirty} onChange={e=>choose(rows.find(r=>r.template.id===e.target.value)||null)}>
        <option value="">Neue Vorlage</option>
        {rows.map(r=><option key={r.template.id} value={r.template.id}>{r.template.title}{r.template.drehbuch?"":" – ohne Drehbuch, nicht startbar"}</option>)}
      </select>
      <button data-help="scenario-templates.refresh" type="button" disabled={locked||dirty} className="border rounded px-2" onClick={()=>load(selected?.template.id).catch(e=>setError(e.message))}>Aktualisieren</button>
    </div>
    {selected&&<label className="flex gap-2 items-center text-red-700"><input data-help="scenario-templates.remove" type="checkbox" disabled={locked} checked={draft.remove} onChange={e=>setDraft({...draft,remove:e.target.checked})}/> Vorlage beim Speichern löschen</label>}
    <textarea data-help="scenario-templates.text" aria-label="Szenariovorlage" className="w-full border rounded p-2 font-mono text-xs" rows={18}
      disabled={locked||draft.remove} value={draft.text} onChange={e=>setDraft({...draft,text:e.target.value})}/>
  </div>;
}
