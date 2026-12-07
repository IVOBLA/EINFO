import React,{useEffect,useState} from "react";
import {useAdminSave} from "./admin/AdminSave.jsx";
const API="/api/admin/experimental-scenarios";
async function request(module,method="GET",settings){
  const r=await fetch(API+"/"+module,{method,credentials:"include",cache:"no-store",
    ...(settings!==undefined?{headers:{"Content-Type":"application/json"},body:JSON.stringify({settings})}:{})});
  const data=await r.json().catch(()=>({}));
  if(!r.ok||data.ok===false)throw Error(data.error||"ScenarioPack-Konfiguration nicht verfügbar");
  return data.settings;
}
function Editor({module,label,locked}){
  const [draft,setDraft]=useState(null),[error,setError]=useState(""),[version,setVersion]=useState(0);
  function accept(settings){setDraft(JSON.stringify(settings,null,2));setVersion(v=>v+1);}
  useEffect(()=>{request(module).then(accept).catch(e=>setError(e.message));},[module]);
  useAdminSave("scenario-pack-"+module,{label,value:draft??undefined,setValue:setDraft,baseKey:version,
    enabled:draft!==null,
    save:async()=>{
      setError("");
      try{
        let value;try{value=JSON.parse(draft);}catch{throw Error("Ungültiges JSON");}
        accept(await request(module,"PUT",value));
      }catch(e){setError(e.message);throw e;}
    }
  });
  return <div className="space-y-2">
    <label className="font-medium">{label}</label>
    {error&&<p className="text-red-700">{error}</p>}
    {draft!==null?<textarea data-help="scenario-templates.experimentalText" aria-label={label} className="w-full border rounded p-2 font-mono text-xs"
      rows={12} disabled={locked} value={draft} onChange={e=>setDraft(e.target.value)}/>:<p>Lade Einstellungen …</p>}
  </div>;
}
export default function ExperimentalScenarioAdminPanel({locked=false}){
  return <details className="border rounded p-3 text-sm space-y-3">
    <summary data-help="scenario-templates.experimental" className="cursor-pointer font-medium">Experimentelle Szenariopacks</summary>
    <p>Aktivierung über „enabled“ in den Einstellungen; der Modus wird beim nächsten Simulationsstart gewählt.
      Pack-Schlüssel sind logische IDs, keine Dateipfade. Neue Packs können ergänzt und in einer Szenariovorlage referenziert werden.
      Änderungen an Packinhalten gelten für neu gestartete Übungen.</p>
    <Editor module="settings" label="ScenarioPack-Einstellungen (NLU, Trigger, Budgets)" locked={locked}/>
    <Editor module="packs" label="ScenarioPack-Vorlagen" locked={locked}/>
  </details>;
}
