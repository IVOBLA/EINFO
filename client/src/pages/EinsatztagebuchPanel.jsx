import {useDemoMode} from "../components/DemoModeProvider.jsx";
import React,{useEffect,useId,useRef,useState} from "react";
import DatePicker,{registerLocale} from "react-datepicker";
import ThesaurusTextarea from "../components/ThesaurusTextarea.jsx";
import deAT from "date-fns/locale/de-AT";
import format from "date-fns/format";
import "react-datepicker/dist/react-datepicker.css";

registerLocale("de-AT",deAT);
const proposalLabels={
  "message.in":"Meldung eingegangen","message.out":"Meldung ausgegangen","message.changed":"Meldung geändert",
  "incident.created":"Einsatz angelegt","incident.status":"Einsatz: Status geändert","incident.unit":"Einsatz: Einheiten geändert",
  "section.created":"Abschnitt angelegt","section.status":"Abschnitt: Status geändert","section.unit":"Abschnitt: Einheiten geändert",
  "area.created":"Freier Bereich angelegt","area.status":"Freier Bereich: Status geändert","area.unit":"Freier Bereich: Einheiten geändert",
  "task.created":"Aufgabe angelegt","task.completed":"Aufgabe erledigt",
  "regional.warnings":"Offizielle Wetterwarnung","regional.measured":"Wetter-Messung",
  "regional.nowcast":"Nowcast","regional.forecast":"Wetterprognose","regional.pegel":"Pegel"
};
const formatDateTime=value=>new Date(value).toLocaleString("de-AT",{timeZone:"Europe/Vienna"});
const compactButton="rounded border px-2 py-1 text-xs font-medium leading-tight disabled:opacity-40";
const fieldClass="block w-full min-w-0 rounded border border-slate-300 bg-white px-2 py-1 text-sm";
const summaryCell="px-2 py-1 truncate align-middle";
const scopeHeaders=scope=>scope?{"X-EINFO-Operational-Scope":JSON.stringify(scope)}:{};
const detailLabel="text-xs font-semibold text-slate-600";
const senderAddress=(direction,sender,address)=>direction==="aus"?sender+" → "+address:sender;
const entryNotes=row=>[row.regionalDescription,row.source_mode==="auto"?"Automatik":"",row.gz?"GZ "+row.gz:"",row.incident_id?"Einsatzstelle "+(row.incident_label||row.incident_id):"",row.correction_of?"Korrektur zu ETB "+row.correction_of:"",row.notes].filter(Boolean).join("; ");
function RowToggle({expanded,onToggle,detailId,label,children}){
  return <button type="button" aria-label={label} aria-expanded={expanded} aria-controls={expanded?detailId:undefined}
    className="flex max-w-full items-center gap-1 text-left hover:underline focus-visible:outline-blue-600"
    onClick={e=>{e.stopPropagation();onToggle();}}>
    <span aria-hidden="true" className="shrink-0">{expanded?"▾":"▸"}</span>
    <span className="truncate">{children}</span>
  </button>;
}
function Proposal({candidate,onDecision,busy,canEdit,selected,onSelect,rejectLabel="Nicht relevant"}){
  const informationId=useId();
  const event=candidate.payload;
  const [information,setInformation]=useState(event.information),[notes,setNotes]=useState("");
  const [expanded,setExpanded]=useState(false),detailId=useId();
  const toggle=()=>setExpanded(value=>!value);
  return <>
    <tr onClick={toggle} className="cursor-pointer border-t border-amber-100 bg-white hover:bg-amber-100/60">
      {canEdit&&<td className="px-2 text-center" onClick={e=>e.stopPropagation()}><input type="checkbox" aria-label={"Vorschlag auswählen: "+event.information} checked={selected} disabled={busy} onChange={e=>onSelect(candidate.source_key,e.target.checked)}/></td>}
      <td className={summaryCell}>
        <RowToggle expanded={expanded} onToggle={toggle} detailId={detailId} label={"Vorschlagsdetails: "+information.replace(/\s+/g," ").slice(0,100)}>{formatDateTime(event.eventTime)}</RowToggle>
      </td>
      <td className={summaryCell}>{senderAddress(event.direction,event.sender,event.address)}</td>
      <td className={summaryCell}>{information.replace(/\s+/g," ")}</td>
      {canEdit&&<td className="px-2 py-0.5 whitespace-nowrap" onClick={e=>e.stopPropagation()}>
        <div className="flex items-center gap-1">
          <button type="button" className={compactButton+" border-blue-700 bg-blue-700 text-white"} disabled={busy||!information.trim()} onClick={()=>onDecision(candidate,"accept",information,notes)}>Übernehmen</button>
          <button type="button" className={compactButton+" border-slate-300 bg-white text-slate-700"} disabled={busy} onClick={()=>onDecision(candidate,"reject",information,notes.trim()||"Nicht relevant")}>{rejectLabel}</button>
        </div>
      </td>}
    </tr>
    {expanded&&<tr id={detailId} className="border-t border-amber-100 bg-amber-50">
      <td colSpan={canEdit?5:3} className="px-3 py-2">
        <div className="grid gap-2 md:grid-cols-[1fr_2fr_1fr]">
          <div className="min-w-0 break-words text-xs">
            <div className={detailLabel}>Quelle / Ereignis</div>
            <div>{formatDateTime(event.eventTime)}</div>
            <div>{proposalLabels[event.rule]||event.rule}{event.gz?" · GZ "+event.gz:""}</div>
            <div>Absender: {event.sender}</div>
            {event.direction==="aus"&&<div>Empfänger: {event.address}</div>}
            {event.notes&&<div className="mt-1 text-slate-600 whitespace-pre-wrap">{event.notes}</div>}
          </div>
          {canEdit?<div className="min-w-0"><label htmlFor={informationId} className={detailLabel+" block h-7"}>Information</label>
            <ThesaurusTextarea id={informationId} speech suggestionsInFlow aria-label="Vorschlag Information" value={information} onChange={e=>setInformation(e.target.value)} className={fieldClass+" resize-y font-normal"} rows={3}/>
          </div>:<div className="min-w-0"><div className={detailLabel}>Information</div><div className="whitespace-pre-wrap break-words">{information}</div></div>}
          {canEdit&&<label className={detailLabel}>Ergänzung / Begründung (optional)
            <textarea aria-label="Ergänzung / Begründung" value={notes} onChange={e=>setNotes(e.target.value)} className={fieldClass+" resize-y font-normal"} rows={3} placeholder="Optionaler Grund"/>
          </label>}
        </div>
      </td>
    </tr>}
  </>;
}
function RevisionHistory({row}){
  const history=row.revision_history||[];
  if(!history.length)return null;
  return <details className="mt-2 border-t border-slate-200 pt-1">
    <summary className="cursor-pointer font-medium">Änderungsverlauf ({history.length})</summary>
    <div className="mt-1 space-y-2">
      {[...history].reverse().map(change=><div key={change.revision} className="rounded border border-slate-200 bg-white p-2">
        <div className="font-medium">{formatDateTime(change.at)} · {change.actor_name} · Revision {change.revision}</div>
        <div className="grid gap-2 sm:grid-cols-2">
          {[[ "Vorher",change.before],["Nachher",change.after]].map(([label,value])=><div key={label} className="min-w-0 whitespace-pre-wrap break-words">
            <div className={detailLabel}>{label}</div>
            <div>{value.direction} · {senderAddress(value.direction,value.sender,value.address)}</div>
            {value.event_time&&<div>Ereigniszeit: {formatDateTime(value.event_time)}</div>}
            <div>{value.information}</div>
            {value.notes&&<div className="text-slate-600">Anmerkungen: {value.notes}</div>}
          </div>)}
        </div>
      </div>)}
    </div>
  </details>;
}
function ExistingEntry({row,scenarioId,canEdit,busy,onEdit,onUpload}){
  const informationId=useId();
  const [expanded,setExpanded]=useState(false),detailId=useId(),eventTimeId=useId();
  const [draft,setDraft]=useState(null),[editError,setEditError]=useState("");
  const toggle=()=>setExpanded(value=>!value);
  const notes=entryNotes(row);
  const beginEdit=()=>{setEditError("");setDraft({revision:row.revision??0,direction:row.direction,sender:row.sender,address:row.direction==="aus"?row.address:"",
    information:row.information,notes:row.notes||"",eventTime:row.event_time?new Date(row.event_time):null});};
  const set=(key,value)=>setDraft(prev=>({...prev,[key]:value}));
  const save=async e=>{
    e.preventDefault();setEditError("");
    const enteredTime=e.currentTarget.querySelector('input[name="eventTime"]')?.value.trim()||"";
    if(enteredTime&&(!draft.eventTime||format(draft.eventTime,"dd.MM.yyyy HH:mm",{locale:deAT})!==enteredTime)){
      setEditError("Ereigniszeit bitte im Format TT.MM.JJJJ HH:MM eingeben.");return;
    }
    const patch={...draft,address:draft.direction==="aus"?draft.address:draft.direction==="ein"?draft.sender:"",
      eventTime:enteredTime?draft.eventTime.toISOString():null};
    if(await onEdit(row,patch))setDraft(null);
  };
  return <>
    <tr onClick={toggle} className="cursor-pointer border-t border-slate-200 hover:bg-slate-100">
      <td className={summaryCell}><RowToggle expanded={expanded} onToggle={toggle} detailId={detailId} label={"Details zu ETB-Eintrag "+row.nr}>{row.nr}</RowToggle></td>
      {[formatDateTime(row.registered_at),row.direction,senderAddress(row.direction,row.sender,row.address),row.information.replace(/\s+/g," "),notes.replace(/\s+/g," ")].map((value,i)=><td key={i} className={summaryCell}>{value}</td>)}
    </tr>
    {expanded&&<tr id={detailId} className="border-t border-slate-200 bg-slate-50">
      <td colSpan={6} className="px-3 py-2">
        {draft&&canEdit?<form aria-label={"ETB-Eintrag "+row.nr+" bearbeiten"} onSubmit={save} className="grid gap-2">
          {editError&&<p role="alert" className="text-red-700">{editError}</p>}
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            <label className={detailLabel}>Richtung<select className={fieldClass} value={draft.direction} onChange={e=>set("direction",e.target.value)}><option value="intern">Intern</option><option value="ein">Eingang</option><option value="aus">Ausgang</option></select></label>
            <label className={detailLabel}>Absender<input className={fieldClass} required value={draft.sender} onChange={e=>set("sender",e.target.value)}/></label>
            {draft.direction==="aus"&&<label className={detailLabel}>Empfänger<input className={fieldClass} required value={draft.address} onChange={e=>set("address",e.target.value)}/></label>}
            <div className={detailLabel}><label htmlFor={eventTimeId}>Ereigniszeit (optional)</label>
              <DatePicker id={eventTimeId} name="eventTime" selected={draft.eventTime} onChange={date=>set("eventTime",date)} locale="de-AT" showTimeSelect
                timeFormat="HH:mm" timeIntervals={5} timeCaption="Uhrzeit" dateFormat="dd.MM.yyyy HH:mm" placeholderText="TT.MM.JJJJ HH:MM"
                className={fieldClass+" pr-7"} wrapperClassName="w-full" isClearable strictParsing clearButtonTitle="Ereigniszeit löschen"
                previousMonthButtonLabel="Vorheriger Monat" nextMonthButtonLabel="Nächster Monat" popperClassName="!z-30" popperProps={{strategy:"fixed"}}/>
            </div>
          </div>
          <div className="grid gap-2 sm:grid-cols-[2fr_1fr]">
            <div className="min-w-0"><label htmlFor={informationId} className={detailLabel+" block h-7"}>Information</label><ThesaurusTextarea id={informationId} speech suggestionsInFlow className={fieldClass+" resize-y"} rows={3} required value={draft.information} onChange={e=>set("information",e.target.value)}/></div>
            <label className={detailLabel}>Anmerkungen<textarea className={fieldClass+" resize-y"} rows={3} value={draft.notes} onChange={e=>set("notes",e.target.value)}/></label>
          </div>
          <div className="flex gap-2">
            <button className={compactButton+" border-blue-700 bg-blue-700 text-white"} disabled={busy||!draft.information.trim()||!draft.sender.trim()||(draft.direction==="aus"&&!draft.address.trim())}>Änderungen speichern</button>
            <button type="button" className={compactButton+" border-slate-300 bg-white"} disabled={busy} onClick={()=>setDraft(null)}>Abbrechen</button>
          </div>
        </form>:<>
          <div className="grid gap-2 md:grid-cols-[1fr_2fr_1fr]">
            <div className="min-w-0 break-words">
              <div className={detailLabel}>ETB {row.nr} · {row.direction}</div>
              <div>Registriert: {formatDateTime(row.registered_at)}</div>
              {row.event_time&&<div>Ereigniszeit: {formatDateTime(row.event_time)}</div>}
              <div>Absender: {row.sender}</div>
              {row.direction==="aus"&&<div>Empfänger: {row.address}</div>}
            </div>
            <div className="min-w-0"><div className={detailLabel}>Information</div><div className="whitespace-pre-wrap break-words">{row.information}</div></div>
            <div className="min-w-0"><div className={detailLabel}>Anmerkungen</div><div className="whitespace-pre-wrap break-words">{notes||"–"}</div></div>
          </div>
          {canEdit&&<button type="button" className={compactButton+" mt-2 border-blue-700 bg-white text-blue-700"} disabled={busy} onClick={beginEdit}>Bearbeiten</button>}
        </>}
        <EntryAttachments row={row} scenarioId={scenarioId} canEdit={canEdit} busy={busy} onUpload={onUpload}/>
        <RevisionHistory row={row}/>
      </td>
    </tr>}
  </>;
}
const empty=()=>({direction:"intern",address:"",information:"",notes:"",gz:"",eventTime:null,correctionOf:""});
const requestId=()=>crypto.randomUUID?.() || "10000000-1000-4000-8000-100000000000".replace(/[018]/g,c=>(Number(c)^crypto.getRandomValues(new Uint8Array(1))[0]&15>>Number(c)/4).toString(16));

