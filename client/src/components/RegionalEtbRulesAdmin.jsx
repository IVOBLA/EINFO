import React,{useEffect,useState} from "react";

const endpoint="/api/admin/etb-rules/regional";
const sources={
  measured:["precip1h","precip24h","temp","wind"],nowcast:["precipMax","precip3h","gustMax"],
  forecast:["precipMax","precip48h","gustMax"],pegel:["level","flow"]
};
const sourceLabels={measured:"Wetter-Messung",nowcast:"Nowcast",forecast:"Prognose",pegel:"Pegel"};
const metricLabels={precip1h:"Niederschlag 1 h",precip24h:"Niederschlag 24 h",temp:"Temperatur",wind:"Wind",
  precipMax:"Niederschlag je Zeitfenster",precip3h:"Niederschlag 3 h",precip48h:"Niederschlag 48 h",gustMax:"Böe je Zeitfenster",level:"Wasserstand",flow:"Abfluss"};
const units={precip1h:"mm",precip24h:"mm",precipMax:"mm",precip3h:"mm",precip48h:"mm",
  temp:"°C",wind:"km/h",gustMax:"km/h",level:"cm",flow:"m³/s"};
const defaultHysteresis=metric=>metric==="precip3h"||metric==="precip1h"?3:["precip24h","precip48h","precipMax","wind","gustMax","level"].includes(metric)?5:0;
const scopeLabels={area:"Einsatzgebiet",upstream:"Einsatzgebiet und relevante Zuflüsse",configured:"Konfiguriertes Pegelgebiet",station:"Einzelner Pegel"};
const scopeFor=rule=>rule.pegelScope??(rule.station?"station":"upstream");
const stationLabel=s=>[s.name,s.water,s.provider].filter(Boolean).join(" · ")||s.key;
const fmt=(n,unit)=>Number(n).toLocaleString("de-AT",{maximumFractionDigits:20})+" "+unit;
const newRule=()=>({id:"regel-"+crypto.randomUUID().slice(0,8),source:"measured",metric:"precip1h",risk:"higher",
  absolute:0,relative:0,hysteresis:defaultHysteresis("precip1h"),threshold:null,useConfigured:true,trend:false,station:""});

function ThresholdPreview({rule,options}){
  const unit=units[rule.metric],extra=rule.threshold!==null?fmt(rule.threshold,unit):null;
  const configured=options?.weather?.[rule.source+"."+rule.metric];
  const stations=options?.stations;
  const mode=scopeFor(rule),geography=options?.pegelScope;
  const matches=stations?.filter(s=>{
    if(mode==="station")return !!rule.station&&(rule.station===s.key||rule.station===s.station);
    if(mode==="configured")return true;
    const relation=geography?.stations?.[s.key];
    return relation==="area"||(mode==="upstream"&&relation==="upstream");
  });
  return <div className="col-span-full rounded bg-slate-50 p-2 text-sm">
    <div className="font-medium">Verwendete Schwellwerte {unit&&"("+unit+")"}</div>
    {rule.source==="pegel"&&<div className="text-xs text-gray-700 mb-1">
      {scopeLabels[mode]} · {matches?.length??"–"} verfügbare Pegel
      {["area","upstream"].includes(mode)&&<div>
        {geography?.source==="scenario"?"Gebiet aus der Meldestelle":geography?.source==="weather"?"Wettergebiet als Ersatz (kein aktives Einsatzgebiet festgelegt)":"Kein Einsatz- oder Wettergebiet verfügbar."}
        {mode==="upstream"&&geography?.upstreamAvailable===false&&" · Oberlieger nicht ermittelbar; nur Pegel im Gebiet."}
      </div>}
    </div>}
    {!rule.useConfigured?<div>Bestehende Schwellwerte: deaktiviert</div>:rule.source==="pegel"?
      stations==null?<div>Pegelschwellwerte nicht verfügbar.</div>:!matches.length?<div>Keine passende Messstation verfügbar.</div>:
      <div className="max-h-40 overflow-y-auto space-y-1">
        {matches.map(s=><div key={s.key}>{stationLabel(s)}{["area","upstream"].includes(mode)&&geography?.stations?.[s.key]==="upstream"?" (flussaufwärts)":""}: {s.thresholds[rule.metric]?.length?
          s.thresholds[rule.metric].map(n=>fmt(n,unit)).join(", "):"kein Grenzwert für diesen Parameter"}</div>)}
      </div>:
      options?.weather==null?<div>Wetterschwellwerte nicht verfügbar.</div>:
      <div>Bestehender Schwellwert: {configured?.threshold!=null?fmt(configured.threshold,unit):"kein Grenzwert konfiguriert"}
        {configured?.enabled===false?" (Datenquelle deaktiviert)":""}</div>}
    <div>Zusätzlicher Schwellwert: {extra??"keiner"}</div>
    <div className="text-xs text-gray-500">Vorschläge setzen gültige, aktuelle Daten voraus. Änderungen und Pegeltrend können unabhängig von Schwellwerten Vorschläge auslösen.</div>
  </div>;
}

