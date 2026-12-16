import React,{useEffect,useState} from "react";
import ChecklistAdminPanel from "./ChecklistAdminPanel.jsx";
import {operationalHeaders} from "../utils/operationalScope.js";
import {AdminSection,useAdminSave} from "./admin/AdminSave.jsx";

async function request(kind,method="GET",body){
  const r=await fetch("/api/admin/catalogs/"+kind,{method,credentials:"include",
    ...(body?{headers:{"Content-Type":"application/json",...operationalHeaders(body)},body:JSON.stringify(body)}:{})});
  const data=await r.json().catch(()=>({}));
  if(!r.ok||!data.ok)throw Error(data.error||"Stammdaten sind nicht verfügbar");
  return {items:data.items,revision:data.revision,...(data.operationalScope?{operationalScope:data.operationalScope}:{})};
}
function Catalog({kind,title,description,locations=false,vehicles=false}){
  const [value,setValue]=useState(null),[saved,setSaved]=useState(null),[error,setError]=useState("");
  const apply=next=>{setValue(next);setSaved(next);setError("");};
  const reload=()=>request(kind).then(apply).catch(e=>setError(e.message));
  useEffect(()=>{reload();},[kind]);
  useAdminSave("catalog-"+kind,{label:title,value:value??undefined,baseKey:saved,setValue,enabled:!!value,save:async()=>{
    try{apply(await request(kind,"PUT",value));if(kind==="disasterCategories")window.dispatchEvent(new Event("disaster-categories-changed"));}catch(e){setError(e.message);throw e;}
  }});
  const edit=(i,field,next)=>setValue(old=>({...old,items:old.items.map((item,index)=>index!==i?item:(locations||vehicles)?{...item,[field]:next}:next)}));
  const add=()=>setValue(old=>({...old,items:[...old.items,vehicles?{id:"",label:"",ort:"",mannschaft:""}:locations?{name:"",lat:"",lon:""}:""]}));
  const remove=i=>setValue(old=>({...old,items:old.items.filter((_,index)=>index!==i)}));
  return <AdminSection helpId={"catalog-"+kind} title={title} description={description}>
    {value&&<div className="space-y-2">
      {value.items.map((item,i)=><div key={i} className="flex flex-wrap gap-2 items-center">
        {vehicles?<>
          {["id","label","ort","mannschaft"].map((field)=><input data-help={({id:"catalog.unitId",label:"catalog.unitLabel",ort:"catalog.unitOrt",mannschaft:"catalog.unitCrew"})[field]} key={field} className="border rounded px-2 py-1 flex-1 min-w-24"
            aria-label={({id:"Fahrzeug-ID",label:"Fahrzeugbezeichnung",ort:"Feuerwehr",mannschaft:"Mannschaftsstärke"})[field]+" "+(i+1)}
            placeholder={({id:"ID",label:"Bezeichnung",ort:"Feuerwehr",mannschaft:"Mannschaft"})[field]}
            type={field==="mannschaft"?"number":"text"} min={field==="mannschaft"?0:undefined} step={field==="mannschaft"?1:undefined}
            value={item[field]} onChange={e=>edit(i,field,field==="mannschaft"&&e.target.value!==""?Number(e.target.value):e.target.value)}/>)}
        </>:<input data-help="catalog.name" className="border rounded px-2 py-1 flex-1 min-w-40" aria-label={title+" "+(i+1)} value={locations?item.name:item}
          onChange={e=>edit(i,"name",e.target.value)}/>}
        {locations&&["lat","lon"].map((field)=><input data-help={field==="lat"?"catalog.lat":"catalog.lon"} key={field} className="border rounded px-2 py-1 w-28" type="number" step="any"
          aria-label={(field==="lat"?"Breitengrad":"Längengrad")+" "+(i+1)}
          min={field==="lat"?-90:-180} max={field==="lat"?90:180} value={item[field]}
          onChange={e=>edit(i,field,e.target.value===""?"":Number(e.target.value))}/>)}
        <button data-help="catalog.remove" type="button" className="rounded border px-2 py-1 text-red-700" onClick={()=>remove(i)}>Entfernen</button>
      </div>)}
      <button data-help="catalog.add" type="button" className="rounded border px-2 py-1" aria-label={"Eintrag hinzufügen – "+title} onClick={add}>Eintrag hinzufügen</button>
    </div>}
    {error&&<div role="alert" className="text-red-700 text-sm">{error} <button data-help="catalog.reload" type="button" className="underline"
      onClick={()=>{if(!value||window.confirm("Ungespeicherte Änderungen verwerfen?"))reload();}}>Neu laden</button></div>}
    {!value&&!error&&<p className="text-sm text-gray-500">Lade …</p>}
  </AdminSection>;
}
export default function ConfigCatalogAdminPanel(){
  return <>
    <Catalog kind="unitTemplates" title="Fahrzeugstammdaten" description="Pflegt Fahrzeugvorlagen für das Einsatzboard und legt Kennung, Bezeichnung, Feuerwehr und Mannschaftsstärke neuer Fahrzeuge fest." vehicles/>
    <Catalog kind="incidentTypes" title="Einsatzarten" description="Legt die Einsatzarten fest, die beim Erfassen und Bearbeiten von Einsatzkarten zur Auswahl stehen."/>
    <Catalog kind="disasterCategories" title="Katastrophenkategorien" description="Eigenständige Kategorien für den Stabsbeginn, die Lagebeurteilung und die Checklisten. Die Einsatzarten des Einsatzboards bleiben getrennt."/>
    <ChecklistAdminPanel/>
    <Catalog kind="groupLocations" title="Feuerwehr- und Gruppenstandorte" description="Hinterlegt Koordinaten, aus denen EINFO die Positionen von Feuerwehren und Gruppen auf der Karte bestimmt." locations/>
    <Catalog kind="weatherCategories" title="Wetter-Einsatzkategorien" description="Stichwörter, an denen Einsätze als wetterbedingt erkannt werden. Enthält Typ, Titel oder Beschreibung einer Einsatzkarte eines dieser Wörter, und ist für heute eine Wetterwarnung aktiv (Datum aus einer relevanten Mail), wird der Einsatz in die Wetter-Einsatzliste übernommen. In der Übersichtskarte des Bezirks Feldkirchen wird er nach Kategorie eingefärbt. Ohne Treffer bleibt der Einsatz unberücksichtigt."/>
  </>;
}
