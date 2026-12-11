import React,{useEffect,useState} from "react";
import {AdminSection} from "./admin/AdminSave.jsx";
const empty={subject:"",content:"",address:"",latitude:"",longitude:"",validUntil:"",verified:false};
async function call(path="",method="GET",body){
  const response=await fetch("/api/admin/ai-geo"+path,{method,credentials:"include",...(body?{headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}:{})});
  const data=await response.json().catch(()=>({}));if(!response.ok)throw Error(data.error||"Geo-Wissen nicht verfügbar");return data;
}
export default function AiGeoMemoryAdminPanel({locked}){
  const [entries,setEntries]=useState([]),[query,setQuery]=useState(""),[selected,setSelected]=useState(null),[form,setForm]=useState(empty);
  const [history,setHistory]=useState(null),[busy,setBusy]=useState(false),[message,setMessage]=useState("");
  const load=async()=>setEntries((await call("?q="+encodeURIComponent(query))).entries);
  useEffect(()=>{if(!locked)load().catch(e=>setMessage(e.message));},[locked]);
  const run=async fn=>{setBusy(true);setMessage("");try{await fn();}catch(e){setMessage(e.message);}finally{setBusy(false);}};
  const reset=()=>{setForm(empty);setSelected(null);setHistory(null);};
  const change=(key,val)=>setForm(f=>({...f,[key]:val}));
  const select=r=>{setSelected(r);setHistory(null);setForm({subject:r.subject,content:r.content,address:r.address??"",latitude:String(r.lat),longitude:String(r.lon),validUntil:r.valid_until?.slice(0,10)??"",verified:r.verified});};
  const save=()=>run(async()=>{
    const {subject,validUntil,...rest}=form;
    const body={...rest,latitude:Number(form.latitude),longitude:Number(form.longitude),validUntil:validUntil?new Date(validUntil+"T23:59:59").toISOString():null};
    if(selected)await call("/"+selected.id,"PUT",{...body,revision:selected.revision,forget:false});
    else await call("","POST",{...body,subject});
    reset();await load();setMessage("Geo-Wissen gespeichert.");
  });
  const disabled=locked||busy;
  return <AdminSection helpId="ai-geo-memory" title="Geografisches KI-Gedächtnis" description="Lokale Informationen und Koordinaten in der Geo-Datenbank verwalten; amtliche Daten bleiben unverändert.">
    <div className="space-y-3 text-sm">
      <div className="flex gap-2 flex-wrap">
        <input data-help="ai-geo-memory.query" className="border rounded p-1" value={query} onChange={e=>setQuery(e.target.value)} placeholder="Thema / Adresse" disabled={disabled}/>
        <button data-help="ai-geo-memory.search" type="button" className="border rounded px-2" disabled={disabled} onClick={()=>run(load)}>Suchen</button>
        <button data-help="ai-geo-memory.new" type="button" className="border rounded px-2" disabled={disabled} onClick={reset}>Neu</button>
      </div>
      <div className="max-h-52 overflow-auto border rounded">{entries.map(r=><button data-help="ai-geo-memory.select" type="button" key={r.id} className="w-full text-left p-2 border-b" disabled={disabled} onClick={()=>select(r)}><strong>{r.subject}</strong> · {r.address||r.lat+", "+r.lon} · {r.verified?"verifiziert":"nicht verifiziert"}<div className="text-xs">{r.source} · {new Date(r.changed_at).toLocaleString()}</div></button>)}</div>
      <label>Thema <input data-help="ai-geo-memory.subject" className="border rounded p-1 w-full" maxLength={300} value={form.subject} disabled={disabled||!!selected} onChange={e=>change("subject",e.target.value)}/></label>
      <label>Information <textarea data-help="ai-geo-memory.content" className="border rounded p-1 w-full" maxLength={4000} value={form.content} disabled={disabled} onChange={e=>change("content",e.target.value)}/></label>
      <label>Adresse <input data-help="ai-geo-memory.address" className="border rounded p-1 w-full" value={form.address} disabled={disabled} onChange={e=>change("address",e.target.value)}/></label>
      <div className="flex gap-2 flex-wrap">
        <label>Breite <input data-help="ai-geo-memory.latitude" type="number" min="-90" max="90" step="any" className="border rounded p-1" value={form.latitude} disabled={disabled} onChange={e=>change("latitude",e.target.value)}/></label>
        <label>Länge <input data-help="ai-geo-memory.longitude" type="number" min="-180" max="180" step="any" className="border rounded p-1" value={form.longitude} disabled={disabled} onChange={e=>change("longitude",e.target.value)}/></label>
      </div>
      <label>Gültig bis <input data-help="ai-geo-memory.until" type="date" className="border rounded p-1" value={form.validUntil} disabled={disabled} onChange={e=>change("validUntil",e.target.value)}/></label>
      <label className="flex gap-2"><input data-help="ai-geo-memory.verified" type="checkbox" checked={form.verified} disabled={disabled} onChange={e=>change("verified",e.target.checked)}/> Fachlich verifiziert</label>
      <div className="flex gap-2">
        <button data-help="ai-geo-memory.save" type="button" className="bg-blue-700 text-white rounded px-2 py-1" disabled={disabled||!form.subject.trim()||!form.content.trim()||!form.latitude.trim()||!form.longitude.trim()} onClick={save}>Speichern</button>
        {selected&&<><button data-help="ai-geo-memory.forget" type="button" className="border rounded px-2 text-red-700" disabled={disabled} onClick={()=>run(async()=>{if(!window.confirm("Dieses geografische Wissen vergessen?"))return;await call("/"+selected.id,"PUT",{revision:selected.revision,forget:true});reset();await load();})}>Vergessen</button>
        <button data-help="ai-geo-memory.history" type="button" className="border rounded px-2" disabled={disabled} onClick={()=>run(async()=>setHistory((await call("/"+selected.id+"/history")).history))}>Historie</button></>}
      </div>
      {history&&<ul className="max-h-48 overflow-auto">{history.map(r=><li className="border-b p-2" key={r.created_at}>{r.operation} · {r.actor_id} · {new Date(r.created_at).toLocaleString()}<div>{r.result.content}</div></li>)}</ul>}
      {message&&<p role="status">{message}</p>}
    </div>
  </AdminSection>;
}
