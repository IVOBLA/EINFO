import {protocolWallTime} from "./operationalProtocolProjection.mjs";
const timestamp=value=>{
  const time=new Date(value).getTime();
  if(!Number.isFinite(time))throw Error("Ungültiger Aufgabenzeitpunkt in Core");
  return time;
};
const number=value=>{
  if(value==null)return null;
  const n=Number(value);
  if(!Number.isSafeInteger(n)||n<1)throw Error("Ungültige GZ in Core");
  return n;
};
export function projectOperationalTaskBoards(rows,roleIds,scenarioId){
  const boards=Object.fromEntries([...new Set(roleIds)].map(role=>[role,{items:[]}]));
  for(const row of rows){
    if(row.scenario_id!==scenarioId||!Object.hasOwn(boards,row.role_id))throw Error("Fremdes Aufgabenboard in Core");
    if(!Number.isSafeInteger(row.revision)||row.revision<0||!["Neu","In Bearbeitung","Erledigt"].includes(row.status))
      throw Error("Ungültige Aufgabe in Core");
    const details=row.details??{};
    const linkedProtocols=(row.linked_protocols??[]).map(p=>({
      nr:String(number(p.gz)),title:p.title??"",information:p.information??"",infoTyp:p.infoTyp??"",
      ...protocolWallTime(p.eventAt),anvon:p.anvon??"",
    }));
    const item={id:row.id,revision:row.revision,title:row.title,type:details.type??details.category??"",
      responsible:row.responsible_label??row.responsible_id??"",desc:row.description,status:row.status,
      dueAt:row.due_at??null,createdAt:timestamp(row.created_at),updatedAt:timestamp(row.changed_at),
      kind:"task",meta:structuredClone(details.meta??{}),clientId:details.clientId??null,
      createdBy:row.creator_label??null,originProtocolNr:number(row.origin_gz),
      relatedIncidentId:row.incident_id??null,incidentTitle:row.incident_title??null,
      linkedProtocolNrs:linkedProtocols.map(p=>p.nr),linkedProtocols,
    };
    boards[row.role_id].items.push(item);
  }
  return boards;
}
