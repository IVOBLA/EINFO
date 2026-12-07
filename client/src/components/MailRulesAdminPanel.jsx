import React,{useEffect,useState} from "react";
import {AdminSection,useAdminSave} from "./admin/AdminSave.jsx";

const API="/api/admin/mail/rules";
const fields=[["subject","Betreff"],["body","Inhalt"],["from","Absender"]];
const description="Legt fest, welche Mails der automatischen Mail-Auswertung als relevant gelten. Nur relevante Mails erzeugen einen Eintrag im Protokoll (Geschäftsbuch) und werden auf Wetterwarnungs-Datumsangaben durchsucht. Eine Mail ist relevant, wenn der Absender erlaubt ist und die Summe der Gewichte aller getroffenen Regeln mindestens die Mindestpunktzahl erreicht. Muster sind reguläre Ausdrücke, Groß-/Kleinschreibung egal. Ist keine Regel vorhanden, ist jede Mail eines erlaubten Absenders relevant.";

async function request(method,body){
  const res=await fetch(API+(method==="POST"?"/test":""),{method,credentials:"include",cache:"no-store",
    ...(body?{headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}:{})});
  const data=await res.json().catch(()=>({}));
  if(!res.ok||!data.ok)throw Error(data.error||"Auswerteregeln nicht verfügbar");
  const {ok,...value}=data;
  return value;
}

const toDraft=value=>({...value,rules:value.rules.map(({patterns,...rule})=>({...rule,patternText:patterns.join("\n")}))});
const toPayload=({minScore,revision,rules})=>({minScore,revision,
  rules:rules.map(({patternText,...rule})=>({...rule,patterns:patternText.split(/\r?\n/).filter(pattern=>pattern.trim())}))});
function patternError(text){
  for(const pattern of text.split(/\r?\n/).filter(line=>line.trim())){
    if(pattern.length>200)return "Ein Muster darf höchstens 200 Zeichen haben.";
    try{new RegExp(pattern,"i");}
    catch{return `Ungültiger regulärer Ausdruck „${pattern}“.`;}
  }
  return "";
}

