import {personnelArea} from "./personnelAreas.mjs";
const ms=value=>new Date(value).getTime();
const tactical=row=>["incident","section"].includes(row.card_kind)&&!personnelArea(row);
const counts=row=>!row.archived_at&&row.column_id!=="erledigt"&&tactical(row);
// An already released tactical assignment cannot be invalidated by a later closure.
const historicalCounts=row=>row.released_at!=null&&tactical(row);
export function availabilityRestart(events,now){
  const end=ms(now);let blocked=false,until=Infinity,restart=null;
  const resume=t=>{restart=t;blocked=false;until=Infinity;};
  for(const event of [...events].sort((a,b)=>ms(a.recorded_at)-ms(b.recorded_at))){
    const at=ms(event.recorded_at);if(at>end)break;
    if(blocked&&until<=at)resume(until);
    if(event.snapshot.available===false){blocked=true;until=event.snapshot.unavailable_until?Math.max(at,ms(event.snapshot.unavailable_until)):Infinity;}
    else if(event.snapshot.available===true&&blocked)resume(at);
  }
  if(blocked&&until<=end)resume(until);
  return {blocked,restart};
}
export function deploymentDuration(rows,now){
  const cutoff=ms(now)-7*86400000,groups=new Map(),result=new Map();
  for(const row of rows){if(!groups.has(row.unit_id))groups.set(row.unit_id,[]);groups.get(row.unit_id).push(row);}
  for(const [id,list] of groups){
    list.sort((a,b)=>ms(b.assigned_at)-ms(a.assigned_at));
    const active=list[0];
    if(active.released_at!=null||!counts(active))continue;
    let start=ms(active.assigned_at),next=active;
    for(const previous of list.slice(1)){
      if(!historicalCounts(previous)||next.direct_from!==previous.incident_id||previous.released_at==null||start-ms(previous.released_at)<0||start-ms(previous.released_at)>60000)break;
      start=ms(previous.assigned_at);next=previous;
    }
    const availability=availabilityRestart(active.availability_events??[],now);
    if(availability.blocked)continue;
    if(availability.restart!=null)start=Math.max(start,availability.restart);
    result.set(id,{deployedSince:new Date(Math.max(start,cutoff)).toISOString(),deployedSinceTruncated:start<cutoff});
  }
  return result;
}