export default function RegionalEtbRulesAdmin({locked}){
  const [settings,setSettings]=useState(null),[busy,setBusy]=useState(false),[message,setMessage]=useState("");
  const [options,setOptions]=useState(null);
  useEffect(()=>{
    let active=true;
    fetch(endpoint,{credentials:"include",cache:"no-store"}).then(async response=>{
      if(!response.ok)throw Error("Wetter- und Pegelregeln konnten nicht geladen werden.");
      const value=await response.json();if(active)setSettings(value);
    }).catch(error=>{if(active)setMessage(error.message);});
    fetch(endpoint+"/options",{credentials:"include",cache:"no-store"}).then(async response=>{
      if(!response.ok)throw Error("Regeloptionen nicht verfügbar");
      const value=await response.json();if(active)setOptions(value);
    }).catch(()=>{if(active)setOptions({defaults:null,weather:null,stations:null});});
    return ()=>{active=false;};
  },[]);
  const patch=changes=>setSettings(value=>({...value,...changes}));
  const rulePatch=(index,changes)=>patch({rules:settings.rules.map((rule,i)=>i===index?{...rule,...changes}:rule)});
  const typePatch=(index,changes)=>patch({incidentTypes:settings.incidentTypes.map((row,i)=>i===index?{...row,...changes}:row)});
  function reset(){
    if(!options?.defaults||!window.confirm("Alle Wetter- und Pegelregeln einschließlich Einsatztyp-Zuordnungen auf Standardwerte zurücksetzen? Die Änderung wird erst beim Speichern übernommen."))return;
    setSettings(structuredClone(options.defaults));
    setMessage("Standardeinstellungen geladen – zum Übernehmen speichern.");
  }
  const changeMetric=(index,metric,changes={})=>rulePatch(index,{...changes,metric,threshold:null,absolute:0,hysteresis:defaultHysteresis(metric)});
  async function save(){
    if(settings.rules.some(rule=>rule.source==="pegel"&&scopeFor(rule)==="station"&&!rule.station)){
      setMessage("Für jede Regel mit „Einzelner Pegel“ bitte eine Messstation auswählen.");return;
    }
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
        <label>Quelle <select data-help="etb-rules.source" value={rule.source} onChange={event=>changeMetric(index,sources[event.target.value][0],{source:event.target.value,station:"",
          trend:event.target.value==="pegel",pegelScope:event.target.value==="pegel"?"upstream":undefined})}>
          {Object.keys(sources).map(source=><option key={source} value={source}>{sourceLabels[source]}</option>)}
        </select></label>
        <label>Parameter <select data-help="etb-rules.metric" value={rule.metric} onChange={event=>changeMetric(index,event.target.value)}>
          {sources[rule.source].map(metric=><option key={metric} value={metric}>{metricLabels[metric]}</option>)}
        </select></label>
        <label>Gefährdung bei <select data-help="etb-rules.risk" value={rule.risk} onChange={event=>rulePatch(index,{risk:event.target.value})}>
          <option value="higher">höheren Werten</option><option value="lower">niedrigeren Werten</option>
        </select></label>
        {[["threshold","Schwellwert (optional)"],["absolute","Absolute Änderung"],["relative","Relative Änderung"],["hysteresis","Hysterese"]].map(([key,label])=>
          <label key={key}>{label} ({key==="relative"?"%":units[rule.metric]}){["absolute","relative"].includes(key)?" – 0 = deaktiviert":""} <input data-help={`etb-rules.${key}`} className="w-24 rounded border p-1" type="number" step="any"
            min={key==="threshold"?undefined:0} value={rule[key]??""}
            onChange={event=>rulePatch(index,{[key]:key==="threshold"&&event.target.value===""?null:Number(event.target.value)})}/></label>
        )}
        <label><input data-help="etb-rules.useConfigured" type="checkbox" checked={rule.useConfigured} onChange={event=>rulePatch(index,{useConfigured:event.target.checked})}/> Bestehende Schwellwerte nutzen</label>
        {rule.source==="pegel"&&<>
          <label>Räumlicher Geltungsbereich <select data-help="etb-rules.pegelScope" className="rounded border p-1 max-w-full" value={scopeFor(rule)}
            onChange={event=>rulePatch(index,{pegelScope:event.target.value,station:event.target.value==="station"?rule.station:""})}>
            {Object.entries(scopeLabels).map(([key,label])=><option value={key} key={key}>{label}</option>)}
          </select></label>
          {scopeFor(rule)==="station"&&<label>Pegel <select data-help="etb-rules.station" className="rounded border p-1 max-w-full" value={rule.station} onChange={event=>rulePatch(index,{station:event.target.value})}>
            <option value="">Pegel auswählen …</option>
            {rule.station&&!options?.stations?.some(s=>s.key===rule.station)&&
              <option value={rule.station}>{options?.stations?.filter(s=>s.station===rule.station).map(stationLabel).join(" / ")||"Gespeicherter Pegel (derzeit nicht verfügbar): "+rule.station}</option>}
            {(options?.stations||[]).map(s=><option value={s.key} key={s.key}>{stationLabel(s)} ({s.key})</option>)}
          </select></label>}
          <label><input data-help="etb-rules.trend" type="checkbox" checked={rule.trend} onChange={event=>rulePatch(index,{trend:event.target.checked})}/> Pegeltrend auswerten</label>
        </>}
        <ThresholdPreview rule={rule} options={options}/>
        <button data-help="etb-rules.ruleRemove" type="button" className="justify-self-start rounded border px-2" onClick={()=>patch({rules:settings.rules.filter((_,i)=>i!==index)})}>Regel entfernen</button>
      </fieldset>)}
      <button data-help="etb-rules.ruleAdd" type="button" className="rounded border px-3 py-1" onClick={()=>patch({rules:[...settings.rules,newRule()]})}>Bewertungsregel hinzufügen</button>
      <h4 className="font-semibold">Wetterparameter je Einsatztyp</h4>
      <p className="text-sm text-gray-600">Filtert nur die Anzeige betroffener Einsatzstellen in ETB-Vorschlägen. Ohne Zuordnung werden alle räumlich passenden Einsatzstellen berücksichtigt.</p>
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
        <button data-help="etb-rules.regionalReset" type="button" className="rounded border px-3 py-1" disabled={!options?.defaults} onClick={reset}>Standardeinstellungen wiederherstellen</button>
        <button data-help="etb-rules.typeAdd" type="button" className="rounded border px-3 py-1" onClick={()=>patch({incidentTypes:[...settings.incidentTypes,{type:"",parameters:[]}]})}>Einsatztyp hinzufügen</button>
        <button data-help="etb-rules.regionalSave" type="button" className="rounded bg-blue-700 px-3 py-1 text-white" onClick={save}>Wetter- und Pegelregeln speichern</button>
      </div>
    </fieldset>}
  </section>;
}
