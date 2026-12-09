import {demoModeActive} from "./operationalDemo.mjs";
// Compatibility views of the authoritative scenario singleton. Lifecycle
// audit records are journal-only and never consume a business number.
import {protocolWallTime} from "./operationalProtocolProjection.mjs";
export function projectScenarioSettings(state){
  const d=state.details??{};
  return {
    einsatztitel:state.title??"",ausgangslage:state.initial_situation??"",scenarioId:state.scenario_id,
    artDesEreignisses:state.event_type??"Unbekannt",geografischerBereich:d.geografischerBereich??"Nicht definiert",
    zeit:d.zeit??null,wetter:state.weather??null,infrastruktur:d.infrastruktur??null,bbox:d.bbox??null,
    ...(state.stab!=null?{dienststelle:state.stab}:{}),
  };
}
export function projectStabStatus(state){
  const iso=value=>value==null?null:new Date(value).toISOString();
  return {active:state.active,demoMode:demoModeActive(state),scenarioId:state.scenario_id,generation:state.generation,
    startedAt:iso(state.started_at),endedAt:iso(state.ended_at)};
}
export function projectLifecycleJournal(rows){
  return rows.map(row=>{
    if(!["start","end"].includes(row.action))throw Error("Ungültiger Lebenszyklus-Journaleintrag");
    const ts=new Date(row.recorded_at).getTime(),d=row.snapshot??{};
    const item={nr:0,id:row.id,...protocolWallTime(row.recorded_at),anvon:d.actorRoles?.[0]??"SYSTEM",
      information:row.action==="start"?(d.initial_situation||`Stab hochgefahren (Initialsetup). scenarioId=${row.scenario_id}`):
        `Einsatz beendet (scenarioId=${row.scenario_id})`,
      infoTyp:"Information",uebermittlungsart:{aus:true,kanalNr:"SYS"},ergehtAn:[],zu:"",massnahmen:[],
      createdBy:row.actor_label,lastBy:row.actor_label,printCount:0};
    return {...item,history:[{action:"create",ts,by:row.actor_label,after:item}]};
  });
}
