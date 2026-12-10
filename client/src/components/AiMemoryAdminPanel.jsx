import React,{useEffect,useState} from "react";
import {AdminSection} from "./admin/AdminSave.jsx";
const scopeNames={system:"Systemweit",user:"Benutzer",role:"Stabsfunktion",incident:"Einsatz"};
const empty={scope:"system",targetKey:"",subject:"",content:"",validUntil:"",verified:false};
const request=async(path="",method="GET",body)=>{
  const res=await fetch("/api/admin/ai-memory"+path,{method,credentials:"include",
    ...(body?{headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}:{})});
  const data=await res.json().catch(()=>({}));
  if(!res.ok)throw Error(data.error||"Wissensverwaltung fehlgeschlagen");
  return data;
};
export default function AiMemoryAdminPanel({locked}){
  const [entries,setEntries]=useState([]),[roles,setRoles]=useState([]),[users,setUsers]=useState([]);
  const [kind,setKind]=useState(""),[query,setQuery]=useState(""),[form,setForm]=useState(empty);
  const [history,setHistory]=useState([]),[message,setMessage]=useState(""),[busy,setBusy]=useState(false);
  const [selected,setSelected]=useState(null),[historyOpen,setHistoryOpen]=useState(false);
  const load=async()=>{
    const data=await request("?kind="+encodeURIComponent(kind)+"&q="+encodeURIComponent(query));
    setEntries(data.entries);setRoles(data.roles);setUsers(data.users);
  };
  useEffect(()=>{if(!locked)load().catch(e=>setMessage(e.message));},[locked]);
  const run=async fn=>{setBusy(true);setMessage("");try{await fn();}catch(e){setMessage(e.message);}finally{setBusy(false);}};
  const change=(key,value)=>setForm(old=>({...old,[key]:value}));
  const reset=()=>{setSelected(null);setForm(empty);setHistory([]);setHistoryOpen(false);};
  const select=row=>{setSelected(row);setForm({scope:row.scope_kind,targetKey:row.scope_key,subject:row.subject,content:row.content,
    validUntil:row.valid_until?row.valid_until.slice(0,10):"",verified:row.verified});setHistory([]);setHistoryOpen(false);};
  const save=()=>run(async()=>{
    const validUntil=form.validUntil?new Date(form.validUntil+"T23:59:59").toISOString():null;
    if(selected)await request("/"+selected.id,"PUT",{revision:selected.revision,content:form.content,validUntil,verified:form.verified,forget:false});
    else await request("","POST",{scope:form.scope,targetKey:form.targetKey,subject:form.subject,content:form.content,validUntil});
    reset();await load();setMessage("Wissen gespeichert.");
  });
  const forget=()=>run(async()=>{
    if(!selected||!window.confirm("Dieses Wissen aus zukünftigen KI-Kontexten entfernen? Die Historie bleibt erhalten."))return;
    await request("/"+selected.id,"PUT",{revision:selected.revision,forget:true});
    reset();await load();setMessage("Wissen entfernt.");
  });
  return <AdminSection helpId="ai-memory" title="KI-Gedächtnis" description="Verwaltet ausdrücklich bestätigtes Wissen, dessen Gültigkeit und Änderungshistorie.">
    <div className="space-y-3 text-sm">
      <div className="flex flex-wrap gap-2">
        <input data-help="ai-memory.query" className="border rounded p-1" placeholder="Thema oder Information" value={query} onChange={e=>setQuery(e.target.value)} disabled={locked}/>
        <select data-help="ai-memory.filter" className="border rounded p-1" value={kind} onChange={e=>setKind(e.target.value)} disabled={locked}>
          <option value="">Alle Bereiche</option>{Object.entries(scopeNames).map(([id,label])=><option key={id} value={id}>{label}</option>)}
        </select>
        <button data-help="ai-memory.search" type="button" className="border rounded px-3" disabled={locked||busy} onClick={()=>run(load)}>Suchen</button>
        <button data-help="ai-memory.new" type="button" className="border rounded px-3" disabled={locked||busy} onClick={reset}>Neuer Eintrag</button>
      </div>
      <div className="max-h-56 overflow-auto border rounded">
        {entries.map(row=><button data-help="ai-memory.select" key={row.id} type="button" className="w-full text-left border-b p-2 hover:bg-blue-50"
          disabled={locked||busy} onClick={()=>select(row)}>
          <strong>{row.subject}</strong> – {scopeNames[row.scope_kind]} / {row.scope_key} · {row.verified?"verifiziert":"nicht verifiziert"}
          <div className="text-xs text-gray-600">{row.source} · {new Date(row.changed_at).toLocaleString()} · {row.valid_until?new Date(row.valid_until).toLocaleDateString():"unbefristet"}</div>
        </button>)}
        {!entries.length&&<p className="p-2 text-gray-500">Keine Einträge.</p>}
      </div>
      <div className="grid gap-2">
        <label>Gültigkeitsbereich <select data-help="ai-memory.scope" className="border rounded p-1" value={form.scope} disabled={locked||!!selected}
          onChange={e=>setForm(f=>({...f,scope:e.target.value,targetKey:""}))}>{Object.entries(scopeNames).map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></label>
        {["user","role"].includes(form.scope)&&<label>Zuordnung <select data-help="ai-memory.target" className="border rounded p-1" value={form.targetKey}
          disabled={locked||!!selected} onChange={e=>change("targetKey",e.target.value)}><option value="">Bitte auswählen</option>
          {(form.scope==="user"?users:roles).map(r=><option key={r.id} value={r.id}>{r.label}</option>)}</select></label>}
        <label>Thema <input data-help="ai-memory.subject" className="border rounded p-1 w-full" maxLength={300} value={form.subject} disabled={locked||!!selected} onChange={e=>change("subject",e.target.value)}/></label>
        <label>Information <textarea data-help="ai-memory.content" className="border rounded p-1 w-full" maxLength={4000} rows={3} value={form.content} disabled={locked} onChange={e=>change("content",e.target.value)}/></label>
        <label>Gültig bis <input data-help="ai-memory.until" type="date" className="border rounded p-1" value={form.validUntil} disabled={locked} onChange={e=>change("validUntil",e.target.value)}/></label>
        {selected&&<label><input data-help="ai-memory.verified" type="checkbox" checked={form.verified} disabled={locked} onChange={e=>change("verified",e.target.checked)}/> Fachlich verifiziert</label>}
        <div className="flex gap-2">
          <button data-help="ai-memory.save" type="button" className="bg-blue-700 text-white rounded px-3 py-1" disabled={locked||busy||!form.subject.trim()||!form.content.trim()||(["user","role"].includes(form.scope)&&!form.targetKey)} onClick={save}>Speichern</button>
          {selected&&<><button data-help="ai-memory.forget" type="button" className="border rounded px-3 py-1 text-red-700" disabled={locked||busy} onClick={forget}>Vergessen</button>
            <button data-help="ai-memory.history" type="button" className="border rounded px-3 py-1" disabled={locked||busy}
              onClick={()=>run(async()=>{setHistory((await request("/"+selected.id+"/history")).history);setHistoryOpen(true);})}>Historie</button></>}
        </div>
      </div>
      {historyOpen&&<ul className="max-h-48 overflow-auto text-xs">{history.map(row=><li key={row.revision} className="border-b p-2">
        Revision {row.revision} / {row.action} · {new Date(row.recorded_at).toLocaleString()} · {row.actor_id}
        <div className="whitespace-pre-wrap">{row.snapshot.content}</div></li>)}</ul>}
      {message&&<p role="status">{message}</p>}
    </div>
  </AdminSection>;
}
