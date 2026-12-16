import {createHash,randomUUID} from "node:crypto";
export const SYSTEM_CHECKLIST=Object.freeze({id:"system:checklist",label:"Checkliste",roles:["SYSTEM"]});
export const START_CHECKLIST="__stabsbeginn__";
const fail=(msg,status=400)=>Object.assign(Error(msg),{status});
export function checklistClientId(scope,itemId,series){
  const hash=createHash("sha256").update(JSON.stringify([scope.id,scope.generation])).digest("hex").slice(0,32);
  return `checklist:${hash}:${itemId}:${series}`;
}
export function checklistTask(scope,item,startedAt,defaultDue,series=1,dueAt=null){
  const minutes=item.due_minutes??defaultDue;
  const label=item.incident_type===START_CHECKLIST?"Stabsbeginn":item.incident_type;
  const description=[item.description,`Checkliste: ${label}`,item.repeat_minutes?`wiederkehrend alle ${item.repeat_minutes} min (${series}. Durchgang)`:""].filter(Boolean).join("\n");
  return {roleId:item.role_id,taskId:randomUUID(),input:{
    roleLabel:item.role_id,title:item.title,description,status:"Neu",responsibleId:item.role_id,responsibleLabel:item.role_id,
    dueAt:dueAt??new Date(new Date(startedAt).getTime()+minutes*60000).toISOString(),
    protocolIds:[],details:{type:item.task_type,clientId:checklistClientId(scope,item.id,series),
      meta:{checklist:{itemId:item.id,series,repeatMinutes:item.repeat_minutes??null,stopped:false}}}
  }};
}
export function createOperationalChecklistCommands({domain,repository,getDefaultDueMinutes}){
  async function issue({scope}){
    const state=await domain.lifecycle.read();
    if(!state.active||state.scenario_id!==scope.id||state.generation!==scope.generation)throw fail("Kein aktiver Stab für diese Checkliste",409);
    const entries=await repository.activeFor(state.event_type);
    const minutes=await getDefaultDueMinutes();
    if(!Number.isFinite(minutes)||minutes<0)throw fail("Aufgabenfrist ungültig",503);
    if(!entries.length)return {issued:0};
    const roles=[...new Set(entries.map(i=>i.role_id))];
    return domain.atomic({scope,roleIds:roles},async(tx,current)=>{
      if(!current.active||current.event_type!==state.event_type)throw fail("Einsatzart oder Stabsstatus geändert",409);
      const tasks=entries.map(i=>checklistTask(scope,i,current.started_at,minutes));
      const issued=await tx.tasks.createChecklistBatch({actor:SYSTEM_CHECKLIST,tasks});
      return {issued};
    });
  }
  async function complete({tx,state,scope,roleId,row}){
    const c=row.details?.meta?.checklist;
    if(!state?.active||!c?.repeatMinutes||c.stopped)return 0;
    const item=await repository.activeItem(c.itemId,roleId);
    if(!item?.repeat_minutes)return 0;
    const series=c.series+1;
    if(!Number.isSafeInteger(series)||series<2)throw fail("Ungültige Checklistennummer",409);
    const base=Math.max(Date.parse(row.due_at)||0,Date.now());
    const next=checklistTask(scope,item,base,0,series,new Date(base+item.repeat_minutes*60000).toISOString());
    next.input.incidentId=row.incident_id??null;
    return tx.tasks.createChecklistBatch({actor:SYSTEM_CHECKLIST,tasks:[next]});
  }
  return Object.freeze({issue,complete});
}
