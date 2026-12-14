import React,{useEffect,useState} from "react";
import {AdminSection,useAdminSave} from "./admin/AdminSave.jsx";
const START="__stabsbeginn__";
const ROLES=["S1","S2","S3","S4","S5","S6","LTSTB","LTSTBSTV","EL"];
async function request(role,method="GET",body){
  const res=await fetch("/api/admin/checklists/"+role,{method,credentials:"include",...(body?{headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}:{})});
  const data=await res.json().catch(()=>({}));if(!res.ok||!data.ok)throw Error(data.error||"Checklisten nicht verfügbar");
  return {items:data.items,revision:data.revision,disasterCategories:data.disasterCategories};
}
async function transfer(role,path,body){
  const res=await fetch("/api/admin/checklists/"+role+"/"+path,{credentials:"include",...(body?{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}:{})});
  const data=await res.json().catch(()=>({}));if(!res.ok||!data.ok)throw Error(data.error||"Checklisten-Übertragung fehlgeschlagen");
  return data;
}
export default function ChecklistAdminPanel(){
  const [role,setRole]=useState("S1"),[incidentType,setIncidentType]=useState(START),[value,setValue]=useState(null),[saved,setSaved]=useState(null),[error,setError]=useState("");
  const [disasterCategories,setDisasterCategories]=useState([]);
  const [format,setFormat]=useState("csv"),[file,setFile]=useState(null),[mode,setMode]=useState("merge"),[preview,setPreview]=useState(null),[transferBusy,setTransferBusy]=useState(false),[transferMessage,setTransferMessage]=useState("");
  useEffect(()=>{setPreview(null);setTransferMessage("");},[role,file,mode]);
  // Katalogoptionen sind kein Teil des speicherbaren Checklistenentwurfs.
  const apply=({disasterCategories,...draft})=>{setDisasterCategories(disasterCategories??[]);setValue(draft);setSaved(draft);setError("");};
  useEffect(()=>{
    let live=true;setValue(null);setSaved(null);setError("");
    request(role).then(data=>{if(live)apply(data);}).catch(e=>{if(live)setError(e.message);});
    return ()=>{live=false;};
  },[role]);
  useEffect(()=>{
    const refresh=()=>fetch("/api/disaster-categories",{credentials:"include"}).then(r=>r.ok?r.json():Promise.reject(Error("Katastrophenkategorien nicht verfügbar"))).then(items=>{
      if(Array.isArray(items)){setDisasterCategories(items);setPreview(null);}
    }).catch(e=>setError(e.message));
    window.addEventListener("disaster-categories-changed",refresh);
    return ()=>window.removeEventListener("disaster-categories-changed",refresh);
  },[]);
  const dirty=JSON.stringify(value)!==JSON.stringify(saved);
  useAdminSave("checklists",{label:"Checklisten",value:value??undefined,baseKey:saved,setValue,enabled:!!value,save:async()=>{
    try{apply(await request(role,"PUT",value));}catch(e){setError(e.message);throw e;}
  }});
  const edit=(index,field,next)=>setValue(prev=>({...prev,items:prev.items.map((row,i)=>i===index?{...row,[field]:next}:row)}));
  const types=[START,...disasterCategories,...new Set((value?.items??[]).map(i=>i.incident_type).filter(x=>x!==START&&!disasterCategories.includes(x)))];
  const known=incidentType===START||disasterCategories.includes(incidentType);
  const fields=(value?.items??[]).map((item,i)=>({item,i})).filter(x=>x.item.incident_type===incidentType).sort((a,b)=>a.item.sort_order-b.item.sort_order||a.i-b.i);
  const doExport=async()=>{
    setTransferBusy(true);setTransferMessage("");
    try{
      const data=await transfer(role,"export?format="+format);
      const url=URL.createObjectURL(new Blob([data.text],{type:format==="csv"?"text/csv;charset=utf-8":"application/json"}));
      const link=document.createElement("a");link.href=url;link.download="Checkliste_"+role+"."+format;link.click();URL.revokeObjectURL(url);
    }catch(e){setTransferMessage(e.message);}finally{setTransferBusy(false);}
  };
  const importBody=async()=>{
    if(!file||file.size>1024*1024)throw Error("Datei wählen (maximal 1 MB)");
    return {text:await file.text(),format:file.name.toLowerCase().endsWith(".json")?"json":"csv",mode};
  };
  const doPreview=async()=>{
    setTransferBusy(true);setTransferMessage("");setPreview(null);
    try{setPreview(await transfer(role,"preview",await importBody()));}
    catch(e){setTransferMessage(e.message);}finally{setTransferBusy(false);}
  };
  const doImport=async()=>{
    if(!preview||preview.errors||preview.tooMany)return;
    const confirmed=mode!=="replace"||window.confirm("Alle bisherigen Checklisteneinträge dieser Rolle ersetzen?");
    if(!confirmed)return;
    setTransferBusy(true);setTransferMessage("");
    try{
      const data=await transfer(role,"import",{...await importBody(),token:preview.token,confirmReplace:mode==="replace"});
      apply({items:data.items,revision:data.revision,disasterCategories:data.disasterCategories});setPreview(null);setTransferMessage("Checkliste importiert.");
    }catch(e){setTransferMessage(e.message);setPreview(null);}finally{setTransferBusy(false);}
  };
  const add=()=>setValue(prev=>({...prev,items:[...prev.items,{incident_type:incidentType,title:"",description:"",task_type:"Auftrag",due_minutes:null,repeat_minutes:null,sort_order:fields.length?Math.min(2147483647,Math.max(...fields.map(x=>x.item.sort_order))+1):0,active:true}]}));
  return <AdminSection helpId="checklists" title="Checklisten" description="Aufgaben je Katastrophenkategorie und Stabsrolle festlegen. Jede aktive Zeile wird beim Stabsbeginn zu einer eigenen Aufgabe.">
    <fieldset disabled={transferBusy} className="min-w-0">
    <div className="flex flex-wrap gap-3 mb-3">
      <label>Rolle <select data-help="checklists.role" className="border rounded p-1" disabled={transferBusy} value={role} onChange={e=>{
        if(!dirty||window.confirm("Ungespeicherte Änderungen verwerfen?")){setRole(e.target.value);setIncidentType(START);}
      }}>{ROLES.map(r=><option key={r}>{r}</option>)}</select></label>
      <label>Katastrophenkategorie <select data-help="checklists.incidentType" className="border rounded p-1" value={incidentType} onChange={e=>setIncidentType(e.target.value)}>
        {types.map(t=><option key={t} value={t}>{t===START?"Stabsbeginn (jede Katastrophenkategorie)":t+(disasterCategories.includes(t)?"":" – nicht mehr im Katalog")}</option>)}
      </select></label>
    </div>
    {!value&&!error&&<p>Lade …</p>}
    {error&&<p role="alert" className="text-red-700">{error} <button type="button" data-help="checklists.reload" onClick={()=>{if(!dirty||window.confirm("Ungespeicherte Änderungen verwerfen?"))request(role).then(apply).catch(e=>setError(e.message));}}>Neu laden</button></p>}
    {value&&<div className="space-y-2">
      {!known&&<p className="text-amber-800">Katastrophenkategorie nicht mehr im Katalog – diese Einträge werden nicht ausgelöst.</p>}
      <div className="overflow-x-auto border rounded">
        <table aria-label="Checklisteneinträge" className="w-full min-w-[1100px] table-fixed text-sm">
          <colgroup>
            <col className="w-[165px]"/><col className="w-[180px]"/><col/>
            <col className="w-[100px]"/><col className="w-[85px]"/><col className="w-[110px]"/>
            <col className="w-[90px]"/><col className="w-[50px]"/><col className="w-[100px]"/>
          </colgroup>
          <thead className="bg-gray-100 text-left">
            <tr>
              {["Katastrophenkategorie","Titel","Beschreibung","Typ","Frist (Min.)","Wiederh. (Min.)","Reihenfolge","Aktiv","Aktion"].map(label=>
                <th key={label} scope="col" className="px-1.5 py-2 font-semibold whitespace-nowrap">{label}</th>)}
            </tr>
          </thead>
          <tbody>
            {fields.map(({item,i})=><tr key={item.id??"new-"+i} className="border-t even:bg-gray-50">
              <td className="p-1"><select aria-label="Katastrophenkategorie zuordnen" data-help="checklists.categoryAssign" className="border rounded p-1 w-full h-8" value={item.incident_type} onChange={e=>edit(i,"incident_type",e.target.value)}>
                {types.filter(t=>t===START||disasterCategories.includes(t)||t===item.incident_type).map(t=><option key={t} value={t}>{t===START?"Stabsbeginn (jede Katastrophenkategorie)":t+(disasterCategories.includes(t)?"":" – nicht mehr im Katalog")}</option>)}
              </select></td>
              <td className="p-1"><input aria-label="Titel" data-help="checklists.title" className="border rounded p-1 w-full h-8" maxLength={200} value={item.title} onChange={e=>edit(i,"title",e.target.value)}/></td>
              <td className="p-1"><textarea aria-label="Beschreibung" data-help="checklists.description" rows={1} className="block border rounded p-1 w-full h-8 resize-none overflow-y-auto" maxLength={4000} value={item.description} onChange={e=>edit(i,"description",e.target.value)}/></td>
              <td className="p-1"><input aria-label="Typ" data-help="checklists.taskType" className="border rounded p-1 w-full h-8" value={item.task_type} maxLength={200} onChange={e=>edit(i,"task_type",e.target.value)}/></td>
              <td className="p-1"><input aria-label="Frist (Minuten)" data-help="checklists.due" type="number" min={1} max={10080} className="border rounded p-1 w-full h-8" value={item.due_minutes??""} onChange={e=>edit(i,"due_minutes",e.target.value===""?null:Number(e.target.value))}/></td>
              <td className="p-1"><input aria-label="Wiederholung alle … Minuten" data-help="checklists.repeat" type="number" min={15} max={1440} className="border rounded p-1 w-full h-8" value={item.repeat_minutes??""} onChange={e=>edit(i,"repeat_minutes",e.target.value===""?null:Number(e.target.value))}/></td>
              <td className="p-1"><input aria-label="Reihenfolge" data-help="checklists.order" type="number" min={0} className="border rounded p-1 w-full h-8" value={item.sort_order} onChange={e=>edit(i,"sort_order",Number(e.target.value))}/></td>
              <td className="p-1 text-center"><input aria-label="Aktiv" data-help="checklists.active" type="checkbox" checked={item.active} onChange={e=>edit(i,"active",e.target.checked)}/></td>
              <td className="p-1"><button data-help="checklists.remove" type="button" className="rounded border px-2 py-1 text-red-700 w-full h-8" onClick={()=>setValue(prev=>({...prev,items:prev.items.filter((_,index)=>index!==i)}))}>Entfernen</button></td>
            </tr>)}
            {fields.length===0&&<tr><td colSpan={9} className="px-2 py-3 text-gray-500">Keine Einträge für diese Auswahl.</td></tr>}
          </tbody>
        </table>
      </div>
      <button data-help="checklists.add" type="button" className="rounded border px-2 py-1" disabled={!known||value.items.length>=2000} onClick={add}>Eintrag hinzufügen</button>
      <div className="mt-3 border rounded p-3 space-y-2">
        <h4 className="font-semibold">Import und Export – {role}</h4>
        <div className="flex flex-wrap gap-2 items-center">
          <label>Exportformat <select data-help="checklists.exportFormat" className="border rounded p-1" value={format} onChange={e=>setFormat(e.target.value)}><option value="csv">CSV</option><option value="json">JSON</option></select></label>
          <button type="button" data-help="checklists.export" className="border rounded px-2 py-1" disabled={transferBusy||dirty} onClick={doExport}>Exportieren</button>
        </div>
        <div className="flex flex-wrap gap-2 items-center">
          <label>Datei <input type="file" data-help="checklists.importFile" accept=".csv,.json" disabled={transferBusy||dirty} onChange={e=>setFile(e.target.files?.[0]??null)}/></label>
          <label>Importmodus <select data-help="checklists.importMode" className="border rounded p-1" value={mode} disabled={transferBusy||dirty} onChange={e=>setMode(e.target.value)}><option value="merge">Ergänzen</option><option value="replace">Ersetzen</option></select></label>
          <button type="button" data-help="checklists.preview" className="border rounded px-2 py-1" disabled={transferBusy||dirty||!file} onClick={doPreview}>Probelauf</button>
          <button type="button" data-help="checklists.import" className="border rounded px-2 py-1" disabled={transferBusy||dirty||!preview||!!preview.errors||preview.tooMany} onClick={doImport}>Importieren</button>
        </div>
        {dirty&&<p className="text-sm text-amber-800">Vor dem Import oder Export Änderungen speichern oder verwerfen.</p>}
        {preview&&<div className="max-h-64 overflow-auto">
          <p>Probelauf: {preview.total} Zeilen, {preview.errors} Fehler{preview.removed?", "+preview.removed+" werden entfernt":""}.</p>
          {preview.tooMany&&<p className="text-red-700">Maximal 2000 Einträge je Rolle.</p>}
          <table className="w-full text-sm"><thead><tr><th>Zeile</th><th>Titel</th><th>Katastrophenkategorie</th><th>Ergebnis</th></tr></thead><tbody>
            {preview.rows.map(row=><tr key={row.row}><td>{row.row}</td><td>{row.title}</td><td>{row.incidentType===START?"Stabsbeginn":row.incidentType}</td><td>{row.status}{row.error?" – "+row.error:""}</td></tr>)}
          </tbody></table>
        </div>}
        {transferMessage&&<p role="status">{transferMessage}</p>}
      </div>
    </div>}
    </fieldset>
  </AdminSection>;
}
