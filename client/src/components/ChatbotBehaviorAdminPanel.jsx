import React,{useEffect,useState} from "react";
import {AdminSection,useAdminSave} from "./admin/AdminSave.jsx";
import {chatbotBehaviorFields,ownDistrictField} from "../../../server/utils/chatbotBehaviorConfig.mjs";

const url="/api/admin/chatbot-behavior";
async function request(method,body){
  const response=await fetch(url,{method,credentials:"include",cache:"no-store",...(body?{headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}:{})});
  const data=await response.json().catch(()=>({}));
  if(!response.ok||data.ok===false)throw Error(data.error||"KI-Kontextparameter nicht verfügbar");
  return data.config;
}
export default function ChatbotBehaviorAdminPanel({locked=false}){
  const [config,setConfig]=useState(null),[saved,setSaved]=useState(null),[error,setError]=useState("");
  const apply=value=>{setConfig(value);setSaved(value);};
  useEffect(()=>{request("GET").then(apply).catch(e=>setError(e.message));},[]);
  useAdminSave("chatbot-behavior",{label:"KI-Kontextparameter",value:config??undefined,setValue:setConfig,baseKey:saved,enabled:!!config&&!locked,
    save:async()=>{setError("");apply(await request("PUT",config));}});
  return <AdminSection helpId="chatbot-behavior" title="KI-Kontextparameter" description="Stellt Grenzen und Schwellen dafür ein, welchen Kontext der Chatbot bei der Bearbeitung von Meldungen berücksichtigt.">
    {config&&<div className="grid gap-3 text-sm">
      <label className="flex flex-wrap items-center gap-2">
        <span>{ownDistrictField.label}</span>
        <input data-help="chatbot-behavior.ownDistrict" aria-label={ownDistrictField.label} type="text" maxLength={ownDistrictField.maxLength} placeholder="nicht festgelegt" className="w-64 rounded border px-2 py-1"
          value={config.ownDistrict??""} disabled={locked} onChange={e=>setConfig(c=>({...c,ownDistrict:e.target.value}))}/>
      </label>
      {chatbotBehaviorFields.map(([key,label,,min,max,step])=><label className="flex flex-wrap items-center gap-2" key={key}>
        <span>{label}</span>
        <input data-help={`chatbot-behavior.${key}`} aria-label={label} type="number" min={min} max={max} step={step} className="w-28 rounded border px-2 py-1"
          value={config[key]} disabled={locked} onChange={e=>setConfig(c=>({...c,[key]:e.target.value===""?"":Number(e.target.value)}))}/>
      </label>)}
      <p className="text-xs text-gray-600">Gilt ab der nächsten KI-Anfrage bzw. dem nächsten Analysezyklus. Aufgabenspezifische RAG-Werte der Modellverwaltung haben Vorrang. Technische Index- und Hardwareparameter bleiben in der Installation.</p>
    </div>}
    {error&&<p role="alert" className="text-sm text-red-700">{error}</p>}
    {!config&&!error&&<p className="text-sm text-gray-500">Lade …</p>}
  </AdminSection>;
}
