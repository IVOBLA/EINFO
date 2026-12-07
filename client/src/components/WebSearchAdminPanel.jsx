import React,{useEffect,useState} from "react";
import {useAdminSave} from "./admin/AdminSave.jsx";
const API="/api/admin/web-search/config";
async function call(config){
  const response=await fetch(API,config===undefined?{credentials:"include",cache:"no-store"}:{
    method:"PUT",credentials:"include",headers:{"Content-Type":"application/json"},
    body:JSON.stringify({config}),
  });
  const result=await response.json().catch(()=>({}));
  if(!response.ok||!result.ok)throw Error(result.error||"Websuch-Konfiguration nicht verfügbar");
  return result.config;
}
export default function WebSearchAdminPanel({locked=false}){
  const [draft,setDraft]=useState(null),[version,setVersion]=useState(0),[error,setError]=useState("");
  const apply=config=>{setDraft(JSON.stringify(config,null,2));setVersion(x=>x+1);};
  useEffect(()=>{let alive=true;call().then(cfg=>{if(alive)apply(cfg);}).catch(err=>{if(alive)setError(err.message);});return()=>{alive=false;};},[]);
  useAdminSave("websearch",{
    label:"Websuche",value:draft??undefined,setValue:setDraft,baseKey:version,enabled:draft!==null&&!locked,
    save:async()=>{setError("");try{apply(await call(JSON.parse(draft)));}catch(err){setError(err.message);throw err;}},
  });
  return <div className="mt-3 space-y-2 text-sm">
    <p>Websuche und öffentliche Quellen für den Chat. Die Neuinstallation startet mit abgeschalteter Websuche.
      Nur öffentliche Begriffe und Quellen in die Positivlisten aufnehmen; keine Einsatzdetails oder Zugangsdaten.</p>
    <p className="text-xs text-gray-600">Der Ollama-API-Schlüssel wird separat in der geschützten Dienstumgebung bereitgestellt.
      Der Schalter WEB_SEARCH_ENABLED=0 bleibt als Not-Aus wirksam.</p>
    {error&&<div role="alert" className="text-red-700">{error}</div>}
    {draft!==null&&<label className="block">Konfiguration (JSON)
      <textarea data-help="websearch.config" className="block w-full min-h-80 border rounded p-2 font-mono text-xs" rows={18} spellCheck={false}
        disabled={locked} value={draft} onChange={e=>setDraft(e.target.value)}/>
    </label>}
  </div>;
}
