import React,{useEffect,useState} from "react";
import {AdminSection,useAdminSave} from "./admin/AdminSave.jsx";
const API="/api/pegel/admin/settings";
async function call(method="GET",body){
  const r=await fetch(API,{method,credentials:"include",cache:"no-store",
    ...(body?{headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}:{})});
  const out=await r.json().catch(()=>({}));
  if(!r.ok||out.ok===false)throw Error(out.error||"Pegel-Konfiguration nicht verfügbar");
  return out;
}
const sectionLabels={enabled:"Pegel aktiviert",refreshMinutes:"Abrufintervall (Minuten)",attribution:"Quellenangabe",attributionUrl:"Quellenlink",disclaimer:"Hinweis",
  http:"HTTP-Abruf",sources:"Datenquellen / Feldzuordnung",area:"Gebiet",classes:"Wasserführung und Schwellwerte",trend:"Trend",display:"Darstellung",catchment:"Einzugsgebiete",ai:"KI-Freigaben"};
const view=({source,...rest})=>rest;
const enc=v=>typeof v==="object"?JSON.stringify(v,null,2):v;
const draftOf=settings=>Object.fromEntries(Object.entries(view(settings)).map(([k,v])=>[k,enc(v)]));
export default function PegelSettingsAdminPanel({locked=false}){
  const [info,setInfo]=useState(null),[draft,setDraft]=useState(null),[version,setVersion]=useState(0),[error,setError]=useState("");
  function apply(out){setInfo(out);setDraft(draftOf(out.settings));setVersion(v=>v+1);}
  useEffect(()=>{call().then(apply).catch(e=>setError(e.message));},[]);
  useAdminSave("pegelsettings",{label:"Pegel-Einstellungen",value:draft??undefined,setValue:setDraft,baseKey:version,enabled:!!draft,
    save:async()=>{
      setError("");
      try{
        const settings={};
        for(const [k,v] of Object.entries(draft)){
          const prev=info.settings[k];
          if(v===enc(prev))continue;
          if(typeof prev==="object"){try{settings[k]=JSON.parse(v);}catch{throw Error(sectionLabels[k]+": Ungültiges JSON");}}
          else if(typeof prev==="number"){
            if(v===""||!Number.isFinite(Number(v)))throw Error(sectionLabels[k]+": Gültige Zahl angeben");
            settings[k]=Number(v);
          }else settings[k]=v;
        }
        apply(await call("PUT",{settings,replaceSections:Object.keys(settings)}));
        window.dispatchEvent(new Event("einfo-pegel-settings-changed"));
      }catch(e){setError(e.message);throw e;}
    }});
  const set=(k,v)=>setDraft(d=>({...d,[k]:v}));
  return <AdminSection helpId="pegelsettings" title="Pegel – Einstellungen" description="Konfiguration einschließlich eigener Quellen, Gebiet, Schwellwerten, Trend und KI direkt aus PostgreSQL. Die aktiven Quellen werden im vorherigen Abschnitt ausgewählt.">
    {!draft?<div>{error||"Lade …"}</div>:<div className="space-y-3 text-sm">
      {Object.keys(draft).map(k=>{
        const v=info.settings[k],def=info.defaults[k],label=sectionLabels[k]||k;
        return <fieldset key={k} className="border rounded px-3 py-2">
          <legend className="px-1 font-medium">{label}</legend>
          {typeof v==="object"?<textarea data-help={`pegelsettings.${k}`} aria-label={label} className="block w-full border rounded p-2 font-mono text-xs" rows={k==="sources"?10:5} disabled={locked} value={draft[k]} onChange={e=>set(k,e.target.value)}/>:typeof v==="boolean"?<input data-help={`pegelsettings.${k}`} type="checkbox" aria-label={label} checked={draft[k]} disabled={locked} onChange={e=>set(k,e.target.checked)}/>:<input data-help={`pegelsettings.${k}`} className="border rounded px-2 w-full" aria-label={label} type={typeof v==="number"?"number":"text"} value={draft[k]} disabled={locked} onChange={e=>set(k,e.target.value)}/>}
          <button data-help="pegelsettings.default" type="button" className="text-xs underline mt-1" disabled={locked||def===undefined} onClick={()=>set(k,enc(def))}>Standardwert übernehmen</button>
        </fieldset>;
      })}
      {error&&<div className="text-red-700">{error}</div>}
    </div>}
  </AdminSection>;
}
