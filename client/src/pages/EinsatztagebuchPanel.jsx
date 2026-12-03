import React,{useEffect,useRef,useState} from "react";
import DatePicker,{registerLocale} from "react-datepicker";
import deAT from "date-fns/locale/de-AT";
import format from "date-fns/format";
import "react-datepicker/dist/react-datepicker.css";

registerLocale("de-AT",deAT);
const proposalLabels={
  "message.in":"Meldung eingegangen","message.out":"Meldung ausgegangen","message.changed":"Meldung geändert",
  "incident.created":"Einsatzstelle angelegt","incident.status":"Status geändert","incident.unit":"Einheiten geändert",
  "task.created":"Aufgabe angelegt","task.completed":"Aufgabe erledigt"
};
const formatDateTime=value=>new Date(value).toLocaleString("de-AT",{timeZone:"Europe/Vienna"});
const compactButton="rounded border px-2 py-1 text-xs font-medium leading-tight disabled:opacity-40";
const fieldClass="block w-full min-w-0 rounded border border-slate-300 bg-white px-2 py-1 text-sm";
function Proposal({candidate,onDecision,busy,canEdit}){
  const event=candidate.payload;
  const [information,setInformation]=useState(event.information),[notes,setNotes]=useState("");
  return <tr className="border-t border-amber-100 align-top bg-white hover:bg-amber-50/40">
    <td className="px-2 py-1.5 text-xs break-words">
      <div className="font-medium text-slate-800">{formatDateTime(event.eventTime)}</div>
      <div className="text-slate-600">{proposalLabels[event.rule]||event.rule}{event.gz?" · GZ "+event.gz:""}</div>
      <div className="mt-0.5 font-medium">Absender: {event.sender}</div>
      {event.direction==="aus"&&<div>Empfänger: {event.address}</div>}
      {event.notes&&<div className="mt-0.5 text-[11px] text-slate-500">{event.notes}</div>}
    </td>
    <td className="px-2 py-1.5">
      {canEdit?<textarea aria-label="Vorschlag Information" value={information} onChange={e=>setInformation(e.target.value)} className={fieldClass+" resize-y"} rows={2}/>:<div className="whitespace-pre-wrap break-words">{information}</div>}
    </td>
    {canEdit&&<>
      <td className="px-2 py-1.5">
        <textarea aria-label="Ergänzung / Begründung" value={notes} onChange={e=>setNotes(e.target.value)} className={fieldClass+" resize-y"} rows={2} placeholder="Grund bei Nicht relevant"/>
      </td>
      <td className="px-2 py-1.5">
        <div className="flex flex-wrap gap-1">
          <button type="button" className={compactButton+" border-blue-700 bg-blue-700 text-white"} disabled={busy||!information.trim()} onClick={()=>onDecision(candidate,"accept",information,notes)}>Übernehmen</button>
          <button type="button" className={compactButton+" border-slate-300 bg-white text-slate-700"} title="Begründung erforderlich" disabled={busy||!notes.trim()} onClick={()=>onDecision(candidate,"reject",information,notes)}>Nicht relevant</button>
        </div>
      </td>
    </>}
  </tr>;
}
const empty=()=>({direction:"intern",address:"",information:"",notes:"",gz:"",eventTime:null,correctionOf:""});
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
    e.preventDefault();setError("");
    const enteredTime=e.currentTarget.querySelector("#etb-event-time")?.value.trim()||"";
    if(enteredTime&&(!form.eventTime||format(form.eventTime,"dd.MM.yyyy HH:mm",{locale:deAT})!==enteredTime)){
      setError("Ereigniszeit bitte im Format TT.MM.JJJJ HH:MM eingeben.");return;
    }
    setBusy(true);
    try{
      const payload={...form,scenarioId:data.context.scenarioId,gzId:initialReference?.gzId||null,incidentId:initialReference?.incidentId||null,requestId:id,eventTime:enteredTime?form.eventTime.toISOString():null};
      const r=await fetch("/api/protokolle/etb/entries",{method:"POST",credentials:"include",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)});
      const j=await r.json();
      if(!r.ok)throw new Error(j.error||"Speichern fehlgeschlagen.");
      setForm(createForm());setId(requestId());await refresh();onSaved?.();
    }catch(e){setError(e.message);}finally{setBusy(false);}
  };
  const close=()=>{if(!busy){dialogRef.current?.close();onClose?.();}};
  return <dialog ref={dialogRef} aria-labelledby="etb-dialog-title" aria-modal="true" onCancel={e=>{e.preventDefault();close();}}
    className="fixed inset-0 m-auto w-[96vw] max-w-7xl max-h-[94vh] overflow-y-auto rounded-xl bg-white text-gray-900 p-2 sm:p-3 shadow-2xl backdrop:bg-black/40 space-y-2 text-sm">
    <div className="flex items-center justify-between gap-2 pb-1">
      <div className="min-w-0">
        <h2 id="etb-dialog-title" className="text-base font-semibold">Einsatztagebuch – Einträge</h2>
        {data?.context?.scenarioId&&<p className="text-xs text-slate-600 break-words">{[data.context.stab,data.context.einsatztitel].filter(Boolean).join(" · ")}</p>}
      </div>
      <button type="button" onClick={close} disabled={busy} className={compactButton+" shrink-0 border-slate-300"}>Schließen</button>
    </div>
    {error&&<p role="alert" className="text-sm text-red-700">{error}</p>}
    {!data&&!error&&<p role="status">Einsatztagebuch wird geladen …</p>}
    {data&&!data.context.scenarioId&&<p>Zum Erfassen zuerst einen Einsatz eröffnen.</p>}
    {data?.context?.scenarioId&&<>
      <section aria-labelledby="etb-proposals-title" className="rounded-md border border-amber-200 bg-amber-50">
        <div className="flex flex-wrap gap-2 items-center justify-between rounded-t-md bg-amber-100 px-2 py-1.5">
          <h3 id="etb-proposals-title" className="font-semibold text-amber-950">Offene Übernahmevorschläge ({proposals.length})</h3>
          <button type="button" disabled={busy} className={compactButton+" border-amber-300 bg-white"} onClick={()=>refresh().catch(e=>setError(e.message))}>Aktualisieren</button>
        </div>
        {automationStatus==="existing-scenario"&&<p className="px-2 py-1 text-xs text-slate-600">Bestehender Einsatz: Automatik verwendet die gespeicherte Ereignis-ID als Zeitgrenze.</p>}
        {automationStatus==="messages-only"&&<p role="status" className="px-2 py-1 text-xs text-amber-800">Kein verlässlicher Stabsbeginn vorhanden. Nur eindeutig diesem Einsatz zugeordnete Meldungen werden berücksichtigt, keine Lage-/Aufgabenjournale.</p>}
        {automationStatus==="ended"&&<p role="status" className="px-2 py-1 text-xs text-slate-600">Einsatz beendet: Es werden keine neuen Vorschläge erzeugt.</p>}
        {proposalError&&<p role="alert" className="px-2 py-1 text-red-700">{proposalError}</p>}
        {!proposals.length&&!proposalError&&<p className="px-2 py-1.5 text-xs text-slate-600">Keine offenen Vorschläge.</p>}
        {proposals.length>0&&<div className="max-h-[30vh] overflow-auto rounded-b-md">
          <table className="w-full table-fixed border-collapse text-sm" style={{minWidth:data.canEdit?760:420}} aria-labelledby="etb-proposals-title">
            <thead className="sticky top-0 z-10 bg-amber-50 text-xs text-amber-950"><tr>
              <th scope="col" className="w-[24%] px-2 py-1 text-left">Zeit / Absender / Quelle</th>
              <th scope="col" className="px-2 py-1 text-left">Information</th>
              {data.canEdit&&<>
                <th scope="col" className="w-[24%] px-2 py-1 text-left">Ergänzung / Begründung</th>
                <th scope="col" className="w-[172px] px-2 py-1 text-left">Aktion</th>
              </>}
            </tr></thead>
            <tbody>{proposals.map(candidate=><Proposal key={candidate.source_key} candidate={candidate} canEdit={data.canEdit} busy={busy} onDecision={decide}/>)}</tbody>
          </table>
        </div>}
      </section>
      <section aria-labelledby="etb-list-title" className="rounded-md border border-slate-300 bg-white">
        <div className="flex items-center justify-between gap-2 rounded-t-md bg-slate-100 px-2 py-1.5">
          <h3 id="etb-list-title" className="font-semibold text-slate-900">Vorhandene Einträge ({data.entries.length})</h3>
        </div>
        {data.entries.length>0?<div className="max-h-[35vh] overflow-auto rounded-b-md">
          <table className="w-full min-w-[730px] table-fixed border-collapse text-xs" aria-labelledby="etb-list-title">
            <thead className="sticky top-0 z-10 bg-slate-50"><tr>
              <th scope="col" className="w-12 px-2 py-1 text-left">Lfd. Nr.</th>
              <th scope="col" className="w-[145px] px-2 py-1 text-left">Datum/Uhrzeit</th>
              <th scope="col" className="w-[65px] px-2 py-1 text-left">Richtung</th>
              <th scope="col" className="w-[20%] px-2 py-1 text-left">Absender/Empfänger</th>
              <th scope="col" className="px-2 py-1 text-left">Information</th>
              <th scope="col" className="w-[23%] px-2 py-1 text-left">Anmerkungen</th>
            </tr></thead>
            <tbody>{data.entries.map(row=><tr key={row.id} className="border-t border-slate-200 align-top even:bg-slate-50">{[row.nr,formatDateTime(row.registered_at),row.direction,row.direction==="aus"?row.sender+" → "+row.address:row.sender,row.information,[row.source_mode==="auto"?"Automatik":row.source_mode==="proposal"?"Bestätigter Vorschlag":"",row.gz?"GZ "+row.gz:"",row.incident_id?"Einsatzstelle "+(row.incident_label||row.incident_id):"",row.correction_of?"Korrektur zu ETB "+row.correction_of:"",row.notes].filter(Boolean).join("; ")].map((v,i)=><td key={i} className="px-2 py-1.5 whitespace-pre-wrap break-words">{v}</td>)}</tr>)}</tbody>
          </table>
        </div>:<p className="px-2 py-1.5 text-xs text-slate-600">Keine ETB-Einträge vorhanden.</p>}
      </section>
      {data.canEdit&&<form aria-labelledby="etb-entry-title" onSubmit={submit} className="rounded-md border border-blue-200 bg-blue-50">
        <h3 id="etb-entry-title" className="rounded-t-md bg-blue-100 px-2 py-1.5 font-semibold text-blue-950">Neuer ETB-Eintrag</h3>
        <div className="grid gap-2 p-2">
          {initialReference&&<p className="text-xs text-blue-900 break-words">Bezug: {initialReference.label}. Information und Grund eigenständig erfassen.</p>}
          <div className={"grid grid-cols-1 gap-2 sm:grid-cols-2 items-start "+(form.direction==="aus"?"lg:grid-cols-[9rem_minmax(0,1fr)_minmax(0,1fr)_13rem]":"lg:grid-cols-[9rem_minmax(0,1fr)_13rem]")}>
            <label className="min-w-0 text-xs font-medium">Richtung
              <select className={fieldClass} value={form.direction} onChange={e=>set("direction",e.target.value)}>
                <option value="intern">Intern</option><option value="ein">Eingang</option><option value="aus">Ausgang</option>
              </select>
            </label>
            {form.direction!=="ein"&&<div className="min-w-0 text-xs font-medium">Absender (automatisch)<div className="mt-0.5 rounded border border-blue-200 bg-white px-2 py-1 text-sm font-normal break-words">{data.defaultSender}</div></div>}
            {form.direction!=="intern"&&<label className="min-w-0 text-xs font-medium">{form.direction==="ein"?"Absender":"Empfänger"}
              <input required className={fieldClass} value={form.address} onChange={e=>set("address",e.target.value)}/>
            </label>}
            <div className="min-w-0 text-xs font-medium"><label htmlFor="etb-event-time">Ereigniszeit (optional)</label>
              <DatePicker id="etb-event-time" selected={form.eventTime} onChange={date=>set("eventTime",date)} locale="de-AT"
                showTimeSelect timeFormat="HH:mm" timeIntervals={5} timeCaption="Uhrzeit" dateFormat="dd.MM.yyyy HH:mm"
                placeholderText="TT.MM.JJJJ HH:MM" className={fieldClass+" pr-7"} wrapperClassName="w-full" isClearable strictParsing
                clearButtonTitle="Ereigniszeit löschen" previousMonthAriaLabel="Vorheriger Monat" nextMonthAriaLabel="Nächster Monat"
                previousMonthButtonLabel="Vorheriger Monat" nextMonthButtonLabel="Nächster Monat"
                popperPlacement="top-start" popperClassName="!z-30" popperProps={{strategy:"fixed"}}/>
            </div>
          </div>
          <div className="grid grid-cols-1 gap-2 md:grid-cols-[2fr_1fr]">
            <label className="min-w-0 text-xs font-medium">Information
              <textarea className={fieldClass+" resize-y"} rows={3} required value={form.information} onChange={e=>set("information",e.target.value)} placeholder="Einsatzrelevantes Ereignis, Entscheidung oder Maßnahme"/>
            </label>
            <label className="min-w-0 text-xs font-medium">Anmerkungen / Gründe
              <textarea className={fieldClass+" resize-y"} rows={3} value={form.notes} onChange={e=>set("notes",e.target.value)}/>
            </label>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <label className="w-36 text-xs font-medium">GZ (optional)
              <input type="number" min="1" step="1" title="Verweis auf bestehende Meldung" className={fieldClass} value={form.gz} readOnly={Boolean(initialReference?.gz)} onChange={e=>set("gz",e.target.value)}/>
            </label>
            <label className="w-40 text-xs font-medium">Korrektur zu ETB-Nr. (optional)
              <input type="number" min="1" step="1" className={fieldClass} value={form.correctionOf} onChange={e=>set("correctionOf",e.target.value)}/>
            </label>
            <button disabled={busy} className="ml-auto rounded border border-blue-700 bg-blue-700 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-40">{busy?"Speichern …":"ETB-Eintrag speichern"}</button>
          </div>
        </div>
      </form>}
    </>}
  </dialog>;
}
