import React,{useEffect,useState} from "react";
import {AdminSection,useAdminSave} from "./admin/AdminSave.jsx";

async function request(method,body){
  const response=await fetch("/api/user/session-policy",{
    method,credentials:"include",
    ...(body?{headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}:{})
  });
  const data=await response.json().catch(()=>({}));
  if(!response.ok||data.ok===false)throw Error(data.error||"Sitzungseinstellungen nicht verfügbar");
  return data.config;
}
export default function SessionPolicyAdminPanel(){
  const [config,setConfig]=useState(null);
  const [saved,setSaved]=useState(null);
  const [error,setError]=useState("");
  const apply=value=>{setConfig(value);setSaved(value);};
  useEffect(()=>{request("GET").then(apply).catch(e=>setError(e.message));},[]);
  useAdminSave("session-policy",{
    label:"Sitzungseinstellungen",value:config??undefined,setValue:setConfig,baseKey:saved,enabled:!!config,
    save:async()=>{setError("");apply(await request("PUT",config));}
  });
  return <AdminSection helpId="session-policy" title="Sitzungseinstellungen" description="Legt die maximale Sitzungsdauer und die Inaktivitätsgrenze fest, nach denen EINFO Benutzer abmeldet.">
    {config&&<div className="grid gap-3 text-sm">
      <label className="flex items-center gap-2">
        Automatische Abmeldung nach Inaktivität (Minuten)
        <input data-help="session-policy.idleMinutes" type="number" min={1} max={10080} className="w-24 rounded border px-2 py-1"
          value={config.idleMinutes} onChange={e=>setConfig(c=>({...c,idleMinutes:e.target.value===""?"":Number(e.target.value)}))}/>
      </label>
      <label className="flex items-center gap-2">
        Intervall der Sitzungsbereinigung (Sekunden)
        <input data-help="session-policy.sweepSeconds" type="number" min={5} max={300} className="w-24 rounded border px-2 py-1"
          value={config.sweepSeconds} onChange={e=>setConfig(c=>({...c,sweepSeconds:e.target.value===""?"":Number(e.target.value)}))}/>
      </label>
      <p className="text-xs text-gray-600">Eine kürzere Inaktivitätsdauer kann bereits angemeldete Benutzer abmelden. Eine längere Dauer gilt bei der nächsten gültigen Aktivität. Die Online-Rollenprüfung nutzt dieselbe Inaktivitätsdauer.</p>
    </div>}
    {error&&<div role="alert" className="text-sm text-red-700">{error}</div>}
    {!config&&!error&&<div className="text-sm text-gray-500">Lade …</div>}
  </AdminSection>;
}
