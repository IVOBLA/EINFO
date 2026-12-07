import React,{useEffect,useState} from "react";
import RegionalEtbRulesAdmin from "./RegionalEtbRulesAdmin.jsx";

export default function EtbRulesAdminPanel({locked}){
  const [data,setData]=useState(null),[draft,setDraft]=useState(null),[busy,setBusy]=useState(false),[message,setMessage]=useState("");
  async function load(){
    const r=await fetch("/api/admin/etb-rules",{credentials:"include",cache:"no-store"});
    if(!r.ok)throw new Error("ETB-Regeln konnten nicht geladen werden");
    const j=await r.json();setData(j);setDraft(j.rules);
  }
  useEffect(()=>{load().catch(e=>setMessage(e.message));},[]);
  async function save(){
    setBusy(true);setMessage("");
    try{
      const r=await fetch("/api/admin/etb-rules",{method:"PUT",credentials:"include",headers:{"Content-Type":"application/json"},body:JSON.stringify({rules:draft})});
      const j=await r.json();if(!r.ok)throw new Error(j.error||"Speichern fehlgeschlagen");
      setData(j);setDraft(j.rules);setMessage("ETB-Regeln gespeichert.");
    }catch(e){setMessage(e.message);}finally{setBusy(false);}
  }
  const dirty=data&&JSON.stringify(draft)!==JSON.stringify(data.rules);
  return <div className="space-y-3 text-sm">
    <p>Stabsbeginn und Stabsende werden immer dokumentiert. Alle weiteren fachlichen Ereignisse können als Vorschlag, automatisch oder nicht übernommen werden. Automatisch bedeutet, dass keine fachliche Bestätigung erforderlich ist.</p>
    <p>Bei Meldungen dokumentiert EINFO die Erfassung, nicht einen unbestätigten Versand. Änderungen des Regelwerks gelten für noch nicht entstandene Ereignisse; bereits bearbeitete Vorschläge bleiben unverändert.</p>
    {draft&&Object.entries(data.labels).map(([key,label])=><label key={key} className="flex flex-wrap items-center justify-between gap-2 border-b py-2">
      <span>{label}</span><select data-help="etb-rules.mode" className="rounded border p-2" value={draft[key]} disabled={locked||busy} onChange={e=>setDraft(old=>({...old,[key]:e.target.value}))}>
        <option value="off">Nicht übernehmen</option><option value="proposal">Vorschlag</option><option value="auto">Automatisch</option>
      </select>
    </label>)}
    {message&&<p role="status">{message}</p>}
    <div className="flex gap-2">
      <button data-help="etb-rules.save" type="button" className="rounded bg-blue-700 text-white px-3 py-2 disabled:opacity-40" disabled={locked||busy||!dirty} onClick={save}>ETB-Regeln speichern</button>
      <button data-help="etb-rules.reload" type="button" className="rounded border px-3 py-2" disabled={busy} onClick={()=>load().catch(e=>setMessage(e.message))}>Neu laden</button>
    </div>
    <RegionalEtbRulesAdmin locked={locked}/>
  </div>;
}
