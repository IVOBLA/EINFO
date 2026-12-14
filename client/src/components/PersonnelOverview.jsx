import React,{useMemo,useState,useEffect,useContext,useRef} from "react";
import {useDroppable} from "@dnd-kit/core";
import {DraggableVehicle} from "./DraggableVehicle.jsx";
import AssignedVehicleChip from "./AssignedVehicleChip.jsx";
import {VisibleWorkplacePanels} from "./WorkplaceLayout.jsx";
import {personnelArea,personnelAssignmentTarget} from "../../../server/utils/personnelAreas.mjs";
import {PERSONNEL_LABELS,longestDeployment,formatDeployment,comparePersonnelValues,personnelSortValue,personnelGroupSortValue,durationTone} from "../utils/personnelOverview.js";

function AreaTarget({card,totals,disabled,onShowInfo}){
  const {setNodeRef,isOver}=useDroppable({id:"personnel-target:"+card.id,disabled,data:{type:"card",cardId:card.id}});
  const color=typeof card.areaColor==="string"&&card.areaColor?card.areaColor:undefined;
  return <div ref={setNodeRef} className={"rounded border p-2 "+(isOver?"ring-2 ring-blue-500 bg-blue-50":"bg-slate-50")} style={color?{borderColor:color,borderWidth:"2px"}:undefined}>
    <button className="font-semibold underline" type="button" onClick={()=>onShowInfo(card)}>{card.content}</button>
    <p className="text-xs tabular-nums">{totals.vehicles} Fzg. · Mannschaft: {totals.persons}</p>
    {!disabled&&<p className="text-xs">Freie Kräfte hier ablegen</p>}
  </div>;
}
const formatAvailability=value=>new Date(value).toLocaleString("de-AT",{timeZone:"Europe/Vienna",day:"2-digit",month:"2-digit",year:"numeric",hour:"2-digit",minute:"2-digit"});
const STATUS_TONE={free:"bg-emerald-100 text-emerald-900",deployed:"bg-orange-100 text-orange-900",unavailable:"bg-red-100 text-red-900",reserve:"bg-violet-100 text-violet-900",staging:"bg-violet-100 text-violet-900",otherArea:"bg-blue-100 text-blue-900"};
function StatusTag({state,children}){return <span className={"inline-block rounded px-1.5 py-0.5 leading-tight "+(STATUS_TONE[state]??"bg-slate-100 text-slate-800")}>{children}</span>;}
const DURATION_TONE={normal:"bg-emerald-100 text-emerald-900",warning:"bg-amber-100 text-amber-950",critical:"bg-red-100 text-red-900",none:""};
function DeploymentCell({since,now,thresholds,truncated=false}){
  const tone=durationTone(since,now,thresholds);
  if(tone==="none")return "–";
  return <div className={"rounded px-1 py-0.5 "+DURATION_TONE[tone]} title={tone==="critical"?"Roter Einsatzzeit-Grenzwert erreicht":tone==="warning"?"Gelber Einsatzzeit-Grenzwert erreicht":"Unter dem gelben Grenzwert"}><div>{formatAvailability(since)}</div><div className="font-bold tabular-nums">{formatDeployment(since,now)}{truncated?" (mind.)":""}</div></div>;
}
const COLUMNS=[["brigade","Feuerwehr"],["crew","Mannschaft"],["assignment","Zuordnung"],["status","Status"],["available","Verfügbar ab"],["duration","Im Einsatz seit"],["units","Einheiten (Fzg.)"]];
const format=(n)=>Number.isFinite(n)?String(n):"–";
// Used by the deployment overview as well: no independent aggregation.
export function PersonnelSummary({overview}){
  const {rows,cards,sums}=overview;
  const hasStagingArea=cards.some(({card})=>personnelArea(card)==="staging");
  const participatingStates=["deployed","staging","reserve","otherArea"];
  const displayedStates=[...participatingStates,"unavailable"].filter(key=>key!=="staging"||hasStagingArea);
  const participatingUnits=participatingStates.reduce((n,key)=>n+sums[key].units,0);
  const renderStatus=key=>{const v=sums[key];return <div key={key} className={"rounded border p-2 "+(STATUS_TONE[key]??"bg-white")}>
    <strong>{PERSONNEL_LABELS[key]}</strong><div className="text-xl">{v.persons}</div><span>{v.units} Einheiten (Fzg.){v.unitPersons!==v.persons?" · Einheitenstärke "+v.unitPersons:""}{v.missing>0?" · "+v.missing+" Stärke fehlt":""}</span>
    {(key==="reserve"||key==="staging")&&v.availableUnits!==v.units&&<div>Davon verfügbar: {v.availableUnits} Einheiten (Fzg.) · {v.availablePersons} bekannte Kräfte</div>}
  </div>;};
  return <section aria-label="Kräfteübersicht" className="rounded-lg border border-sky-300 bg-sky-50 p-2 shrink-0 space-y-2">
    <div className="grid gap-1 [grid-template-columns:repeat(auto-fit,minmax(110px,1fr))] text-xs">
      <div className="rounded border border-sky-300 bg-white p-2"><strong>Erfasste Mannschaft</strong><div className="text-xl">{overview.recorded}</div><span>Board + freie Kräfte</span></div>
      <div className="rounded border border-sky-300 bg-white p-2"><strong>Erfasste Fzg.</strong><div className="text-xl">{rows.length}</div><span>{overview.missing} ohne Stärke</span></div>
      {renderStatus("free")}
      <div className="rounded border border-sky-300 bg-sky-100 p-2"><strong>Aktuell Beteiligt</strong><div className="text-xl">{overview.boardPersons}</div><span>{participatingUnits} Einheiten (Fzg.)</span></div>
      {displayedStates.map(renderStatus)}
    </div>
    <p className="text-xs text-slate-600">Derzeit zugeordnet: {overview.boardPersons} Personen. Wurde die Mannschaftsstärke in einer Kachel manuell eingetragen, zählt dieser Wert. Die Mannschaftsstärke der zugeordneten Fahrzeuge wird bei Abweichungen zusätzlich angezeigt. Fehlende Angaben bedeuten: Mannschaftsstärke unbekannt.</p>
  </section>;
}
function BrigadeCrewInput({name,total,disabled,onChange,onRefresh}){
  const [value,setValue]=useState(String(total)),[busy,setBusy]=useState(false),[error,setError]=useState(""),[recovery,setRecovery]=useState(false),[confirmed,setConfirmed]=useState(null);
  const inputRef=useRef(null),editing=useRef(false),saving=useRef(false),base=useRef(total),dirty=useRef(false);
  useEffect(()=>{
    if(!dirty.current&&!saving.current){setValue(String(total));base.current=total;}
  },[total,busy]);
  async function save(raw){
    if(saving.current||!dirty.current||recovery)return;
    const next=Number(raw);
    if(disabled){setError("Mannschaftsstärke derzeit nicht bearbeitbar");return;}
    if(raw.trim()===""||!Number.isSafeInteger(next)||next<0||next>2147483647){setError("Bitte eine gültige Mannschaftsstärke eingeben");return;}
    if(next===base.current){setConfirmed(null);dirty.current=false;setValue(String(total));base.current=total;setError("");return;}
    saving.current=true;setBusy(true);setError("");
    try{await onChange(name,next,base.current);dirty.current=false;base.current=next;setConfirmed(null);}
    catch(e){setRecovery(true);setError(e.message||"Mannschaftsstärke konnte nicht gespeichert werden");}
    finally{saving.current=false;setBusy(false);}
  }
  async function refreshBaseline(){
    if(saving.current||disabled)return;
    saving.current=true;setBusy(true);
    try{
      const latest=await onRefresh(name);
      base.current=latest;setRecovery(false);setError("");setConfirmed(latest);
    }catch(e){setError(e.message||"Aktuelle Mannschaftsstärke konnte nicht geladen werden");}
    finally{saving.current=false;setBusy(false);}
  }
  // Drag handles and the divider may prevent the native focus change. A click
  // outside the input must still commit exactly once, like Tab or Enter.
  useEffect(()=>{
    function outside(event){
      const input=inputRef.current;
      if(editing.current&&input&&!input.contains(event.target)){editing.current=false;void save(input.value);}
    }
    document.addEventListener("pointerdown",outside,true);
    return ()=>document.removeEventListener("pointerdown",outside,true);
  });
  return <><input ref={inputRef} type="number" min="0" max="2147483647" step="1" aria-label={"Mannschaft "+name}
    title={disabled?"Nur ohne Kachelzuordnung und mit vollständiger Mannschaftsstärke bearbeitbar":"Gesamtmannschaft eingeben und mit Enter oder Verlassen des Feldes speichern"}
    className="w-full min-w-0 border rounded px-1 py-1 bg-white disabled:bg-slate-100 disabled:text-slate-500"
    disabled={disabled||busy} value={value}
    onFocus={()=>{editing.current=true;if(!dirty.current)base.current=total;}}
    onChange={e=>{dirty.current=true;setValue(e.target.value);if(!recovery)setError("");}}
    onBlur={e=>{editing.current=false;void save(e.currentTarget.value);}}
    onKeyDown={e=>{if(e.key==="Enter"){e.preventDefault();void save(e.currentTarget.value);e.currentTarget.blur();}else if(e.key==="Escape"){e.preventDefault();dirty.current=false;base.current=total;setValue(String(total));setError("");setRecovery(false);setConfirmed(null);e.currentTarget.blur();}}}/>
    {busy&&<span role="status" className="text-slate-600">Speichern …</span>}
    {error&&<span role="alert" className="text-red-700 break-words">{error}</span>}
    {recovery&&<button type="button" className="header-btn whitespace-normal" disabled={busy||disabled} onClick={refreshBaseline}>Aktuelle Stärke laden</button>}
    {confirmed!==null&&!recovery&&<span className="text-slate-600">Aktuell: {confirmed}. Eingabe prüfen und erneut speichern.</span>}</>;
}
export default function PersonnelOverview({overview,durationThresholds,canManage,onCrewChange,onCrewRefresh,assignedBrigades,onAdd,onAvailability,onGroupAvailability,onUnassign,onShowInfo,BrigadeHandle,directTargets=false}){
  const [now,setNow]=useState(Date.now);
  useEffect(()=>{const timer=setInterval(()=>setNow(Date.now()),60000);return()=>clearInterval(timer);},[]);
  const [query,setQuery]=useState(""),[status,setStatus]=useState(""),[grouping,setGrouping]=useState("brigade"),[brigade,setBrigade]=useState("");
  const [opened,setOpened]=useState(new Set());
  const [sort,setSort]=useState({key:"brigade",direction:"asc"});
  const toggleSort=key=>setSort(old=>({key,direction:old.key===key&&old.direction==="asc"?"desc":"asc"}));
  const {rows,cards,sums}=overview;
  const visiblePanels=useContext(VisibleWorkplacePanels);
  const showDirectTargets=directTargets&&visiblePanels?.includes("sections");
  const areaTargets=cards.filter(({card})=>personnelAssignmentTarget(card));
  const hasStagingArea=areaTargets.some(({card})=>personnelArea(card)==="staging");
  const displayedStates=Object.keys(PERSONNEL_LABELS).filter(key=>key!=="staging"||hasStagingArea);
  const effectiveStatus=status==="staging"&&!hasStagingArea?"":status;
  const brigades=useMemo(()=>[...new Set(rows.map(r=>r.vehicle.ort))].filter(Boolean).sort(),[rows]);
  const groups=useMemo(()=>{
    const groups=new Map(),needle=query.trim().toLocaleLowerCase("de-AT");
    for(const row of rows){
      const {vehicle,card,section,state}=row;
      if(brigade&&vehicle.ort!==brigade||effectiveStatus&&state!==effectiveStatus)continue;
      if(needle&&![vehicle.label,vehicle.ort,card?.content,section?.content].some(value=>String(value??"").toLocaleLowerCase("de-AT").includes(needle)))continue;
      const key=grouping==="section"?(section?.content??"Ohne Abschnitt"):grouping==="area"?(card?.content??"Ohne Zuordnung"):(vehicle.ort??"Unbekannt");
      if(!groups.has(key))groups.set(key,[]);
      groups.get(key).push(row);
    }
    const counts=new Map();
    for(const row of rows)counts.set(row.vehicle.ort,(counts.get(row.vehicle.ort)??0)+1);
    const unitCount=(name,list)=>["brigade","duration"].includes(grouping)?counts.get(name)??list.length:list.length;
    return [...groups].map(([name,list])=>[name,[...list].sort((a,b)=>comparePersonnelValues(personnelSortValue(a,sort.key),personnelSortValue(b,sort.key),sort.direction))])
      .sort(([a,ar],[b,br])=>comparePersonnelValues(personnelGroupSortValue(a,ar,sort.key,unitCount(a,ar)),personnelGroupSortValue(b,br,sort.key,unitCount(b,br)),sort.direction)||a.localeCompare(b,"de-AT"));
  },[rows,query,effectiveStatus,grouping,brigade,sort]);
  const allBrigadeRows=useMemo(()=>{
    const map=new Map();
    for(const row of rows){const key=row.vehicle.ort;if(!map.has(key))map.set(key,[]);map.get(key).push(row);}
    return map;
  },[rows]);
  return <div className="flex flex-col gap-2 min-h-0 flex-1 p-2">
    <PersonnelSummary overview={overview}/>
    <div className="flex flex-wrap gap-2 items-start text-sm">
      {areaTargets.length?showDirectTargets?null:areaTargets.map(({card})=><AreaTarget key={card.id} card={card} totals={overview.areaTotals.get(String(card.id))} disabled={!canManage} onShowInfo={onShowInfo}/>):
        <span className="text-xs text-gray-500">Im Einsatzboard wurde noch kein Abschnitt oder freier Bereich angelegt.</span>}
    </div>
    <div className="flex flex-wrap gap-2 text-xs"><span>Einsatzdauer:</span><span className="rounded px-1 bg-emerald-100 text-emerald-900">Unter {durationThresholds?.warningMinutes??240} min</span><span className="rounded px-1 bg-amber-100 text-amber-950">Ab {durationThresholds?.warningMinutes??240} min</span><span className="rounded px-1 bg-red-100 text-red-900">Ab {durationThresholds?.criticalMinutes??480} min</span></div>
    <div className="flex flex-wrap gap-2 items-center">
      <input type="search" value={query} onChange={e=>setQuery(e.target.value)} aria-label="Kräfte suchen" placeholder="Suche Einheit / Feuerwehr / Zuordnung" className="border rounded px-2 py-1 min-w-48"/>
      <select aria-label="Feuerwehr filtern" value={brigade} onChange={e=>setBrigade(e.target.value)} className="border rounded px-2 py-1"><option value="">Alle Feuerwehren</option>{brigades.map(b=><option key={b}>{b}</option>)}</select>
      <select aria-label="Verfügbarkeit filtern" value={effectiveStatus} onChange={e=>setStatus(e.target.value)} className="border rounded px-2 py-1"><option value="">Alle Zuordnungen</option>{displayedStates.map(id=><option key={id} value={id}>{PERSONNEL_LABELS[id]}</option>)}</select>
      <select aria-label="Kräfte gruppieren" value={grouping} onChange={e=>{setGrouping(e.target.value);setSort(e.target.value==="duration"?{key:"duration",direction:"desc"}:e.target.value==="area"?{key:"assignment",direction:"asc"}:{key:"brigade",direction:"asc"});setOpened(new Set());}} className="border rounded px-2 py-1">
        <option value="brigade">Nach Feuerwehr</option><option value="duration">Nach Einsatzdauer</option><option value="section">Nach Einsatzabschnitt</option><option value="area">Nach Einsatzstelle / freiem Bereich</option>
      </select>
      {canManage&&<button type="button" className="btn-primary" onClick={onAdd}>+ Einheit</button>}
    </div>
    <div className="flex-1 overflow-auto min-h-0">
      <table className="w-full table-fixed text-xs text-left">
        <colgroup>{[19,10,19,17,11,10,14].map((width,i)=><col key={i} style={{width:width+"%"}}/>)}</colgroup>
        <thead className="sticky top-0 bg-slate-700 text-white z-10"><tr>{COLUMNS.map(([key,label])=><th key={key} scope="col" aria-sort={sort.key===key?(sort.direction==="asc"?"ascending":"descending"):"none"} className="px-1 py-1 align-middle break-words"><button type="button" className="w-full text-left flex items-center justify-between gap-1 hover:bg-slate-600 rounded p-1" onClick={()=>toggleSort(key)}><span>{label}</span><span aria-hidden="true">{sort.key===key?(sort.direction==="asc"?"▲":"▼"):"↕"}</span></button></th>)}</tr></thead>
        <tbody>
          {groups.map(([name,list],groupIndex)=>{
            const isBrigade=["brigade","duration"].includes(grouping);
            const whole=allBrigadeRows.get(name)??[];
            const assignments=[...new Set(list.map(r=>r.card?.content??"–"))];
            const stateCounts=Object.entries(list.reduce((acc,r)=>({...acc,[r.state]:(acc[r.state]??0)+1}),{}));
            const unavailableTimes=[...new Set(list.filter(r=>!r.available).map(r=>r.vehicle.unavailableUntil??null))];
            const reasons=[...new Set(list.filter(r=>!r.available).map(r=>r.vehicle.unavailableReason).filter(Boolean))];
            const longest=longestDeployment(list);
            const missing=list.some(r=>!Number.isFinite(r.vehicle.mannschaft));
            return <React.Fragment key={name}>
            <tr className={`border-b border-slate-300 font-semibold align-middle ${groupIndex%2?"bg-slate-100":"bg-blue-50/60"} hover:bg-blue-100/70`}>
              <th scope="row" className="px-2 py-2 text-left break-words text-slate-900">
                <button type="button" className="text-left break-words" aria-expanded={(opened.has(name)||!!query)} onClick={()=>setOpened(old=>{const next=new Set(old);next.has(name)?next.delete(name):next.add(name);return next;})}>{(opened.has(name)||!!query)?"▾":"▸"} {name}</button>
              </th>
              <td className="px-2 py-1 tabular-nums" title={missing?"Mannschaftsstärke unvollständig (nur bekannte Werte addiert)":undefined}>{onCrewChange&&isBrigade&&whole.length===list.length?<BrigadeCrewInput key={JSON.stringify(whole[0]?.vehicle?.operationalScope??null)} name={name} total={whole.reduce((n,r)=>n+(Number.isFinite(r.vehicle.mannschaft)?r.vehicle.mannschaft:0),0)} disabled={missing||whole.some(r=>r.card)||assignedBrigades?.has(name)} onChange={onCrewChange} onRefresh={onCrewRefresh}/>:<>{list.reduce((n,r)=>n+(Number.isFinite(r.vehicle.mannschaft)?r.vehicle.mannschaft:0),0)}{missing?"*":""}</>}</td>
              <td className="px-2 py-1 break-words">{assignments.join(" · ")}</td>
              <td className="px-2 py-1 break-words">{stateCounts.map(([key,count])=><div key={key} className="mb-0.5"><StatusTag state={key}>{count} {PERSONNEL_LABELS[key]}</StatusTag></div>)}{isBrigade&&<label className="flex items-start gap-1 font-normal"><input type="checkbox" className="mt-0.5 shrink-0" checked={list[0].groupAvailable} disabled={!canManage} onChange={e=>onGroupAvailability(name,e.target.checked)}/> Gruppe verfügbar</label>}</td>
              <td className="px-2 py-1 break-words">{unavailableTimes.length===1&&unavailableTimes[0]?formatAvailability(unavailableTimes[0]):unavailableTimes.length>1?"Unterschiedlich":"–"}{reasons.map(reason=><div key={reason} className="text-red-700 font-normal">{reason}</div>)}</td>
              <td className="px-2 py-1 tabular-nums"><DeploymentCell since={longest} now={now} thresholds={durationThresholds} truncated={list.some(r=>r.deployedSince===longest&&r.vehicle.deployedSinceTruncated)}/></td>
              <td className="px-2 py-1">{isBrigade?<BrigadeHandle name={name} count={whole.length} disabled={!canManage||!whole.length||!whole.every(r=>r.available&&(!r.card||personnelAssignmentTarget(r.card)))}/>:<span className="tabular-nums">{list.length}</span>}{isBrigade&&list.length!==whole.length&&<div className="text-[11px] font-normal text-slate-600">{list.length} angezeigt</div>}</td>
            </tr>
            {(opened.has(name)||!!query)&&list.map(row=>{
              const {vehicle:v,card,available,groupAvailable,state}=row;
              const manageAssigned=canManage&&personnelAssignmentTarget(card);
              return <tr key={v.id} className="border-b border-slate-200 bg-white hover:bg-sky-50 align-middle">
                <td className="px-2 py-1 break-words text-slate-600 pl-4">{v.ort}</td>

                <td className="px-2 py-1 tabular-nums" title={Number.isFinite(v.mannschaft)?undefined:"Mannschaftsstärke fehlt"}>{format(v.mannschaft)}</td>
                <td className="px-2 py-1 break-words">{card?<button type="button" className="text-blue-700 underline" onClick={()=>onShowInfo(card)}>{card.content}</button>:"–"}</td>
                <td className="px-2 py-1 break-words"><StatusTag state={state}>{PERSONNEL_LABELS[state]}</StatusTag>{card&&!available&&<div className="text-red-700">nicht verfügbar</div>}{!card&&<label className="flex items-start gap-1"><input type="checkbox" className="mt-0.5 shrink-0" checked={available} disabled={!canManage||!groupAvailable} onChange={e=>onAvailability(v,e.target.checked)}/> verfügbar</label>}</td>
                <td className="px-2 py-1 break-words">{!available&&v.unavailableUntil?formatAvailability(v.unavailableUntil):"–"}{!available&&v.unavailableReason&&<div className="text-red-700">{v.unavailableReason}</div>}</td>
                <td className="px-2 py-1 break-words"><DeploymentCell since={row.deployedSince} now={now} thresholds={durationThresholds} truncated={v.deployedSinceTruncated}/></td>
                <td className="px-2 py-1 break-words">{card?<AssignedVehicleChip cardId={card.id} vehicle={v} compact readonly={!manageAssigned||!available} allowUnassign={manageAssigned}
                  onUnassign={onUnassign} showUnknownCrew/>:<DraggableVehicle vehicle={v} compact editable={canManage} showUnknownCrew/>}</td>
              </tr>;
            })}
          </React.Fragment>;})}
          {!groups.length&&<tr><td colSpan={7} className="p-3 text-gray-500">Keine Einheiten gefunden.</td></tr>}
        </tbody>
      </table>
    </div>
  </div>;
}
