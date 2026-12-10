// The existing Core audit is the durable proposal ledger. Its immutable rows
// are included in operational archives and are written in the command transaction.
import {appendOperationalAudit} from "./operationalRepository.mjs";
export function createAiActionRepository({transaction}){
  async function get({scope,id,actor}){
    return transaction(async client=>{
      const {rows}=await client.query(`SELECT action,snapshot FROM public.operational_audit
        WHERE scenario_id=$1 AND entity_type='ai_action' AND entity_id=$2 AND actor_id=$3
        AND snapshot->>'generation' IS NOT DISTINCT FROM $4
        ORDER BY recorded_at,id`,[scope.id,id,actor.id,scope.generation]);
      return rows.length?{proposal:rows.find(row=>row.action==="proposed")?.snapshot,terminal:rows.find(row=>row.action==="confirmed"||row.action==="rejected")}:null;
    });
  }
  async function append({scope,id,actor,action,snapshot}){
    return transaction(client=>appendOperationalAudit(client,scope.id,"ai_action",[actor.id,actor.label],
      [{entity_id:id,action,snapshot:{...snapshot,generation:scope.generation}}]));
  }
  async function adminList({limit=100}={}){
    return transaction(async client=>(await client.query(`SELECT t.scenario_id,t.entity_id,t.actor_label,t.action AS status,t.recorded_at,
      p.snapshot->>'action' AS operation,p.snapshot->>'role' AS role
      FROM public.operational_audit t JOIN public.operational_audit p
      ON p.scenario_id=t.scenario_id AND p.entity_id=t.entity_id AND p.entity_type='ai_action' AND p.action='proposed'
      WHERE t.entity_type='ai_action' AND t.action IN ('confirmed','rejected')
      ORDER BY t.recorded_at DESC LIMIT $1`,[Math.min(200,Math.max(1,limit))])).rows);
  }
  return Object.freeze({get,append,adminList});
}
