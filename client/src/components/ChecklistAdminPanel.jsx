import React,{useEffect,useState} from "react";
import {AdminSection,useAdminSave} from "./admin/AdminSave.jsx";
const START="__stabsbeginn__";
const ROLES=["S1","S2","S3","S4","S5","S6","LTSTB","LTSTBSTV","EL"];
async function request(role,method="GET",body){
  const res=await fetch("/api/admin/checklists/"+role,{method,credentials:"include",...(body?{headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}:{})});
  const data=await res.json().catch(()=>({}));if(!res.ok||!data.ok)throw Error(data.error||"Checklisten nicht verfügbar");
  return {items:data.items,revision:data.revision,incidentTypes:data.incidentTypes};
}
export default function ChecklistAdminPanel(){
  const [role,setRole]=useState("S1"),[incidentType,setIncidentType]=useState(START),[value,setValue]=useState(null),[saved,setSaved]=useState(null),[error,setError]=useState("");
  const apply=data=>{setValue(data);setSaved(data);setError("");};
  useEffect(()=>{
    let live=true;setValue(null);setSaved(null);setError("");
    request(role).then(data=>{if(live)apply(data);}).catch(e=>{if(live)setError(e.message);});
    return ()=>{live=false;};
  },[role]);
  const dirty=JSON.stringify(value)!==JSON.stringify(saved);
  useAdminSave("checklists",{label:"Checklisten",value:value??undefined,baseKey:saved,setValue,enabled:!!value,save:async()=>{
    try{apply(await request(role,"PUT",value));}catch(e){setError(e.message);throw e;}
  }});
  const edit=(index,field,next)=>setValue(prev=>({...prev,items:prev.items.map((row,i)=>i===index?{...row,[field]:next}:row)}));
  const types=[START,...(value?.incidentTypes??[]),...new Set((value?.items??[]).map(i=>i.incident_type).filter(x=>x!==START&&!value.incidentTypes.includes(x)))];
  const known=incidentType===START||value?.incidentTypes.includes(incidentType);
  const fields=(value?.items??[]).map((item,i)=>({item,i})).filter(x=>x.item.incident_type===incidentType).sort((a,b)=>a.item.sort_order-b.item.sort_order||a.i-b.i);
  const add=()=>setValue(prev=>({...prev,items:[...prev.items,{incident_type:incidentType,title:"",description:"",task_type:"Auftrag",due_minutes:null,repeat_minutes:null,sort_order:fields.length?Math.min(2147483647,Math.max(...fields.map(x=>x.item.sort_order))+1):0,active:true}]}));
  return <AdminSection helpId="checklists" title="Checklisten" description="Aufgaben je Einsatzart und Stabsrolle festlegen. Jede aktive Zeile wird beim Stabsbeginn zu einer eigenen Aufgabe.">
    <div className="flex flex-wrap gap-3 mb-3">
      <label>Rolle <select data-help="checklists.role" className="border rounded p-1" value={role} onChange={e=>{
        if(!dirty||window.confirm("Ungespeicherte Änderungen verwerfen?")){setRole(e.target.value);setIncidentType(START);}
      }}>{ROLES.map(r=><option key={r}>{r}</option>)}</select></label>
      <label>Einsatzart <select data-help="checklists.incidentType" className="border rounded p-1" value={incidentType} onChange={e=>setIncidentType(e.target.value)}>
        {types.map(t=><option key={t} value={t}>{t===START?"Stabsbeginn (jede Einsatzart)":t+(value?.incidentTypes.includes(t)?"":" – nicht mehr im Katalog")}</option>)}
      </select></label>
    </div>
    {!value&&!error&&<p>Lade …</p>}
    {error&&<p role="alert" className="text-red-700">{error} <button type="button" data-help="checklists.reload" onClick={()=>{if(!dirty||window.confirm("Ungespeicherte Änderungen verwerfen?"))request(role).then(apply).catch(e=>setError(e.message));}}>Neu laden</button></p>}
    {value&&<div className="space-y-2">
      {!known&&<p className="text-amber-800">Einsatzart nicht mehr im Katalog – diese Einträge werden nicht ausgelöst.</p>}
      {fields.map(({item,i})=><div key={item.id??"new-"+i} className="border rounded p-2 grid gap-2">
        <label>Titel <input data-help="checklists.title" className="border rounded p-1 w-full" maxLength={200} value={item.title} onChange={e=>edit(i,"title",e.target.value)}/></label>
        <label>Beschreibung <textarea data-help="checklists.description" className="border rounded p-1 w-full" maxLength={4000} value={item.description} onChange={e=>edit(i,"description",e.target.value)}/></label>
        <div className="flex flex-wrap gap-3 items-end">
          <label>Typ <input data-help="checklists.taskType" className="border rounded p-1" value={item.task_type} maxLength={200} onChange={e=>edit(i,"task_type",e.target.value)}/></label>
          <label>Frist (Minuten) <input data-help="checklists.due" type="number" min={1} max={10080} className="border rounded p-1 w-24" value={item.due_minutes??""} onChange={e=>edit(i,"due_minutes",e.target.value===""?null:Number(e.target.value))}/></label>
          <label>Wiederholung alle … Minuten <input data-help="checklists.repeat" type="number" min={15} max={1440} className="border rounded p-1 w-24" value={item.repeat_minutes??""} onChange={e=>edit(i,"repeat_minutes",e.target.value===""?null:Number(e.target.value))}/></label>
          <label>Reihenfolge <input data-help="checklists.order" className="border rounded p-1 w-20" type="number" min={0} value={item.sort_order} onChange={e=>edit(i,"sort_order",Number(e.target.value))}/></label>
          <label><input data-help="checklists.active" type="checkbox" checked={item.active} onChange={e=>edit(i,"active",e.target.checked)}/> Aktiv</label>
          <button data-help="checklists.remove" type="button" className="rounded border px-2 py-1 text-red-700" onClick={()=>setValue(prev=>({...prev,items:prev.items.filter((_,index)=>index!==i)}))}>Entfernen</button>
        </div>
      </div>)}
      <button data-help="checklists.add" type="button" className="rounded border px-2 py-1" disabled={!known||value.items.length>=2000} onClick={add}>Eintrag hinzufügen</button>
    </div>}
  </AdminSection>;
}
