import React,{useEffect,useState} from "react";
import {AdminSection,useAdminSave} from "./admin/AdminSave.jsx";
import {AI_ACTION_LABELS} from "../utils/aiActions.js";
async function request(method,body,path=""){
  const res=await fetch("/api/admin/ai-actions"+path,{method,credentials:"include",
    ...(body?{headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}:{})});
  const data=await res.json().catch(()=>({}));
  if(!res.ok)throw Error(data.error||"KI-Aktionsrichtlinie nicht verfügbar");
  return data;
}
export default function AiActionsAdminPanel({locked}){
  const [policy,setPolicy]=useState(null),[saved,setSaved]=useState(null);
  const [roles,setRoles]=useState([]),[actions,setActions]=useState([]),[error,setError]=useState("");
  useEffect(()=>{request("GET").then(data=>{setPolicy(data.policy);setSaved(data.policy);setRoles(data.roles);setActions(data.actions);}).catch(e=>setError(e.message));},[]);
  useAdminSave("ai-actions",{label:"KI-Aktionen",value:policy??undefined,setValue:setPolicy,baseKey:saved,enabled:!!policy&&!locked,
    save:async()=>{setError("");const data=await request("PUT",policy);setPolicy(data.policy);setSaved(data.policy);}});
  const [history,setHistory]=useState(null);
  const toggle=(role,action,checked)=>setPolicy(p=>{
    const current=p.roles[role]??[];
    return {...p,roles:{...p.roles,[role]:checked?[...new Set([...current,action])]:current.filter(a=>a!==action)}};
  });
  return <AdminSection helpId="ai-actions" title="KI-Aktionen" description="Steuert die bestätigungspflichtigen Datenänderungen im KI-Chat. Standardmäßig deaktiviert. Bestehende Benutzerrechte gelten zusätzlich.">
    {policy&&<div className="space-y-3 text-sm">
      <label className="flex items-center gap-2"><input data-help="ai-actions.enabled" type="checkbox" disabled={locked}
        checked={policy.enabled} onChange={e=>setPolicy(p=>({...p,enabled:e.target.checked}))}/>Datenänderungen über KI-Chat ermöglichen</label>
      <div className="overflow-auto"><table className="text-xs border-collapse"><thead><tr><th className="p-2 text-left">Aktion</th>
        {roles.map(r=><th key={r.id} className="p-2">{r.label}</th>)}</tr></thead><tbody>
        {actions.map(a=><tr key={a} className="border-t"><th className="p-2 text-left font-normal">{AI_ACTION_LABELS[a]??a}</th>
          {roles.map(r=><td key={r.id} className="p-2 text-center"><input data-help="ai-actions.role" type="checkbox"
            aria-label={(AI_ACTION_LABELS[a]??a)+" – "+r.label} disabled={locked}
            checked={(policy.roles[r.id]??[]).includes(a)} onChange={e=>toggle(r.id,a,e.target.checked)}/></td>)}</tr>)}
      </tbody></table></div>
      <button type="button" data-help="ai-actions.history" className="border rounded px-3 py-1" disabled={locked}
        onClick={()=>request("GET",undefined,"/history").then(r=>setHistory(r.entries)).catch(e=>setError(e.message))}>Aktionshistorie laden</button>
      {history&&<div className="max-h-64 overflow-auto"><table className="text-xs w-full"><thead><tr><th>Zeitpunkt</th><th>Benutzer / Rolle</th><th>Aktion</th><th>Status</th></tr></thead><tbody>
      {history.map(r=><tr key={r.entity_id}><td>{new Date(r.recorded_at).toLocaleString()}</td><td>{r.actor_label} / {r.role}</td><td>{AI_ACTION_LABELS[r.operation]??r.operation}</td><td>{r.status==="confirmed"?"Bestätigt":"Verworfen"}</td></tr>)}</tbody></table>{!history.length&&<p>Keine abgeschlossenen Vorschläge.</p>}</div>}
      <p className="text-xs text-gray-600">Die Freigabe erteilt keine zusätzlichen Anwendungsrechte. Jede Änderung benötigt eine Vorschau und eine ausdrückliche Bestätigung; Vorschläge laufen nach zehn Minuten ab.</p>
    </div>}
    {error&&<p role="alert" className="text-red-700 text-sm">{error}</p>}
    {!policy&&!error&&<p className="text-gray-500 text-sm">Lade …</p>}
  </AdminSection>;
}
