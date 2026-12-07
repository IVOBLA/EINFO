import React,{useEffect,useState} from "react";

const endpoint="/api/admin/etb-rules/regional";
const sources={
  measured:["precip1h","precip24h","temp","wind"],nowcast:["precipMax","precip3h","gustMax"],
  forecast:["precipMax","precip48h","gustMax"],pegel:["level","flow"]
};
const sourceLabels={measured:"Wetter-Messung",nowcast:"Nowcast",forecast:"Prognose",pegel:"Pegel"};
const metricLabels={precip1h:"Niederschlag 1 h",precip24h:"Niederschlag 24 h",temp:"Temperatur",wind:"Wind",
  precipMax:"Niederschlag je Zeitfenster",precip3h:"Niederschlag 3 h",precip48h:"Niederschlag 48 h",gustMax:"Böe je Zeitfenster",level:"Wasserstand",flow:"Abfluss"};
const newRule=()=>({id:"regel-"+crypto.randomUUID().slice(0,8),source:"measured",metric:"precip1h",risk:"higher",
  absolute:0,relative:0,hysteresis:0,threshold:null,useConfigured:true,trend:false,station:""});

export default function RegionalEtbRulesAdmin({locked}){
  const [settings,setSettings]=useState(null),[busy,setBusy]=useState(false),[message,setMessage]=useState("");
  useEffect(()=>{
    let active=true;
    fetch(endpoint,{credentials:"include",cache:"no-store"}).then(async response=>{
      if(!response.ok)throw Error("Wetter- und Pegelregeln konnten nicht geladen werden.");
      const value=await response.json();if(active)setSettings(value);
    }).catch(error=>{if(active)setMessage(error.message);});
    return ()=>{active=false;};
  },[]);
  const patch=changes=>setSettings(value=>({...value,...changes}));
  const rulePatch=(index,changes)=>patch({rules:settings.rules.map((rule,i)=>i===index?{...rule,...changes}:rule)});
  const typePatch=(index,changes)=>patch({incidentTypes:settings.incidentTypes.map((row,i)=>i===index?{...row,...changes}:row)});
  async function save(){
    setBusy(true);setMessage("");
    try{
      const response=await fetch(endpoint,{method:"PUT",credentials:"include",headers:{"Content-Type":"application/json"},body:JSON.stringify(settings)});
      const value=await response.json();
      if(!response.ok)throw Error(value.error||"Speichern fehlgeschlagen.");
      setSettings(value);setMessage("Wetter- und Pegelregeln gespeichert.");
    }catch(error){setMessage(error.message);}finally{setBusy(false);}
  }
  return <section className="space-y-3 border-t pt-4">
    <h3 className="font-semibold">Wetter- und Pegellage</h3>
    {message&&<p role="status">{message}</p>}
    {settings&&<fieldset disabled={locked||busy} className="space-y-3">
      <legend>Automatische ETB-Vorschläge</legend>
      <label className="block"><input data-help="etb-rules.warnings" type="checkbox" checked={settings.warnings} onChange={event=>patch({warnings:event.target.checked})}/> Änderungen offizieller Warnungen vorschlagen</label>
      <label>Maximales Datenalter (Minuten) <input data-help="etb-rules.maxAge" className="w-24 rounded border p-1" type="number" min="1" value={settings.maxAgeMinutes}
        onChange={event=>patch({maxAgeMinutes:Number(event.target.value)})}/></label>
      {settings.rules.map((rule,index)=><fieldset key={rule.id} className="grid gap-2 rounded border p-2 md:grid-cols-3">
        <legend>{rule.id}</legend>
        <label>Quelle <select data-help="etb-rules.source" value={rule.source} onChange={event=>rulePatch(index,{source:event.target.value,metric:sources[event.target.value][0],station:"",trend:false})}>
          {Object.keys(sources).map(source=><option key={source} value={source}>{sourceLabels[source]}</option>)}
        </select></label>
        <label>Parameter <select data-help="etb-rules.metric" value={rule.metric} onChange={event=>rulePatch(index,{metric:event.target.value})}>
          {sources[rule.source].map(metric=><option key={metric} value={metric}>{metricLabels[metric]}</option>)}
        </select></label>
        <label>Gefährdung bei <select data-help="etb-rules.risk" value={rule.risk} onChange={event=>rulePatch(index,{risk:event.target.value})}>
          <option value="higher">höheren Werten</option><option value="lower">niedrigeren Werten</option>
        </select></label>
        {[["threshold","Schwellwert (optional)"],["absolute","Absolute Änderung"],["relative","Relative Änderung (%)"],["hysteresis","Hysterese"]].map(([key,label])=>
          <label key={key}>{label} <input data-help={`etb-rules.${key}`} className="w-24 rounded border p-1" type="number" step="any"
            min={key==="threshold"?undefined:0} value={rule[key]??""}
            onChange={event=>rulePatch(index,{[key]:key==="threshold"&&event.target.value===""?null:Number(event.target.value)})}/></label>
        )}
        <label><input data-help="etb-rules.useConfigured" type="checkbox" checked={rule.useConfigured} onChange={event=>rulePatch(index,{useConfigured:event.target.checked})}/> Bestehende Schwellwerte nutzen</label>
        {rule.source==="pegel"&&<>
          <label>Pegel-ID (optional) <input data-help="etb-rules.station" className="rounded border p-1" value={rule.station} onChange={event=>rulePatch(index,{station:event.target.value})}/></label>
          <label><input data-help="etb-rules.trend" type="checkbox" checked={rule.trend} onChange={event=>rulePatch(index,{trend:event.target.checked})}/> Pegeltrend auswerten</label>
        </>}
        <button data-help="etb-rules.ruleRemove" type="button" className="justify-self-start rounded border px-2" onClick={()=>patch({rules:settings.rules.filter((_,i)=>i!==index)})}>Regel entfernen</button>
      </fieldset>)}
      <button data-help="etb-rules.ruleAdd" type="button" className="rounded border px-3 py-1" onClick={()=>patch({rules:[...settings.rules,newRule()]})}>Bewertungsregel hinzufügen</button>
      <h4 className="font-semibold">Wetterparameter je Einsatztyp</h4>
      {settings.incidentTypes.map((row,index)=><fieldset key={index} className="rounded border p-2">
        <legend>Einsatztyp {index+1}</legend>
        <input data-help="etb-rules.incidentType" aria-label="Einsatztyp" className="rounded border p-1" value={row.type} onChange={event=>typePatch(index,{type:event.target.value})}/>
        <div className="flex flex-wrap gap-2">
          {[["warnings","Offizielle Warnungen"],...Object.entries(sources).flatMap(([source,metrics])=>metrics.map(metric=>
            [source+"."+metric,sourceLabels[source]+" · "+metricLabels[metric]]))].map(([key,label])=>
            <label key={key}><input data-help="etb-rules.incidentParam" type="checkbox" checked={row.parameters.includes(key)} onChange={event=>
              typePatch(index,{parameters:event.target.checked?[...row.parameters,key]:row.parameters.filter(value=>value!==key)})}/> {label}</label>)}
        </div>
        <button data-help="etb-rules.typeRemove" type="button" className="rounded border px-2" onClick={()=>patch({incidentTypes:settings.incidentTypes.filter((_,i)=>i!==index)})}>Zuordnung entfernen</button>
      </fieldset>)}
      <div className="flex flex-wrap gap-2">
        <button data-help="etb-rules.typeAdd" type="button" className="rounded border px-3 py-1" onClick={()=>patch({incidentTypes:[...settings.incidentTypes,{type:"",parameters:[]}]})}>Einsatztyp hinzufügen</button>
        <button data-help="etb-rules.regionalSave" type="button" className="rounded bg-blue-700 px-3 py-1 text-white" onClick={save}>Wetter- und Pegelregeln speichern</button>
      </div>
    </fieldset>}
  </section>;
}
