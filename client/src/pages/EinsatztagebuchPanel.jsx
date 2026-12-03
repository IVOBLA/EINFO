import React,{useEffect,useRef,useState} from "react";
const empty=()=>({direction:"intern",address:"",information:"",notes:"",gz:"",eventTime:"",correctionOf:""});
const requestId=()=>crypto.randomUUID?.() || "10000000-1000-4000-8000-100000000000".replace(/[018]/g,c=>(Number(c)^crypto.getRandomValues(new Uint8Array(1))[0]&15>>Number(c)/4).toString(16));

export default function EinsatztagebuchPanel({onSaved,onClose,initialReference=null}){
  const dialogRef=useRef(null);
  useEffect(()=>{
    const dialog=dialogRef.current;
    if(!dialog.open) dialog.showModal();
    return ()=>{if(dialog.open)dialog.close();};
  },[]);
  const [data,setData]=useState(null),[error,setError]=useState(""),[busy,setBusy]=useState(false);
  const createForm=()=>({...empty(),gz:initialReference?.gz?String(initialReference.gz):"",direction:initialReference?.direction||"intern",address:initialReference?.address||""});
  const [form,setForm]=useState(createForm),[id,setId]=useState(requestId);
  const refresh=async()=>{
    const r=await fetch("/api/protokolle/etb/entries",{credentials:"include",cache:"no-store"});
    if(!r.ok)throw new Error("Einsatztagebuch konnte nicht geladen werden.");
    setData(await r.json());
  };
  useEffect(()=>{refresh().catch(e=>setError(e.message));},[]);
  const set=(k,v)=>setForm(prev=>({...prev,[k]:v}));
  const submit=async e=>{
    e.preventDefault();setBusy(true);setError("");
    try{
      const payload={...form,scenarioId:data.context.scenarioId,gzId:initialReference?.gzId||null,incidentId:initialReference?.incidentId||null,requestId:id,eventTime:form.eventTime?new Date(form.eventTime).toISOString():null};
      const r=await fetch("/api/protokolle/etb/entries",{method:"POST",credentials:"include",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)});
      const j=await r.json();
      if(!r.ok)throw new Error(j.error||"Speichern fehlgeschlagen.");
      setForm(createForm());setId(requestId());await refresh();onSaved?.();
    }catch(e){setError(e.message);}finally{setBusy(false);}
  };
  const close=()=>{if(!busy){dialogRef.current?.close();onClose?.();}};
  return <dialog ref={dialogRef} aria-labelledby="etb-dialog-title" aria-modal="true" onCancel={e=>{e.preventDefault();close();}}
    className="fixed inset-0 m-auto w-[95vw] max-w-6xl max-h-[90vh] overflow-y-auto rounded-xl bg-white text-gray-900 p-4 md:p-6 shadow-2xl backdrop:bg-black/40 space-y-3">
    <div className="flex items-center justify-between gap-3">
      <h2 id="etb-dialog-title" className="text-lg font-semibold">Einsatztagebuch – Einträge</h2>
      <button type="button" onClick={close} disabled={busy} className="border rounded px-3 py-2 disabled:opacity-40">Schließen</button>
    </div>
    {error&&<p role="alert" className="text-red-700">{error}</p>}
    {!data&&!error&&<p role="status">Einsatztagebuch wird geladen …</p>}
    {data&&!data.context.scenarioId&&<p>Zum Erfassen zuerst einen Einsatz eröffnen.</p>}
    {data?.context?.scenarioId&&<>
      <p className="text-sm text-gray-600">{data.context.stab} · {data.context.einsatztitel}</p>
      {initialReference&&<p className="rounded border bg-blue-50 p-2 text-sm">Bezug: {initialReference.label}. Bitte die einsatzrelevante Information und den Grund eigenständig erfassen.</p>}
      <p className="text-sm text-gray-600">Nur wesentliche Ereignisse, Entscheidungen und Maßnahmen erfassen. Meldungen werden nicht automatisch übernommen.</p>
      <section aria-labelledby="etb-list-title" className="space-y-2">
        <h3 id="etb-list-title" className="font-semibold">Vorhandene Einträge</h3>
        <div className="max-h-[35vh] overflow-auto"><table className="w-full text-sm border-collapse"><thead className="sticky top-0 bg-gray-50"><tr>{["Lfd. Nr.","Datum/Uhrzeit","Richtung","Absender/Empfänger","Information","Anmerkungen"].map(h=><th key={h} className="border p-2 text-left">{h}</th>)}</tr></thead>
          <tbody>{data.entries.map(row=><tr key={row.id}>{[row.nr,new Date(row.registered_at).toLocaleString("de-AT",{timeZone:"Europe/Vienna"}),row.direction,row.address,row.information,[row.gz?"GZ "+row.gz:"",row.incident_id?"Einsatzstelle "+(row.incident_label||row.incident_id):"",row.correction_of?"Korrektur zu ETB "+row.correction_of:"",row.notes].filter(Boolean).join("; ")].map((v,i)=><td key={i} className="border p-2 whitespace-pre-wrap">{v}</td>)}</tr>)}</tbody></table></div>
        {!data.entries.length&&<p>Keine ETB-Einträge vorhanden.</p>}
      </section>
      {data.canEdit&&<form aria-labelledby="etb-entry-title" onSubmit={submit} className="grid gap-2 border-t pt-3">
        <h3 id="etb-entry-title" className="font-semibold">Neuer ETB-Eintrag</h3>
        <label>Richtung <select className="border rounded p-1" value={form.direction} onChange={e=>set("direction",e.target.value)}>
          <option value="intern">Intern</option><option value="ein">Eingang</option><option value="aus">Ausgang</option>
        </select></label>
        {form.direction!=="intern"&&<label>Absender / Empfänger <input required className="border rounded p-1 w-full" value={form.address} onChange={e=>set("address",e.target.value)}/></label>}
        <label>Ereigniszeit (optional, abweichend von der Registrierung) <input type="datetime-local" className="border rounded p-1" value={form.eventTime} onChange={e=>set("eventTime",e.target.value)}/></label>
        <label>Information <textarea className="border rounded p-2 w-full" required value={form.information} onChange={e=>set("information",e.target.value)} placeholder="Einsatzrelevantes Ereignis, Entscheidung oder Maßnahme eigenständig festhalten"/></label>
        <label>Anmerkungen / Gründe <textarea className="border rounded p-2 w-full" value={form.notes} onChange={e=>set("notes",e.target.value)}/></label>
        <label>GZ (optional, nur Verweis auf bestehende Meldung) <input type="number" min="1" step="1" className="border rounded p-1" value={form.gz} readOnly={Boolean(initialReference?.gz)} onChange={e=>set("gz",e.target.value)}/></label>
        <label>Korrektur zu ETB-Nr. (optional) <input type="number" min="1" step="1" className="border rounded p-1" value={form.correctionOf} onChange={e=>set("correctionOf",e.target.value)}/></label>
        <button disabled={busy} className="rounded bg-blue-700 text-white px-4 py-2 justify-self-start">{busy?"Speichern …":"ETB-Eintrag speichern"}</button>
      </form>}
    </>}
  </dialog>;
}
