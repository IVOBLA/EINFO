// Übungsstand im vorhandenen, nur anfügbaren Betriebsjournal (wie aiActionRepository): kein neues Schema, Sicherung, Archiv und
// Initialsetup erfassen ihn automatisch. „start“ hält das Drehbuch fest, jeder Schritt den vollständigen Stand mit Begründungen.
import {appendOperationalAudit} from "./operationalRepository.mjs";
const actor=["system:simulation","Simulation"];
export function createSimulationRunRepository({transaction}){
  async function load({scope}){
    return transaction(async client=>{
      const {rows}=await client.query(`(SELECT action,entity_id,snapshot FROM public.operational_audit
          WHERE scenario_id=$1 AND entity_type='simulation' AND action='start' AND snapshot->>'generation' IS NOT DISTINCT FROM $2
          ORDER BY recorded_at DESC,id DESC LIMIT 1)
        UNION ALL (SELECT action,entity_id,snapshot FROM public.operational_audit
          WHERE scenario_id=$1 AND entity_type='simulation' AND action='step' AND snapshot->>'generation' IS NOT DISTINCT FROM $2
          ORDER BY recorded_at DESC,id DESC LIMIT 1)`,[scope.id,scope.generation]);
      const start=rows.find(r=>r.action==="start"),step=rows.find(r=>r.action==="step"&&r.entity_id===start?.entity_id);
      return start?{id:start.entity_id,...start.snapshot,step:step?.snapshot.step??0,state:step?.snapshot.state??start.snapshot.state}:null;
    });
  }
  const append=action=>({scope,id,snapshot})=>transaction(client=>appendOperationalAudit(client,scope.id,"simulation",actor,
    [{entity_id:id,action,snapshot:{...snapshot,generation:scope.generation}}]));
  return Object.freeze({load,start:append("start"),step:append("step")});
}
