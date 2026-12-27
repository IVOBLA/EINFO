// An ETB source is derived only from committed Core history. Never derive
// history from the mutable current board, and never use a CSV/JSON fallback.
import {createHash} from "node:crypto";
import {etbActorLabel,etbIncidentRulePrefix} from "../utils/etbAutomation.mjs";
import {discardText} from "../utils/protocolDiscard.mjs";
import {prepared} from "./operationalRepository.mjs";

const text=value=>String(value??"").trim();
const bounded=(value,max=10000)=>text(value).slice(0,max);
const label=row=>[row.actor_label,row.actor_id].map(text).find(Boolean)||"Absender nicht erfasst";
const names={"neu":"Neu","in-bearbeitung":"In Bearbeitung","erledigt":"Erledigt"};
// Bezeichnung der Kachelart im ETB-Text (Vorgabe 07.12.2026: nach Art der Einsatzstelle unterscheiden).
const kindNames={incident:"Einsatz",section:"Abschnitt",area:"Freier Bereich"};
const unique=arr=>[...new Set(arr.map(text).filter(Boolean))];
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function incidentLabel(s){
  const prefix=s.card_kind==="incident"?(s.origin==="import"?"E":"M"):"B";
  return prefix+"-"+s.human_id;
}
function keyFor(row,suffix=""){
  return "core:"+createHash("sha256").update(JSON.stringify([row.family,row.entity_id,String(row.revision),suffix])).digest("hex");
}
export function projectCoreEtbEvents(rows,{id,generation}){
  const result=[];
  for(const row of rows){
    const s=row.snapshot,p=row.previous;
    if(!s||s.scenario_id!==id||typeof row.entity_id!=="string")continue;
    const eventTime=new Date(row.recorded_at).toISOString();
    const base={scenarioId:id,generation,eventTime,direction:"intern",address:"",sender:label(row),
      notes:"Quelle: "+({protocol:"Meldestelle",incident:"Einsatzboard",task:"Aufgabenboard"}[row.family]??"Core")+"; erfasst von "+label(row),
      sourceId:row.entity_id};
    if(row.family==="protocol"){
      if(!["lage","lagemeldung","auftrag"].includes(text(s.message_type).toLowerCase())||!text(s.content))continue;
      const direction=s.direction==="both"?"ein":s.direction;
      if(!["ein","aus"].includes(direction))continue;
      const recipients=unique([...(s.recipients||[]).map(r=>r.label),s.details?.ergehtAnText]);
      const address=bounded(direction==="ein"?s.sender:recipients.join(", "),1000);
      if(!address)continue;
      const isCreate=row.action==="create";
      const isChanged=p&&(!equal([p.sender,p.content,p.direction,p.message_type],[s.sender,s.content,s.direction,s.message_type])||
        direction==="aus"&&!equal(unique([...(p.recipients||[]).map(r=>r.label),p.details?.ergehtAnText]),recipients));
      const isDiscard=row.action==="discard";
      if(!isCreate&&!isChanged&&!isDiscard)continue;
      const gz=Number(s.gz);
      if(!Number.isSafeInteger(gz)||gz<1||gz>2147483647)continue;
      result.push({...base,key:keyFor(row),direction,address,sender:direction==="ein"?address:etbActorLabel(label(row),isCreate?[s.details?.meta?.createdByRole]:[]),
        rule:isCreate?(direction==="ein"?"message.in":"message.out"):"message.changed",
        information:isDiscard?bounded(discardText(s.details?.discarded)+": "+bounded(s.content,9000)):bounded((isCreate?(direction==="ein"?"Eingang erfasst: ":"Ausgang erfasst: "):"Meldungsinhalt geändert: ")+bounded(s.content,9500)),
        gz,gzId:row.entity_id});
    }else if(row.family==="incident"){
      const incident={incidentId:row.entity_id,incidentLabel:incidentLabel(s),cardKind:s.card_kind??"incident"};
      const prefix=etbIncidentRulePrefix(s.card_kind),kind=kindNames[prefix];
      if(row.action==="create"){
        result.push({...base,...incident,key:keyFor(row,"created"),rule:prefix+".created",
          information:bounded(kind+" erstellt"+(s.origin==="import"?" (Auto-Import)":"")+" – "+s.title)});
      }
      if(p&&p.column_id!==s.column_id){
        result.push({...base,...incident,key:keyFor(row,"status"),rule:prefix+".status",
          information:bounded("Status gewechselt – "+kind+" – "+s.title+" – "+(names[p.column_id]??p.column_id)+" → "+(names[s.column_id]??s.column_id))});
      }
      if(p){
        const before=new Set(p.assigned_unit_ids||[]),after=new Set(s.assigned_unit_ids||[]);
        for(const [list,other,action] of [[before,after,"Einheit entfernt"],[after,before,"Einheit zugewiesen"]]){
          for(const unit of list)if(!other.has(unit)){
            const saved=s.ever_unit_labels?.[unit]??p.ever_unit_labels?.[unit];
            const unitLabel=[saved?.label,saved?.ort].filter(Boolean).join(" / ")||unit;
            result.push({...base,...incident,key:keyFor(row,action+":"+unit),rule:prefix+".unit",
              information:bounded(action+" – "+kind+" – "+s.title+" – "+unitLabel)});
          }
        }
      }
    }else if(row.family==="task"){
      const created=row.action==="create",complete=p&&p.status!=="Erledigt"&&s.status==="Erledigt";
      if(!created&&!complete)continue;
      result.push({...base,key:keyFor(row),rule:created?"task.created":"task.completed",
        information:bounded([created?"Aufgabe angelegt":"Aufgabe als erledigt gemeldet",s.title,s.responsible_label??s.responsible_id].filter(Boolean).join(" – "))});
    }
  }
  return result.sort((a,b)=>a.eventTime.localeCompare(b.eventTime)||a.key.localeCompare(b.key));
}
// Each history joins to its scoped parent. LAG retains the actual previous
// revision for status/content comparisons, including logical deletions.
// One statement reads all three families from the same PostgreSQL snapshot.
export async function collectCoreEtbEvents(client,scope,startedAt){
  const rows=(await prepared(client,"core-etb-source-history-v12",`WITH histories AS (
    SELECT 'protocol'::text AS family,h.entry_id AS entity_id,h.revision,h.recorded_at,h.action,h.actor_id,h.actor_label,h.snapshot,
      lag(h.snapshot) OVER(PARTITION BY h.entry_id ORDER BY h.revision) AS previous
    FROM public.protocol_history h JOIN public.protocol_entries e ON e.id=h.entry_id WHERE e.scenario_id=$1
    UNION ALL
    SELECT 'incident',h.incident_id,h.revision,h.recorded_at,h.action,h.actor_id,h.actor_label,h.snapshot,
      lag(h.snapshot) OVER(PARTITION BY h.incident_id ORDER BY h.revision)
    FROM public.incident_history h JOIN public.incidents i ON i.id=h.incident_id WHERE i.scenario_id=$1
    UNION ALL
    SELECT 'task',h.task_id,h.revision,h.recorded_at,h.action,h.actor_id,h.actor_label,h.snapshot,
      lag(h.snapshot) OVER(PARTITION BY h.task_id ORDER BY h.revision)
    FROM public.task_history h JOIN public.tasks t ON t.id=h.task_id WHERE t.scenario_id=$1
  )
  SELECT family,entity_id,revision,recorded_at,action,actor_id,actor_label,snapshot,previous
    FROM histories WHERE recorded_at>=$2::timestamptz AND recorded_at<=clock_timestamp() ORDER BY recorded_at,family,entity_id,revision`,[scope.id,startedAt])).rows;
  return projectCoreEtbEvents(rows,scope);
}
