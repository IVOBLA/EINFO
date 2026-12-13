import {personnelArea} from "./personnelAreas.mjs";
const ms=value=>new Date(value).getTime();
const counts=row=>!row.archived_at&&row.column_id!=="erledigt"&&["incident","section"].includes(row.card_kind)&&!personnelArea(row);
export function deploymentDuration(rows,now){
  const cutoff=ms(now)-7*86400000,groups=new Map(),result=new Map();
  for(const row of rows){if(!groups.has(row.unit_id))groups.set(row.unit_id,[]);groups.get(row.unit_id).push(row);}
  for(const [id,list] of groups){
    list.sort((a,b)=>ms(b.assigned_at)-ms(a.assigned_at));
    const active=list[0];
    if(active.released_at!=null||!counts(active))continue;
    let start=ms(active.assigned_at),next=active;
    for(const previous of list.slice(1)){
      if(!counts(previous)||next.direct_from!==previous.incident_id||previous.released_at==null||start-ms(previous.released_at)<0||start-ms(previous.released_at)>60000)break;
      start=ms(previous.assigned_at);next=previous;
    }
    if(active.unavailable_at&&ms(active.unavailable_at)>start)continue;
    result.set(id,{deployedSince:new Date(Math.max(start,cutoff)).toISOString(),deployedSinceTruncated:start<cutoff});
  }
  return result;
}