const attachmentUrl=(entryId,scenarioId,attachmentId="")=>"/api/protokolle/etb/entries/"+encodeURIComponent(entryId)+"/attachments"+(attachmentId?"/"+encodeURIComponent(attachmentId):"")+"?scenarioId="+encodeURIComponent(scenarioId);
async function uploadAttachments({entryId,scenarioId,files,uploadId,scope}){
  const form=new FormData();
  files.forEach(file=>form.append("files",file));
  const r=await fetch(attachmentUrl(entryId,scenarioId)+"&uploadId="+encodeURIComponent(uploadId),{method:"POST",credentials:"include",headers:scopeHeaders(scope),body:form});
  const j=await r.json().catch(()=>({}));
  if(!r.ok)throw new Error(j.error||"Anhänge konnten nicht hochgeladen werden");
  return j.files;
}
function AttachmentPicker({files,onChange,disabled=false}){
  const inputId=useId();
  const [error,setError]=useState("");
  const select=e=>{
    const selected=Array.from(e.target.files||[]),next=[...files,...selected];
    e.target.value="";
    if(next.length>20||next.reduce((sum,file)=>sum+file.size,0)>200*1024*1024){setError("Maximal 20 Dateien und insgesamt 200 MB pro Upload.");return;}
    setError("");onChange(next);
  };
  return <div className="flex flex-wrap items-center gap-1 text-xs">
    <label htmlFor={inputId} className={compactButton+" cursor-pointer bg-white border-slate-300 "+(disabled?"opacity-40":"")}>Anhänge auswählen</label>
    <input id={inputId} type="file" multiple disabled={disabled} className="sr-only" onChange={select}/>
    {files.map((file,i)=><span key={i} className="inline-flex max-w-full items-center gap-1 rounded border border-slate-200 bg-white px-1.5 py-0.5">
      <span className="truncate">{file.name}</span>
      <button type="button" disabled={disabled} aria-label={"Auswahl entfernen: "+file.name} onClick={()=>onChange(files.filter((_,n)=>n!==i))}>×</button>
    </span>)}
    {error&&<span role="alert" className="text-red-700">{error}</span>}
  </div>;
}
function EntryAttachments({row,scenarioId,canEdit,busy,onUpload}){
  const [attachments,setAttachments]=useState([]),[files,setFiles]=useState([]),[error,setError]=useState("");
  const [uploadId,setUploadId]=useState(requestId);
  const [loading,setLoading]=useState(true);
  const load=async()=>{
    const r=await fetch(attachmentUrl(row.id,scenarioId),{credentials:"include",cache:"no-store"});
    const j=await r.json();if(!r.ok)throw new Error(j.error||"Anhänge konnten nicht geladen werden");return j.files;
  };
  useEffect(()=>{let active=true;setLoading(true);
    load().then(value=>{if(active){setAttachments(value);setError("");}}).catch(e=>{if(active)setError(e.message);}).finally(()=>{if(active)setLoading(false);});
    return()=>{active=false;};
  },[row.id,scenarioId]);
  const upload=async()=>{
    setError("");
    const result=await onUpload({entryId:row.id,scenarioId,files,uploadId});
    if(result){setFiles([]);setUploadId(requestId());try{setAttachments(await load());}catch(e){setError(e.message);}}
  };
  return <div className="mt-2 border-t border-slate-200 pt-2 text-xs space-y-1">
    <div className="font-semibold">Anhänge · Dateiablage S3 / ETB</div>
    {loading?<span>Anhänge werden geladen …</span>:attachments.length?<ul className="flex flex-wrap gap-x-3 gap-y-1">
      {attachments.map(file=><li key={file.id}><a className="text-blue-700 underline break-all" href={attachmentUrl(row.id,scenarioId,file.id)}>{file.name}</a></li>)}
    </ul>:<span className="text-slate-500">Keine Anhänge</span>}
    {error&&<p role="alert" className="text-red-700">{error}</p>}
    {canEdit&&<div className="flex flex-wrap items-center gap-2">
      <AttachmentPicker files={files} disabled={busy} onChange={next=>{setFiles(next);setUploadId(requestId());}}/>
      <button type="button" disabled={busy||!files.length} className={compactButton+" border-blue-700 bg-blue-700 text-white"} onClick={upload}>Anhänge hinzufügen</button>
    </div>}
  </div>;
}

