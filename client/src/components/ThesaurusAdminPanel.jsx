import React,{useEffect,useState} from "react";
import {AdminSection,useAdminSave} from "./admin/AdminSave.jsx";
import {invalidateThesaurus} from "../utils/thesaurus.js";

async function call(method,entries){
  const r=await fetch("/api/thesaurus",{method,credentials:"include",cache:"no-store",
    ...(entries!==undefined?{headers:{"Content-Type":"application/json"},body:JSON.stringify({entries})}:{})});
  const d=await r.json().catch(()=>({}));
  if(!r.ok||!Array.isArray(d.entries))throw new Error(d.error||"Textbausteine nicht verfügbar");
  return d.entries;
}
export default function ThesaurusAdminPanel({locked=false}){
  const [entries,setEntries]=useState(null),[error,setError]=useState("");
  const [baseKey,setBaseKey]=useState(0);
  useEffect(()=>{let alive=true;call("GET").then(rows=>{if(alive){setEntries(rows);setBaseKey(k=>k+1);}}).catch(e=>{if(alive)setError(e.message);});return()=>{alive=false;};},[]);
  useAdminSave("thesaurus",{label:"Textbausteine",value:entries??undefined,setValue:setEntries,baseKey,enabled:entries!==null,
    save:async()=>{setError("");setEntries(await call("PUT",entries));invalidateThesaurus();}});
  const edit=(index,key,value)=>setEntries(rows=>rows.map((row,i)=>i===index?{...row,[key]:value}:row));
  return <AdminSection helpId="thesaurus" title="Textbausteine (Thesaurus)" description="Verwaltet die Kürzel und Langtexte, die in unterstützten Eingabefeldern durch Textbausteine ersetzt werden.">
    <p className="text-sm text-gray-600">Kürzel und Langtexte für Meldungen und Einsatztagebuch. Änderungen werden mit den übrigen Einstellungen dieses Bereichs gespeichert.</p>
    {error&&<p role="alert" className="text-sm text-red-700">{error}</p>}
    {entries===null?!error&&<p>Lade …</p>:<div className="grid gap-2">
      {entries.map((e,i)=><div key={i} className="grid grid-cols-[minmax(5rem,1fr)_3fr_auto] gap-2 items-start">
        <input data-help="thesaurus.kurz" aria-label={"Kürzel "+(i+1)} className="border rounded p-1 min-w-0" maxLength={40} value={e.kurz} disabled={locked} onChange={ev=>edit(i,"kurz",ev.target.value)}/>
        <textarea data-help="thesaurus.text" aria-label={"Langtext "+(i+1)} className="border rounded p-1 min-w-0" maxLength={2000} rows={2} value={e.text} disabled={locked} onChange={ev=>edit(i,"text",ev.target.value)}/>
        <button data-help="thesaurus.remove" type="button" aria-label={"Textbaustein "+(i+1)+" entfernen"} className="border rounded p-1 text-red-700" disabled={locked} onClick={()=>setEntries(rows=>rows.filter((_,j)=>i!==j))}>Entfernen</button>
      </div>)}
      <button data-help="thesaurus.add" type="button" className="border rounded p-2 justify-self-start" disabled={locked||entries.length>=2000} onClick={()=>setEntries(rows=>[...rows,{kurz:"",text:""}])}>Textbaustein hinzufügen</button>
    </div>}
  </AdminSection>;
}
