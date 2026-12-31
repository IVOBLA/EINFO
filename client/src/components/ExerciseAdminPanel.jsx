import React,{useCallback,useEffect,useRef,useState} from "react";
import {exerciseChoices,exerciseView} from "../utils/exerciseStatus.mjs";

const POLL_MS=10000;
const FARBE={running:"bg-green-500",waiting:"bg-yellow-500",paused:"bg-yellow-500",error:"bg-red-500"};
async function call(url,body){
  const r=await fetch(url,{credentials:"include",cache:"no-store",
    ...(body?{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}:{})});
  const out=await r.json().catch(()=>({}));
  if(!r.ok||(body&&out.ok===false))throw Error(out.error||`Anfrage fehlgeschlagen (HTTP ${r.status})`);
  return out;
}
/** Übung mit Simulation steuern. Die Regeln liegen im Hauptserver, die Befehle gehen über die vorhandenen Routen /api/sim/*. */
export default function ExerciseAdminPanel({locked=false,chatbotReady=false,onChanged}){
  const [status,setStatus]=useState(null),[rows,setRows]=useState([]),[selected,setSelected]=useState(""),
    [busy,setBusy]=useState(false),[error,setError]=useState(""),[message,setMessage]=useState("");
  // Eine ältere Antwort darf den Stand nach einem Befehl nicht überschreiben.
  const request=useRef(0);
  const load=useCallback(async()=>{
    const nr=++request.current;
    const next=await call("/api/sim/status").catch(e=>({ok:false,error:e.message}));
    if(nr===request.current)setStatus(next);
  },[]);
  const loadScenarios=useCallback(async()=>{
    try{setRows((await call("/api/admin/scenario-templates")).templates??[]);}
    catch(e){setError("Szenarien nicht geladen: "+e.message);}
  },[]);
  useEffect(()=>{void loadScenarios();},[loadScenarios]);
  useEffect(()=>{
    void load();
    const timer=window.setInterval(load,POLL_MS);
    return()=>{request.current++;window.clearInterval(timer);};
  },[load,chatbotReady]);

  const view=exerciseView(status),choices=exerciseChoices(rows),choice=choices.find(c=>c.id===selected);
  async function run(url,body,done){
    setBusy(true);setError("");setMessage("");
    try{
      const out=await call(url,body);
      setMessage(done);
      if(out.workerStarted===false)setError("Die Übung ist gespeichert, aber der Taktgeber startet nicht: "+(out.workerError||"unbekannter Fehler")+". Oben unter „Worker“ auf „Starten“ klicken.");
    }catch(e){setError(e.message);}
    finally{await load();setBusy(false);onChanged?.();}
  }
  const start=()=>{
    if(!window.confirm(`Übung „${choice.label}“ starten?\n\nESAS legt dabei Einsatzstellen, Meldungen und Aufgaben der Übung im aktuellen Arbeitsbereich an und teilt Einheiten zu. Nicht während eines echten Einsatzes starten.`))return;
    void run("/api/sim/start",{scenarioId:choice.id},"Übung gestartet.");
  };
  const end=()=>{
    if(!window.confirm("Übung endgültig beenden?\n\nSie kann danach nicht fortgesetzt werden. Einsatzstellen, Meldungen und Aufgaben der Übung bleiben erhalten."))return;
    void run("/api/sim/pause",{end:true},"Übung beendet.");
  };
  const disabled=locked||busy,button="px-3 py-1 rounded text-white disabled:opacity-60";
  return <div className="mt-3 space-y-3 text-sm">
    <div className="flex flex-wrap items-center gap-2" aria-live="polite" data-testid="exercise-status">
      <span className={`inline-block w-3 h-3 rounded-full ${FARBE[view.state]??"bg-gray-400"}`}/>
      <b>{view.label}</b>
      {view.title&&<span>{view.title}</span>}
      {view.time&&<span className="text-gray-600">Übungszeit {view.time}</span>}
      <button data-help="exercise.refresh" type="button" disabled={busy} className="ml-auto px-2 py-1 border rounded text-xs disabled:opacity-60"
        onClick={()=>{setError("");void load();void loadScenarios();}}>Aktualisieren</button>
    </div>
    {view.hint&&<p className="text-gray-600">{view.hint}</p>}
    {error&&<div role="alert" className="text-red-700">{error}</div>}
    {message&&!error&&<div role="status" className="text-green-700">{message}</div>}
    {view.active
      ?<div className="flex flex-wrap gap-2">
        {view.state==="paused"
          ?<button data-help="exercise.resume" type="button" disabled={disabled} className={button+" bg-green-600 hover:bg-green-700"}
            onClick={()=>run("/api/sim/start",{resume:true},"Übung fortgesetzt.")}>Fortsetzen</button>
          :<button data-help="exercise.pause" type="button" disabled={disabled} className={button+" bg-gray-600 hover:bg-gray-700"}
            onClick={()=>run("/api/sim/pause",{end:false},"Übung angehalten.")}>Anhalten</button>}
        <button data-help="exercise.end" type="button" disabled={disabled} className={button+" bg-red-600 hover:bg-red-700"} onClick={end}>Beenden</button>
      </div>
      :<div className="flex flex-wrap items-center gap-2">
        <select data-help="exercise.scenario" aria-label="Szenario" className="border rounded px-2 py-1" value={selected} disabled={disabled} onChange={e=>setSelected(e.target.value)}>
          <option value="">Szenario wählen …</option>
          {choices.map(c=><option key={c.id} value={c.id} disabled={!c.startable}>{c.label}</option>)}
        </select>
        <button data-help="exercise.start" type="button" className={button+" bg-green-600 hover:bg-green-700"}
          disabled={disabled||!choice?.startable||!["idle","finished"].includes(view.state)} onClick={start}>Übung starten</button>
      </div>}
    {view.hazards.length>0&&<div><b>Gefahren</b><ul className="list-disc pl-5">{view.hazards.map((t,i)=><li key={i}>{t}</li>)}</ul></div>}
    {view.log.length>0&&<div><b>Verlauf</b><ul className="list-disc pl-5 text-gray-700">{view.log.map((t,i)=><li key={i}>{t}</li>)}</ul></div>}
  </div>;
}