export default function EinsatztagebuchPanel({onSaved,onClose,initialReference=null,embedded=false,onOpen,refreshRevision=0}){
  const {state:demoState}=useDemoMode();
  const dialogRef=useRef(null);
  useEffect(()=>{
    const dialog=dialogRef.current;
    if(!dialog)return;
    if(!dialog.open) dialog.showModal();
    return ()=>{if(dialog.open)dialog.close();};
  },[]);
  const [data,setData]=useState(null),[error,setError]=useState(""),[busy,setBusy]=useState(false);
  // Vorbelegung aus der Meldung bzw. Einsatzstelle („Ins ETB übernehmen“) – vor dem Speichern änderbar
  const prefill=initialReference?.prefill||{};
  // withPrefill=false nach dem Speichern: Verweis bleibt, Inhalt nicht (sonst doppelter Eintrag)
  const createForm=(withPrefill=true)=>{
    const p=withPrefill?prefill:{};
    return {...empty(),gz:initialReference?.gz?String(initialReference.gz):"",
      direction:p.direction||initialReference?.direction||"intern",address:p.address||initialReference?.address||"",
      information:p.information||"",notes:p.notes||"",eventTime:p.eventTime instanceof Date?p.eventTime:null};
  };
  const [proposals,setProposals]=useState([]),[proposalError,setProposalError]=useState(""),[automationStatus,setAutomationStatus]=useState(null);
  const [selection,setSelection]=useState({scope:"",keys:[]});
  const selectionScope=JSON.stringify([data?.context?.scenarioId,data?.scope??null]);
  const selected=new Set(selection.scope===selectionScope?selection.keys:[]);
  const selectedKeys=proposals.filter(candidate=>selected.has(candidate.source_key)).map(candidate=>candidate.source_key);
  function selectProposal(key,checked){
    setSelection({scope:selectionScope,keys:checked?[...new Set([...selectedKeys,key])]:selectedKeys.filter(value=>value!==key)});
  }
  const [regional,setRegional]=useState(null),[regionalKey,setRegionalKey]=useState(""),[regionalNotes,setRegionalNotes]=useState("");
  const regionalRequest=useRef(null);
  const [form,setForm]=useState(()=>createForm()),[id,setId]=useState(requestId);
  const [newFiles,setNewFiles]=useState([]),[pendingUpload,setPendingUpload]=useState(null);
  const [proposalsOpen,setProposalsOpen]=useState(embedded),[entriesOpen,setEntriesOpen]=useState(false);
  const proposalsTitleId=useId(),proposalsContentId=useId();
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
    const same=list&&list.scenarioId===j.context.scenarioId&&(!list.scope||!j.scope||(list.scope.id===j.scope.id&&list.scope.generation===j.scope.generation));
    const scope=JSON.stringify([j.context.scenarioId,j.scope??null]);
    const available=new Set(same&&j.canEdit?list.proposals.map(candidate=>candidate.source_key):[]);
    setSelection(previous=>({scope,keys:previous.scope===scope?previous.keys.filter(key=>available.has(key)):[]}));
    setProposals(same?list.proposals:[]);
    setAutomationStatus(same?list.automationStatus:null);
    if(list&&!same)setProposalError("Einsatz wurde gewechselt. Bitte aktualisieren.");
  };
  useEffect(()=>{refresh().catch(e=>setError(e.message));},[demoState?.demoMode,refreshRevision]);
  async function loadRegional(){
    setBusy(true);setError("");setRegionalKey("");regionalRequest.current=null;
    try{
      const response=await fetch("/api/protokolle/etb/regional",{credentials:"include",cache:"no-store",headers:scopeHeaders(data.scope)});
      const value=await response.json();
      if(!response.ok)throw Error(value.error||"Wetter- und Pegeldaten nicht verfügbar.");
      setRegional(value.items);
    }catch(e){setError(e.message);}finally{setBusy(false);}
  }
  async function saveRegional(){
    setBusy(true);setError("");
    try{
      const signature=JSON.stringify([data.scope,regionalKey,regionalNotes]);
      if(regionalRequest.current?.signature!==signature)regionalRequest.current={signature,id:requestId()};
      const response=await fetch("/api/protokolle/etb/regional",{method:"POST",credentials:"include",
        headers:{"Content-Type":"application/json",...scopeHeaders(data.scope)},
        body:JSON.stringify({selection:regionalKey,notes:regionalNotes,requestId:regionalRequest.current.id})});
      const value=await response.json();
      if(!response.ok)throw Error(value.error||"Übernahme fehlgeschlagen.");
      setRegional(null);setRegionalKey("");setRegionalNotes("");regionalRequest.current=null;
      await refresh();onSaved?.();
    }catch(e){setError(e.message);}finally{setBusy(false);}
  }
  async function decide(candidate,decision,information,notes){
    setBusy(true);setError("");
    try{
      const r=await fetch("/api/protokolle/etb/proposals/decision",{method:"POST",credentials:"include",headers:{"Content-Type":"application/json",...scopeHeaders(data.scope)},body:JSON.stringify({scenarioId:data.context.scenarioId,sourceKey:candidate.source_key,decision,information,notes})});
      const j=await r.json();if(!r.ok)throw new Error(j.error||"Entscheidung fehlgeschlagen");
      await refresh();onSaved?.();
    }catch(e){setError(e.message);}finally{setBusy(false);}
  }
  async function decideSelected(){
    if(!data.canEdit||!selectedKeys.length||busy)return;
    if(!window.confirm(selectedKeys.length+" ausgewählte Vorschläge wirklich verwerfen?"))return;
    setBusy(true);setError("");
    try{
      const r=await fetch("/api/protokolle/etb/proposals/batch-decision",{method:"POST",credentials:"include",headers:{"Content-Type":"application/json",...scopeHeaders(data.scope)},body:JSON.stringify({scenarioId:data.context.scenarioId,sourceKeys:selectedKeys,decision:"reject",notes:"Nicht relevant"})});
      const j=await r.json();if(!r.ok)throw new Error(j.error||"Sammelentscheidung fehlgeschlagen");
      setSelection({scope:selectionScope,keys:[]});
      await refresh();onSaved?.();
    }catch(e){setError(e.message);try{await refresh();}catch{}}
    finally{setBusy(false);}
  }
  async function editEntry(row,patch){
    setBusy(true);setError("");
    try{
      const r=await fetch("/api/protokolle/etb/entries/"+encodeURIComponent(row.id),{method:"PUT",credentials:"include",
        headers:{"Content-Type":"application/json",...scopeHeaders(data.scope)},body:JSON.stringify({...patch,scenarioId:data.context.scenarioId})});
      const j=await r.json();if(!r.ok)throw new Error(j.error||"Bearbeitung fehlgeschlagen");
      setData(prev=>({...prev,entries:prev.entries.map(entry=>entry.id===row.id?j.entry:entry)}));
      onSaved?.();return true;
    }catch(e){setError(e.message);return false;}finally{setBusy(false);}
  }
  async function uploadExisting(batch){
    setBusy(true);setError("");
    try{await uploadAttachments({...batch,scope:data.scope});onSaved?.();return true;}
    catch(e){setError(e.message);return false;}finally{setBusy(false);}
  }
  async function retryUpload(){
    if(!pendingUpload)return;
    setBusy(true);setError("");
    try{await uploadAttachments({...pendingUpload,scope:data.scope});setPendingUpload(null);await refresh();onSaved?.();}
    catch(e){setError("ETB-Eintrag gespeichert. "+e.message+" – Upload erneut versuchen.");}
    finally{setBusy(false);}
  }
  const set=(k,v)=>setForm(prev=>({...prev,[k]:v}));
  const submit=async e=>{
    e.preventDefault();setError("");
    if(busy||pendingUpload)return;
    const enteredTime=e.currentTarget.querySelector("#etb-event-time")?.value.trim()||"";
    if(enteredTime&&(!form.eventTime||format(form.eventTime,"dd.MM.yyyy HH:mm",{locale:deAT})!==enteredTime)){
      setError("Ereigniszeit bitte im Format TT.MM.JJJJ HH:MM eingeben.");return;
    }
    setBusy(true);
    try{
      const payload={...form,scenarioId:data.context.scenarioId,gzId:initialReference?.gzId||null,incidentId:initialReference?.incidentId||null,requestId:id,eventTime:enteredTime?form.eventTime.toISOString():null};
      const r=await fetch("/api/protokolle/etb/entries",{method:"POST",credentials:"include",headers:{"Content-Type":"application/json",...scopeHeaders(data.scope)},body:JSON.stringify(payload)});
      const j=await r.json();
      if(!r.ok)throw new Error(j.error||"Speichern fehlgeschlagen.");
      const batch=newFiles.length?{entryId:j.entry.id,scenarioId:data.context.scenarioId,files:newFiles,uploadId:requestId()}:null;
      setForm(createForm(false));setId(requestId());setNewFiles([]);
      if(batch){
        setPendingUpload(batch);
        try{await uploadAttachments({...batch,scope:data.scope});setPendingUpload(null);}
        catch(e){setError("ETB-Eintrag gespeichert. "+e.message+" – Upload erneut versuchen.");}
      }
      await refresh();onSaved?.();
    }catch(e){setError(e.message);}finally{setBusy(false);}
  };
  const close=()=>{if(!busy){dialogRef.current?.close();onClose?.();}};
  // The workplace and the full ETB dialog deliberately use the same
  // proposal table, edit details, permissions and decision handlers.
  const proposalSection=data?.context?.scenarioId?(
    <section aria-labelledby={proposalsTitleId} className={"rounded-md border border-amber-200 bg-amber-50 "+(proposalsOpen&&proposals.length?"flex shrink-0 flex-col min-h-0":"shrink-0")}>
        <div className="flex shrink-0 flex-wrap gap-2 items-center justify-between rounded-t-md bg-amber-100 px-2 py-1.5">
          <h3 id={proposalsTitleId} className="flex-1 font-semibold text-amber-950"><button type="button" aria-expanded={proposalsOpen} aria-controls={proposalsContentId} onClick={()=>setProposalsOpen(value=>!value)} className="w-full text-left"><span aria-hidden="true" className="mr-1">{proposalsOpen?"▾":"▸"}</span>Offene Übernahmevorschläge ({proposals.length})</button></h3>
          <button type="button" disabled={busy} className={compactButton+" border-amber-300 bg-white"} onClick={()=>refresh().catch(e=>setError(e.message))}>Aktualisieren</button>
        </div>
        {proposalError&&<p role="alert" className="px-2 py-1 text-red-700">{proposalError}</p>}
        {automationStatus==="start-pending"&&<p role="status" className="px-2 py-1 text-xs text-amber-800">Stabsstart noch nicht abgeschlossen. Bitte Stab hochfahren fortsetzen.</p>}
        {automationStatus==="inactive"&&<p role="status" className="px-2 py-1 text-xs text-amber-800">Stab ist nicht hochgefahren: Einsatztagebuch und Vorschläge sind schreibgeschützt.</p>}
        {automationStatus==="ended"&&<p role="status" className="px-2 py-1 text-xs text-slate-600">Einsatz beendet: Es werden keine neuen Vorschläge erzeugt.</p>}
        <div id={proposalsContentId} hidden={!proposalsOpen} className={proposalsOpen&&proposals.length?"flex min-h-0 flex-1 flex-col":""}>
        {!proposals.length&&!proposalError&&<p className="px-2 py-1.5 text-xs text-slate-600">Keine offenen Vorschläge.</p>}
        {data.canEdit&&proposals.length>0&&<div className="flex flex-wrap items-center gap-2 px-2 py-1 border-b border-amber-200">
          <span aria-live="polite">{selectedKeys.length} von {proposals.length} ausgewählt</span>
          <button type="button" className={compactButton+" border-red-300 bg-white text-red-800"} disabled={busy||!selectedKeys.length} onClick={decideSelected}>Ausgewählte verwerfen</button>
        </div>}
        {proposals.length>0&&<div className="min-h-0 max-h-[52dvh] overflow-auto rounded-b-md">
          <table className="w-full table-fixed border-collapse text-xs" style={{minWidth:data.canEdit?760:480}} aria-labelledby={proposalsTitleId}>
            <thead className="sticky top-0 z-10 bg-amber-50 text-xs text-amber-950"><tr>
              {data.canEdit&&<th scope="col" className="w-9 text-center"><input type="checkbox" aria-label="Alle Vorschläge auswählen" title="Alle Vorschläge auswählen" checked={selectedKeys.length===proposals.length} ref={element=>{if(element)element.indeterminate=selectedKeys.length>0&&selectedKeys.length<proposals.length;}} disabled={busy} onChange={e=>setSelection({scope:selectionScope,keys:e.target.checked?proposals.map(candidate=>candidate.source_key):[]})}/></th>}
              <th scope="col" className="w-[155px] px-2 py-1 text-left">Datum/Uhrzeit</th>
              <th scope="col" className="w-[20%] px-2 py-1 text-left">Absender/Empfänger</th>
              <th scope="col" className="px-2 py-1 text-left">Information</th>
              {data.canEdit&&<th scope="col" className="w-[215px] px-2 py-1 text-left">Aktion</th>}
            </tr></thead>
            <tbody>{proposals.map(candidate=><Proposal key={JSON.stringify([selectionScope,candidate.source_key])} candidate={candidate} rejectLabel={embedded?"Verwerfen":"Nicht relevant"} canEdit={data.canEdit} busy={busy} onDecision={decide} selected={selected.has(candidate.source_key)} onSelect={selectProposal}/>)}</tbody>
          </table>
        </div>}
        </div>
      </section>
  ):null;
  if(embedded)return <div className="p-2 space-y-2 text-sm">
    <div className="flex flex-wrap gap-2">
      <button type="button" className="header-btn" onClick={onOpen}>ETB öffnen</button>
      {data?.canEdit&&<button type="button" className="header-btn" onClick={onOpen}>Eintrag anlegen</button>}
    </div>
    {error&&<p role="alert" className="text-red-700">{error}</p>}
    {!data&&!error&&<p role="status">Einsatztagebuch wird geladen …</p>}
    {data&&!data.context.scenarioId&&<p>Zum Erfassen zuerst einen Einsatz eröffnen.</p>}
    {proposalSection}
  </div>;
  return <dialog ref={dialogRef} aria-labelledby="etb-dialog-title" aria-modal="true" onCancel={e=>{e.preventDefault();close();}}
    className="fixed inset-0 m-auto w-[98vw] h-[96dvh] max-w-none max-h-none open:flex flex-col overflow-y-auto rounded-xl bg-white text-gray-900 p-2 sm:p-3 shadow-2xl backdrop:bg-black/40 space-y-2 text-sm">
    <div className="flex shrink-0 items-center justify-between gap-2 pb-1">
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
      {proposalSection}
      {data.canEdit&&<section aria-label="Wetter- und Pegellage übernehmen" className="shrink-0 rounded border p-2 space-y-2">
        <button type="button" className={compactButton+" border-slate-400"} disabled={busy} onClick={loadRegional}>Aktuelle Wetter- und Pegeldaten laden</button>
        {regional?.length===0&&<p>Keine aktuellen Wetter- oder Pegeldaten verfügbar.</p>}
        {regional?.length>0&&<>
          <label className="block">Lageinformation
            <select className={fieldClass} value={regionalKey} disabled={busy} onChange={event=>setRegionalKey(event.target.value)}>
              <option value="">Auswählen</option>
              {regional.map(item=><option key={item.key} value={item.key}>{item.label.split("\n")[0]} · {item.label.split("\n")[2]}</option>)}
            </select>
          </label>
          {regionalKey&&<p className="whitespace-pre-wrap">{regional.find(item=>item.key===regionalKey)?.label}</p>}
          <label className="block">Beurteilung, Entscheidungen und Maßnahmen
            <textarea className={fieldClass} value={regionalNotes} maxLength={9000} disabled={busy} onChange={event=>setRegionalNotes(event.target.value)}/>
          </label>
          <button type="button" className={compactButton+" bg-blue-700 text-white"} disabled={busy||!regionalKey} onClick={saveRegional}>Wetter- oder Pegellage ins ETB übernehmen</button>
        </>}
      </section>}
      <section aria-labelledby="etb-list-title" className={"rounded-md border border-slate-300 bg-white "+(entriesOpen&&data.entries.length?"flex shrink-0 flex-col min-h-0":"shrink-0")}>
        <div className="flex shrink-0 items-center justify-between gap-2 rounded-t-md bg-slate-100 px-2 py-1.5">
          <h3 id="etb-list-title" className="flex-1 font-semibold text-slate-900"><button type="button" aria-expanded={entriesOpen} aria-controls="etb-entries-content" onClick={()=>setEntriesOpen(value=>!value)} className="w-full text-left"><span aria-hidden="true" className="mr-1">{entriesOpen?"▾":"▸"}</span>Vorhandene Einträge ({data.entries.length})</button></h3>
        </div>
        <div id="etb-entries-content" hidden={!entriesOpen} className={entriesOpen&&data.entries.length?"flex min-h-0 flex-1 flex-col":""}>
        {data.entries.length>0?<div className="min-h-0 max-h-[52dvh] overflow-auto rounded-b-md">
          <table className="w-full min-w-[730px] table-fixed border-collapse text-xs" aria-labelledby="etb-list-title">
            <thead className="sticky top-0 z-10 bg-slate-50"><tr>
              <th scope="col" className="w-[64px] px-2 py-1 text-left">Lfd. Nr.</th>
              <th scope="col" className="w-[145px] px-2 py-1 text-left">Datum/Uhrzeit</th>
              <th scope="col" className="w-[65px] px-2 py-1 text-left">Richtung</th>
              <th scope="col" className="w-[20%] px-2 py-1 text-left">Absender/Empfänger</th>
              <th scope="col" className="px-2 py-1 text-left">Information</th>
              <th scope="col" className="w-[23%] px-2 py-1 text-left">Anmerkungen</th>
            </tr></thead>
            <tbody>{data.entries.map(row=><ExistingEntry key={row.id} row={row} scenarioId={data.context.scenarioId} canEdit={data.canEdit} busy={busy} onEdit={editEntry} onUpload={uploadExisting}/>)}</tbody>
          </table>
        </div>:<p className="px-2 py-1.5 text-xs text-slate-600">Keine ETB-Einträge vorhanden.</p>}
        </div>
      </section>
      {data.canEdit&&<form aria-labelledby="etb-entry-title" onSubmit={submit} className="shrink-0 rounded-md border border-blue-200 bg-blue-50">
        <h3 id="etb-entry-title" className="rounded-t-md bg-blue-100 px-2 py-1.5 font-semibold text-blue-950">Neuer ETB-Eintrag</h3>
        <div className="grid gap-2 p-2">
          {initialReference&&<p className="text-xs text-blue-900 break-words">Bezug: {initialReference.label}.{initialReference.prefill?" Angaben übernommen – bitte prüfen und bei Bedarf anpassen.":" Information und Grund eigenständig erfassen."}</p>}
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
            <div className="min-w-0"><label htmlFor="etb-new-information" className="block h-7 text-xs font-medium">Information</label>
              <ThesaurusTextarea id="etb-new-information" speech suggestionsInFlow className={fieldClass+" resize-y"} rows={3} required value={form.information} onChange={e=>set("information",e.target.value)} placeholder="Einsatzrelevantes Ereignis, Entscheidung oder Maßnahme"/>
            </div>
            <label className="min-w-0 text-xs font-medium">Anmerkungen / Gründe
              <textarea className={fieldClass+" resize-y"} rows={3} value={form.notes} onChange={e=>set("notes",e.target.value)}/>
            </label>
          </div>
          {pendingUpload?<div className="flex flex-wrap items-center gap-2 rounded border border-amber-300 bg-amber-50 p-1 text-xs">
            <span>ETB-Eintrag gespeichert; ausstehende Anhänge: {pendingUpload.files.map(file=>file.name).join(", ")}</span>
            <button type="button" disabled={busy} className={compactButton+" bg-white"} onClick={retryUpload}>Upload erneut versuchen</button>
            <button type="button" disabled={busy} className={compactButton+" bg-white"} onClick={()=>setPendingUpload(null)}>Auswahl verwerfen</button>
          </div>:<AttachmentPicker files={newFiles} disabled={busy} onChange={setNewFiles}/>}
          <div className="flex flex-wrap items-end gap-2">
            <label className="w-36 text-xs font-medium">GZ (optional)
              <input type="number" min="1" step="1" title="Verweis auf bestehende Meldung" className={fieldClass} value={form.gz} readOnly={Boolean(initialReference?.gz)} onChange={e=>set("gz",e.target.value)}/>
            </label>
            <label className="w-40 text-xs font-medium">Korrektur zu ETB-Nr. (optional)
              <input type="number" min="1" step="1" className={fieldClass} value={form.correctionOf} onChange={e=>set("correctionOf",e.target.value)}/>
            </label>
            <button disabled={busy||Boolean(pendingUpload)} className="ml-auto rounded border border-blue-700 bg-blue-700 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-40">{busy?"Speichern …":"ETB-Eintrag speichern"}</button>
          </div>
        </div>
      </form>}
    </>}
  </dialog>;
}
