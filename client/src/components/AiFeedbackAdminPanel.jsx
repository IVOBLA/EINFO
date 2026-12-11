import React,{useEffect,useState} from "react";
import {AdminSection,useAdminSave} from "./admin/AdminSave.jsx";
const call=async(path="",method="GET",body)=>{
  const res=await fetch("/api/admin/ai-feedback"+path,{method,credentials:"include",
    ...(body?{headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}:{})});
  const data=await res.json().catch(()=>({}));
  if(!res.ok)throw Error(data.error||"Lernverwaltung nicht verfügbar");
  return data;
};
export default function AiFeedbackAdminPanel({locked}){
  const [entries,setEntries]=useState([]),[roles,setRoles]=useState([]),[stats,setStats]=useState(null);
  const [policy,setPolicy]=useState(null),[saved,setSaved]=useState(null);
  const [role,setRole]=useState(""),[query,setQuery]=useState(""),[message,setMessage]=useState(""),[busy,setBusy]=useState(false);
  const load=async(refreshPolicy=false)=>{
    const data=await call("?role="+encodeURIComponent(role)+"&q="+encodeURIComponent(query));
    setEntries(data.entries);setRoles(data.roles);setStats(data.statistics);
    if(refreshPolicy){setPolicy(data.policy);setSaved(data.policy);}
  };
  useEffect(()=>{if(!locked)load(true).catch(e=>setMessage(e.message));},[locked]);
  useAdminSave("ai-feedback",{label:"Automatisches Lernen",value:policy??undefined,setValue:setPolicy,baseKey:saved,enabled:!!policy&&!locked,
    save:async()=>{const data=await call("/settings","PUT",policy);setPolicy(data.policy);setSaved(data.policy);}});
  const run=async fn=>{setBusy(true);setMessage("");try{await fn();}catch(e){setMessage(e.message);}finally{setBusy(false);}};
  return <AdminSection helpId="ai-feedback" title="Lernen aus Rückmeldungen" description="Verwaltet dauerhaft gespeicherte Bewertungen und die optionale Nutzung als Erfahrung für ähnliche Einsatztypen.">
    <div className="space-y-3 text-sm">
      {policy&&<label className="flex gap-2"><input data-help="ai-feedback.enabled" type="checkbox" checked={policy.enabled} disabled={locked}
        onChange={e=>setPolicy({enabled:e.target.checked})}/>Automatisches Lernen aus vergangenen Einsätzen aktivieren</label>}
      {stats&&<p>Bewertungen: {stats.total} · hilfreich: {stats.positive} · nicht hilfreich: {stats.negative}</p>}
      <div className="flex flex-wrap gap-2">
        <input data-help="ai-feedback.query" className="border rounded p-1" value={query} placeholder="Titel / Begründung" disabled={locked} onChange={e=>setQuery(e.target.value)}/>
        <select data-help="ai-feedback.role" className="border rounded p-1" value={role} disabled={locked} onChange={e=>setRole(e.target.value)}>
          <option value="">Alle Stabsrollen</option>{roles.map(r=><option key={r.id} value={r.id}>{r.label}</option>)}</select>
        <button data-help="ai-feedback.search" type="button" disabled={locked||busy} className="border rounded px-3" onClick={()=>run(()=>load())}>Suchen</button>
      </div>
      <div className="max-h-72 overflow-auto space-y-2">
        {entries.map(r=><div key={r.scenario_id+"/"+r.suggestion_id+"/"+r.actor_id} className="border rounded p-2">
          <strong>{r.title}</strong> · {r.role_id} · {r.helpful?"Hilfreich":"Nicht hilfreich"}
          <div className="text-xs text-gray-600">{r.event_type??"Einsatztyp unbekannt"} · {new Date(r.changed_at).toLocaleString()}</div>
          <p>{r.description}</p>{(r.corrected_title||r.corrected_description)&&<p>Korrektur: {r.corrected_title} {r.corrected_description}</p>}
          {r.notes&&<p>Begründung: {r.notes}</p>}
          <button data-help="ai-feedback.remove" type="button" disabled={locked||busy} className="text-red-700 border rounded px-2"
            onClick={()=>run(async()=>{if(!window.confirm("Diese Bewertung nicht mehr für KI-Vorschläge verwenden?"))return;
              await call("/remove","POST",{scenarioId:r.scenario_id,suggestionId:r.suggestion_id,actorId:r.actor_id});await load();})}>Entfernen</button>
        </div>)}
      </div>{message&&<p role="status">{message}</p>}
    </div>
  </AdminSection>;
}
