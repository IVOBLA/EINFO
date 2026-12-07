import React,{useEffect,useState} from "react";
import {AdminSection,useAdminSave} from "./admin/AdminSave.jsx";

async function request(method,body){
  const response=await fetch("/api/admin/operational-policy",{method,credentials:"include",
    ...(body?{headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}:{})});
  const data=await response.json().catch(()=>({}));
  if(!response.ok||data.ok===false)throw Error(data.error||"Einsatzparameter nicht verfügbar");
  return data.config;
}
const fields=[
  ["nearbyMinKm","Kleinster Umkreissuchradius (km)",0.1,500,0.1],
  ["nearbyDefaultKm","Standard-Umkreissuchradius (km)",0.1,500,0.1],
  ["nearbyMaxKm","Größter Umkreissuchradius (km)",0.1,500,0.1],
  ["taskDueMinutes","Standard-Aufgabenfrist (Minuten)",0,10080,1],
];
export default function OperationalPolicyAdminPanel(){
  const [config,setConfig]=useState(null);
  const [saved,setSaved]=useState(null);
  const [error,setError]=useState("");
  const apply=value=>{setConfig(value);setSaved(value);};
  useEffect(()=>{request("GET").then(apply).catch(e=>setError(e.message));},[]);
  useAdminSave("operational-policy",{label:"Einsatzparameter",value:config??undefined,setValue:setConfig,baseKey:saved,enabled:!!config,
    save:async()=>{setError("");apply(await request("PUT",config));}});
  return <AdminSection helpId="operational-policy" title="Einsatzparameter" description="Legt Betriebswerte für Aufgabenfristen, räumliche Vorschläge und Fetcher-Aktivität fest und ändert damit die Vorgaben im Einsatzbetrieb.">
    {config&&<div className="grid gap-3 text-sm">
      {fields.map(([key,label,min,max,step])=><label key={key} className="flex items-center gap-2">
        {label}<input data-help={`operational-policy.${key}`} type="number" min={min} max={max} step={step} className="w-24 rounded border px-2 py-1" value={config[key]}
          onChange={e=>setConfig(c=>({...c,[key]:e.target.value===""?"":Number(e.target.value)}))}/>
      </label>)}
      <label className="flex items-center gap-2">
        <input data-help="operational-policy.fetcherIdle" type="checkbox" checked={config.fetcherIdleMinutes!==null} onChange={e=>setConfig(c=>({...c,fetcherIdleMinutes:e.target.checked?60:null}))}/>
        Fetcher bei Inaktivität automatisch stoppen
      </label>
      {config.fetcherIdleMinutes!==null&&<label className="flex items-center gap-2">Inaktivität (Minuten)
        <input data-help="operational-policy.fetcherIdleMinutes" type="number" min={1} max={10080} className="w-24 rounded border px-2 py-1" value={config.fetcherIdleMinutes}
          onChange={e=>setConfig(c=>({...c,fetcherIdleMinutes:e.target.value===""?"":Number(e.target.value)}))}/>
      </label>}
      <p className="text-xs text-gray-600">Die Einstellungen gelten für neue Suchen und Aufgaben sowie beim nächsten Auto-Stopp-Intervall. Bestehende Fälligkeiten bleiben unverändert.</p>
    </div>}
    {error&&<div role="alert" className="text-sm text-red-700">{error}</div>}
    {!config&&!error&&<div className="text-sm text-gray-500">Lade …</div>}
  </AdminSection>;
}
