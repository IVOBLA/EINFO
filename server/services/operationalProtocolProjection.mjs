// Compatibility read model for the existing Meldestelle, Aufgabenboard,
// business-journal and print clients. Canonical fields come only from SQL
// columns; details cannot replace identity, GZ, revisions or history.
import {isDeepStrictEqual} from "node:util";
import {subjectFromInformation} from "../utils/geschaeftsbuch.mjs";
const format=new Intl.DateTimeFormat("de-AT",{timeZone:"Europe/Vienna",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
const fields=["zu","anmerkungen","rueckmeldung1","ergehtAnText","prioritaet","lagebericht","verantwortliche","otherRecipientConfirmation","msManualLtStbConfirmation","directCommunication","discarded","meta"];
export function protocolWallTime(value){
  const d=new Date(value);
  if(!Number.isFinite(d.getTime()))throw Error("Ungültige Meldungszeit in Core");
  const p=Object.fromEntries(format.formatToParts(d).map(x=>[x.type,x.value]));
  return {datum:p.year+"-"+p.month+"-"+p.day,zeit:p.hour+":"+p.minute};
}
export function projectOperationalProtocolRow(row,context){
  const nr=Number(row.gz),revision=Number(row.revision);
  if(!Number.isSafeInteger(nr)||nr<1||!Number.isSafeInteger(revision)||revision<0||row.scenario_id!==context.scenario_id)
    throw Error("Ungültige Meldungskennung in Core");
  const details=row.details??{};
  const businessContext=details.businessContext?.scenarioId===row.scenario_id?details.businessContext:
    {scenarioId:context.scenario_id,einsatztitel:context.title??null,stab:context.stab??null};
  const extra=Object.fromEntries(fields.filter(k=>Object.hasOwn(details,k)).map(k=>[k,structuredClone(details[k])]));
  return {...extra,id:row.id,nr,revision,...protocolWallTime(row.event_at),
    uebermittlungsart:{kanalNr:row.channel??"",ein:["ein","both"].includes(row.direction),aus:["aus","both"].includes(row.direction),...(row.direction==="intern"?{intern:true}:{})},
    anvon:row.sender,infoTyp:row.message_type??"",information:row.content,
    betreff:details.betreff??subjectFromInformation(row.content),anmerkungen:details.anmerkungen??"",
    ergehtAn:(row.recipients??[]).map(r=>r.label),
    massnahmen:(row.actions??[]).map(a=>({massnahme:a.action,verantwortlich:a.responsibility??"",done:a.status==="done"})),
    createdBy:row.created_by_label,DuMeBest:row.completed_at!=null,
    relatedIncidentId:row.incident_id??null,
    businessContext:structuredClone(businessContext),
  };
}
function diff(before,after){
  return [...new Set([...Object.keys(before),...Object.keys(after)])].filter(key=>key!=="revision"&&!isDeepStrictEqual(before[key],after[key]))
    .map(path=>({path,before:before[path]??null,after:after[path]??null}));
}
export function projectOperationalProtocol(entries,history,prints,context){
  const byId=new Map(entries.map(row=>[row.id,{row,history:[],versions:new Map()}]));
  for(const entry of history){
    const row=byId.get(entry.snapshot?.id);
    if(!row)continue;
    const after=projectOperationalProtocolRow(entry.snapshot,context);
    const before=row.history.at(-1)?.after;
    const action=entry.action==="create"?"create":entry.action==="ms_done"?"ms_done":entry.action==="finalize"?"finalize":entry.action==="ms_manual_ltstb_confirm"?"ms_manual_ltstb_confirm":entry.action==="discard"?"discard":"update";
    const event={ts:new Date(entry.recorded_at).getTime(),action,by:entry.actor_label,after,
      ...(before?{changes:diff(before,after)}:{})};
    row.history.push(event);row.versions.set(Number(entry.revision),after);
  }
  for(const print of prints){
    const row=byId.get(print.entry_id);
    if(!row||!print.success)continue;
    const after=row.versions.get(Number(print.printed_revision));
    if(!after)throw Error("Drucknachweis ohne Meldungsrevision");
    const pages=print.page_count??0;
    row.history.push({ts:new Date(print.printed_at).getTime(),action:({single:"print_single_non_ms",auto:"auto_print",line:"line_print"})[print.print_mode]??"print",
      by:print.actor_label??print.actor_id,recipients:print.recipients,pages,printCount:pages,...(print.file_name?{fileName:print.file_name}:{}),after});
  }
  return entries.map(entry=>{
    const state=byId.get(entry.id);
    const h=state.history.sort((a,b)=>a.ts-b.ts||Number(a.action!=="create")-Number(b.action!=="create"));
    return {...projectOperationalProtocolRow(entry,context),printCount:entry.print_count??0,
      lastBy:h.at(-1)?.by??entry.created_by_label,history:h};
  });
}