export default function MailRulesAdminPanel({id,locked,unrestrictedSenders}){
  const [value,setValue]=useState(null),[saved,setSaved]=useState(null),[error,setError]=useState("");
  const [sample,setSample]=useState({from:"",subject:"",body:""}),[probe,setProbe]=useState(null),[checking,setChecking]=useState(false);
  useEffect(()=>{
    let alive=true;
    request("GET").then(data=>{if(alive){const draft=toDraft(data);setValue(draft);setSaved(draft);}})
      .catch(error=>{if(alive)setError(error.message);});
    return()=>{alive=false;};
  },[]);
  useAdminSave("mail-rules",{label:"Auswerteregeln",value:value??undefined,setValue,baseKey:saved,enabled:!!value&&!locked,
    save:async()=>{
      setError("");
      try{const draft=toDraft(await request("PUT",toPayload(value)));setValue(draft);setSaved(draft);}
      catch(error){setError(error.message);throw error;}
    }});
  const editRule=(index,transform)=>setValue(prev=>({...prev,rules:prev.rules.map((rule,i)=>i===index?transform(rule):rule)}));
  const runProbe=async()=>{
    setChecking(true);setProbe(null);
    try{setProbe(await request("POST",{...toPayload(value),...sample}));}
    catch(error){setProbe({error:error.message});}
    finally{setChecking(false);}
  };
  return <AdminSection helpId="mail-rules" id={id} title="Auswerteregeln (Relevanz eingehender Mails)" description={description}>
    {error&&<p role="alert" className="text-sm text-red-700">{error}</p>}
    {!value&&!error&&<p className="text-sm text-gray-500">Lade …</p>}
    {value&&<div className="space-y-3 text-sm">
      {value.isDefault&&<p className="text-gray-500">Standardvorlage aus der Installation, noch nicht angepasst.</p>}
      {!value.rules.length&&<p className="rounded bg-amber-50 p-2 text-amber-900">Keine Regeln: Jede Mail eines erlaubten Absenders wird ins Protokoll übernommen.</p>}
      {!value.rules.length&&unrestrictedSenders&&<p className="rounded bg-red-50 p-2 text-red-800">Achtung: Weder Absender noch Regeln eingeschränkt. Jede eingehende Mail wird ins Protokoll übernommen.</p>}
      <label>Mindestpunktzahl <input data-help="mail-rules.minScore" className="rounded border p-1" type="number" min={1} max={100} value={value.minScore}
        disabled={locked} onChange={event=>setValue(prev=>({...prev,minScore:event.target.valueAsNumber||""}))}/></label>
      {value.rules.length>0&&<div className="overflow-auto"><table className="w-full text-left">
        <thead><tr>{["Name","Muster (eine Zeile je Muster)","Felder","Gewicht","Aktion"].map(head=><th key={head} scope="col" className="p-1">{head}</th>)}</tr></thead>
        <tbody>{value.rules.map((rule,index)=>{
          const invalid=patternError(rule.patternText);
          return <tr key={index} className="border-t align-top">
            <td className="p-1"><input data-help="mail-rules.name" aria-label={`Regelname ${index+1}`} className="w-full min-w-24 rounded border p-1"
              maxLength={100} value={rule.name} disabled={locked} onChange={event=>editRule(index,r=>({...r,name:event.target.value}))}/></td>
            <td className="p-1"><textarea data-help="mail-rules.pattern" aria-label={`Muster ${index+1}`} aria-invalid={!!invalid}
              className={`w-full min-w-28 rounded border p-1 ${invalid?"border-red-600":""}`}
              rows={3} value={rule.patternText} disabled={locked} onChange={event=>editRule(index,r=>({...r,patternText:event.target.value}))}/>
              {invalid&&<p role="alert" className="text-red-700">{invalid}</p>}</td>
            <td className="p-1">{fields.map(([key,label])=><label key={key} className="block">
              <input data-help="mail-rules.field" type="checkbox" checked={rule.fields.includes(key)} disabled={locked} aria-label={`${label} ${index+1}`}
                onChange={event=>editRule(index,r=>({...r,fields:event.target.checked?[...r.fields,key]:r.fields.filter(field=>field!==key)}))}/> {label}
            </label>)}</td>
            <td className="p-1"><input data-help="mail-rules.weight" type="number" min={-10} max={10} aria-label={`Gewicht ${index+1}`} className="w-16 rounded border p-1"
              value={rule.weight} disabled={locked} onChange={event=>editRule(index,r=>({...r,weight:event.target.value===""?"":event.target.valueAsNumber}))}/></td>
            <td className="p-1"><button data-help="mail-rules.remove" type="button" className="text-red-700 underline" disabled={locked}
              aria-label={`Regel ${index+1} entfernen`} onClick={()=>setValue(prev=>({...prev,rules:prev.rules.filter((_,i)=>i!==index)}))}>Entfernen</button></td>
          </tr>;
        })}</tbody>
      </table></div>}
      <button data-help="mail-rules.add" type="button" className="rounded border px-2 py-1" aria-label="Eintrag hinzufügen – Auswerteregeln" disabled={locked||value.rules.length>=50}
        onClick={()=>setValue(prev=>({...prev,rules:[...prev.rules,{name:"",patternText:"",fields:["subject"],weight:1}]}))}>Regel hinzufügen</button>
      <fieldset className="grid gap-2 rounded border p-3">
        <legend className="font-semibold">Probe</legend>
        {fields.map(([key,label])=><label key={key}>{key==="body"?"Text":label}
          {key==="body"?<textarea data-help="mail-rules.sample" aria-label="Probe Text" className="block w-full rounded border p-1" value={sample[key]}
            onChange={event=>setSample(prev=>({...prev,[key]:event.target.value}))}/>:
            <input data-help="mail-rules.sample" aria-label={`Probe ${label}`} className="block w-full rounded border p-1" value={sample[key]}
              onChange={event=>setSample(prev=>({...prev,[key]:event.target.value}))}/>}
        </label>)}
        <button data-help="mail-rules.probe" type="button" className="w-fit rounded border px-2 py-1" disabled={checking} onClick={runProbe}>Prüfen</button>
        {probe?.error&&<p role="alert" className="text-red-700">{probe.error}</p>}
        {probe&&!probe.error&&<output aria-live="polite">
          <strong>{probe.relevant?"Relevant":"Nicht relevant"}</strong> · Punktzahl {probe.score}
          {probe.matches.length>0&&<ul className="list-inside list-disc">{probe.matches.map(match=><li key={match.rule}>
            {match.rule} ({fields.find(([key])=>key===match.field)?.[1]}, {match.weight??1})
          </li>)}</ul>}
        </output>}
      </fieldset>
    </div>}
  </AdminSection>;
}
