import React,{useEffect,useState} from "react";
import {AdminSection,useAdminSave} from "./admin/AdminSave.jsx";

async function request(method,body){
  const response=await fetch("/api/admin/workplaces",{method,credentials:"include",...(body?{headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}:{})});
  const data=await response.json();
  if(!response.ok||!data.ok)throw Error(data.error||"Arbeitsansichten nicht verfügbar");
  return data;
}
export default function WorkplaceAdminPanel({locked}){
  const [config,setConfig]=useState(null),[saved,setSaved]=useState(null),[definitions,setDefinitions]=useState([]),[error,setError]=useState("");
  const apply=data=>{setConfig(data.config);setSaved(data.config);setDefinitions(data.definitions);};
  useEffect(()=>{request("GET").then(apply).catch(e=>setError(e.message));},[]);
  useAdminSave("workplaces",{label:"Arbeitsansichten",value:config??undefined,setValue:setConfig,baseKey:saved,enabled:!!config&&!locked,
    save:async()=>apply(await request("PUT",config))});
  const change=(id,entry)=>setConfig(c=>({...c,roles:{...c.roles,[id]:entry}}));
  return <AdminSection helpId="workplaces" title="Stabsstellenspezifische Arbeitsansichten" description="Konfiguriert ausschließlich die Darstellung vorhandener Module je bereits angelegter Stabsrolle.">
    {error&&<p role="alert">{error}</p>}
    {config&&!definitions.length&&<p>Keine konfigurierte Rolle mit implementiertem Arbeitsplatz. Weitere Arbeitsplätze folgen in eigenen Arbeitspaketen.</p>}
    {config&&definitions.map(d=>{
      const entry=config.roles[d.id]??{enabled:false,modules:[...d.modules]};
      const titles=Object.fromEntries(d.catalog.map(m=>[m.id,m.title]));
      return <fieldset key={d.id} disabled={locked} className="border rounded p-3 space-y-2">
        <legend>{d.label}</legend>
        {d.modules.length>0&&<button type="button" data-help="workplaces.reset" onClick={()=>change(d.id,{...entry,modules:[...d.modules]})}>Auf SKKM-Standard zurücksetzen</button>}
        <label className="flex gap-2"><input data-help="workplaces.enabled" type="checkbox" checked={entry.enabled}
          onChange={e=>change(d.id,{...entry,enabled:e.target.checked})}/>Arbeitsansicht aktivieren</label>
        {entry.modules.map((m,i)=><div key={m} className="flex gap-2 items-center">
          <span>{titles[m]??m}{!d.catalog.find(x=>x.id===m)?.allowed&&" – Modul wird wegen fehlendem Recht nicht angezeigt"}</span>
          <button data-help="workplaces.up" type="button" disabled={i===0} onClick={()=>{const modules=[...entry.modules];[modules[i-1],modules[i]]=[modules[i],modules[i-1]];change(d.id,{...entry,modules});}}>↑</button>
          <button data-help="workplaces.remove" type="button" disabled={m===d.requiredModule} onClick={()=>change(d.id,{...entry,modules:entry.modules.filter(x=>x!==m)})}>Ausblenden</button>
        </div>)}
        {d.catalog.map(m=>m.id).filter(m=>!entry.modules.includes(m)).map(m=><button key={m} data-help="workplaces.add" type="button" onClick={()=>change(d.id,{...entry,modules:[...entry.modules,m]})}>{titles[m]??m} hinzufügen</button>)}
      </fieldset>;
    })}
    {!config&&!error&&<p>Lade …</p>}
  </AdminSection>;
}
