import React,{useEffect,useRef,useState} from "react";
function Proposal({candidate,onDecision,busy,canEdit}){
  const event=candidate.payload;
  const [information,setInformation]=useState(event.information),[notes,setNotes]=useState("");
  return <article className="border rounded p-2 space-y-2">
    <div className="text-xs text-gray-600">{new Date(event.eventTime).toLocaleString("de-AT",{timeZone:"Europe/Vienna"})} · {event.rule} {event.gz?" · GZ "+event.gz:""} · Absender: {event.sender} {event.direction==="aus"?" · Empfänger: "+event.address:""}</div>
    <label className="block">Information<textarea aria-label="Vorschlag Information" value={information} readOnly={!canEdit} onChange={e=>setInformation(e.target.value)} className="border rounded p-2 w-full" rows={2}/></label>
    <p className="text-xs text-gray-600">{event.notes}</p>
    {canEdit&&<>
      <label className="block">Ergänzung / Begründung<textarea value={notes} onChange={e=>setNotes(e.target.value)} className="border rounded p-2 w-full" rows={2}/></label>
      <div className="flex gap-2">
        <button type="button" className="rounded bg-blue-700 text-white px-3 py-1 disabled:opacity-40" disabled={busy||!information.trim()} onClick={()=>onDecision(candidate,"accept",information,notes)}>Übernehmen</button>
        <button type="button" className="rounded border px-3 py-1 disabled:opacity-40" disabled={busy||!notes.trim()} onClick={()=>onDecision(candidate,"reject",information,notes)}>Mit Begründung verwerfen</button>
      </div>
    </>}
  </article>;
}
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
  const [proposals,setProposals]=useState([]),[proposalError,setProposalError]=useState(""),[automationStatus,setAutomationStatus]=useState(null);
  const [form,setForm]=useState(createForm),[id,setId]=useState(requestId);
  const refresh=async()=>{
    // Synchronize the source events first; automatic ETB entries produced
    // by that request must already be visible in the subsequent table load.
    let list=null;
    try {
      const p=await fetch("/api/protokolle/etb/proposals",{credentials:"include",cache:"no-store"});
      if(!p.ok)throw new Error("ETB-Vorschläge konnten nicht geladen werden.");
      list=await p.json();setProposalError("");
    }catch(e){setProposalError(e.message);}
    const r=await fetch("/api/protokolle/etb/entries",{credentials:"include",cache:"no-store"});
    if(!r.ok)throw new Error("Einsatztagebuch konnte nicht geladen werden.");
    const j=await r.json();setData(j);
    const same=list&&list.scenarioId===j.context.scenarioId;
    setProposals(same?list.proposals:[]);
    setAutomationStatus(same?list.automationStatus:null);
    if(list&&!same)setProposalError("Einsatz wurde gewechselt. Bitte aktualisieren.");
  };
  useEffect(()=>{refresh().catch(e=>setError(e.message));},[]);
  async function decide(candidate,decision,information,notes){
    setBusy(true);setError("");
    try{
      const r=await fetch("/api/protokolle/etb/proposals/decision",{method:"POST",credentials:"include",headers:{"Content-Type":"application/json"},body:JSON.stringify({scenarioId:data.context.scenarioId,sourceKey:candidate.source_key,decision,information,notes})});
      const j=await r.json();if(!r.ok)throw new Error(j.error||"Entscheidung fehlgeschlagen");
      await refresh();onSaved?.();
    }catch(e){setError(e.message);}finally{setBusy(false);}
  }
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
      <p className="text-sm text-gray-600">Nur wesentliche Ereignisse, Entscheidungen und Maßnahmen erfassen. Regelbasierte Vorschläge bestätigen oder mit Begründung verwerfen; automatisch übernommene Einträge sind gekennzeichnet.</p>
      <section aria-labelledby="etb-proposals-title" className="space-y-2">
        <div className="flex gap-2 items-center justify-between">
          <h3 id="etb-proposals-title" className="font-semibold">Offene Übernahmevorschläge ({proposals.length})</h3>
          <button type="button" disabled={busy} className="rounded border px-3 py-1" onClick={()=>refresh().catch(e=>setError(e.message))}>Aktualisieren</button>
        </div>
        {automationStatus==="existing-scenario"&&<p className="text-xs text-gray-600">Bestehender Einsatz: Automatik verwendet die gespeicherte Ereignis-ID als Zeitgrenze.</p>}
        {automationStatus==="messages-only"&&<p role="status" className="text-amber-800 text-sm">Kein verlässlicher Stabsbeginn vorhanden. Nur eindeutig diesem Einsatz zugeordnete Meldungen werden berücksichtigt, keine Lage-/Aufgabenjournale.</p>}
        {automationStatus==="ended"&&<p role="status" className="text-gray-600 text-sm">Einsatz beendet: Es werden keine neuen Vorschläge erzeugt.</p>}
        {proposalError&&<p role="alert" className="text-red-700">{proposalError}</p>}
        {!proposals.length&&!proposalError&&<p>Keine offenen Vorschläge.</p>}
        <div className="max-h-[35vh] overflow-auto space-y-2">
          {proposals.map(candidate=><Proposal key={candidate.source_key} candidate={candidate} canEdit={data.canEdit} busy={busy} onDecision={decide}/>)}
        </div>
      </section>
      <section aria-labelledby="etb-list-title" className="space-y-2">
        <h3 id="etb-list-title" className="font-semibold">Vorhandene Einträge</h3>
        <div className="max-h-[35vh] overflow-auto"><table className="w-full text-sm border-collapse"><thead className="sticky top-0 bg-gray-50"><tr>{["Lfd. Nr.","Datum/Uhrzeit","Richtung","Absender/Empfänger","Information","Anmerkungen"].map(h=><th key={h} className="border p-2 text-left">{h}</th>)}</tr></thead>
          <tbody>{data.entries.map(row=><tr key={row.id}>{[row.nr,new Date(row.registered_at).toLocaleString("de-AT",{timeZone:"Europe/Vienna"}),row.direction,row.direction==="aus"?row.sender+" → "+row.address:row.sender,row.information,[row.source_mode==="auto"?"Automatik":row.source_mode==="proposal"?"Bestätigter Vorschlag":"",row.gz?"GZ "+row.gz:"",row.incident_id?"Einsatzstelle "+(row.incident_label||row.incident_id):"",row.correction_of?"Korrektur zu ETB "+row.correction_of:"",row.notes].filter(Boolean).join("; ")].map((v,i)=><td key={i} className="border p-2 whitespace-pre-wrap">{v}</td>)}</tr>)}</tbody></table></div>
        {!data.entries.length&&<p>Keine ETB-Einträge vorhanden.</p>}
      </section>
      {data.canEdit&&<form aria-labelledby="etb-entry-title" onSubmit={submit} className="grid gap-2 border-t pt-3">
        <h3 id="etb-entry-title" className="font-semibold">Neuer ETB-Eintrag</h3>
        <label>Richtung <select className="border rounded p-1" value={form.direction} onChange={e=>set("direction",e.target.value)}>
          <option value="intern">Intern</option><option value="ein">Eingang</option><option value="aus">Ausgang</option>
        </select></label>
        {form.direction!=="ein"&&<p className="text-sm">Absender: <strong>{data.defaultSender}</strong> (automatisch)</p>}
        {form.direction!=="intern"&&<label>{form.direction==="ein"?"Absender":"Empfänger"} <input required className="border rounded p-1 w-full" value={form.address} onChange={e=>set("address",e.target.value)}/></label>}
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
