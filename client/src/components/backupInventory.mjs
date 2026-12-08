export const backupTypes={
  core:"Core – Einsatzdaten",files:"Dateien & Anhänge",config:"Config – Einstellungen",geo:"Geo",
  webplaces:"Bestätigte Web-Orte",operational:"Operativpaket",system:"Systempaket",full:"Vollpaket",archive:"Archiv-Paket",
};
// A remote inventory is a historical snapshot. A newer transfer/deletion
// receipt takes precedence, including changes made by the automatic scheduler.
export function isNewerExternalReceipt(receipt,checkedAt){
  const at=Date.parse(receipt?.at),checked=Date.parse(checkedAt);
  return ["completed","deleted"].includes(receipt?.status)&&Number.isFinite(at)&&Number.isFinite(checked)&&at>=checked;
}
export function backupInventory({jobs=[],files=[],packages=[],archives=[],remote=null,remoteCheckedAt=null,manualJob,externalJob}){
  const rows=[
    ...jobs.map(job=>({id:job.id,type:job.target,source:"database",date:job.startedAt,dataAt:job.manifest?.completedAt,bytes:job.manifest?.bytes,
      kind:job.kind,status:job.status,external:job.external,details:job})),
    ...files.map(file=>({id:file.name,type:"files",source:"file",date:file.createdAt,dataAt:file.createdAt,bytes:file.size,
      kind:file.kind,status:"completed",external:file.external,details:file})),
    ...packages.map(pack=>({id:pack.id,type:pack.type,source:"package",date:pack.startedAt,dataAt:pack.manifest?.snapshotWindowEndedAt??pack.completedAt,
      bytes:pack.bytes,kind:"manual",status:pack.status,external:pack.external,details:pack})),
    ...archives.map(archive=>({id:archive.id,type:"archive",source:"archive",date:archive.createdAt,dataAt:archive.createdAt,
      bytes:archive.bytes,kind:"manual",status:"completed",details:archive})),
  ];
  if(manualJob&&manualJob.status!=="completed")rows.push({id:manualJob.id,type:"files",source:"task",date:manualJob.startedAt,kind:"manual",status:manualJob.status});
  if(externalJob&&externalJob.status!=="completed")rows.push({id:externalJob.id,type:"files",source:"task",date:externalJob.startedAt,
    kind:"manual",status:"–",external:externalJob});
  if(remote){
    const remoteType=entry=>entry.target.replace(/^package-/,"");
    const keys=new Map(rows.filter(row=>row.source!=="task").map(row=>[
      row.type+":"+(row.details?.remoteId??row.id),row,
    ]));
    const actual=new Set();
    for(const entry of remote){
      const type=remoteType(entry),key=type+":"+entry.id;
      const local=keys.get(key);
      actual.add(key);
      if(local){
        if(isNewerExternalReceipt(local.external,remoteCheckedAt))continue;
        (local.remoteCopies??=[]).push(entry);
        if(local.external?.status!=="running")local.external={status:"completed"};
      }else rows.push({id:entry.name,type,source:"remote",date:entry.date,dataAt:entry.dataAt,bytes:entry.bytes,
        kind:entry.kind,status:"–",external:{status:"completed"},details:entry});
    }
    for(const [key,row] of keys)if(!actual.has(key)&&row.external?.status==="completed"&&!isNewerExternalReceipt(row.external,remoteCheckedAt))row.external=null;
  }
  return rows;
}
export function filterBackupInventory(rows,{type="",location="",descending=true}={}){
  return rows.filter(row=>(!type||row.type===type)&&
    (location!=="external"||(row.external&&row.external.status!=="deleted"))&&
    (location!=="internal"||row.status!=="–"&&row.status!=="deleted"))
    .sort((a,b)=>(descending?-1:1)*((Date.parse(a.date)||0)-(Date.parse(b.date)||0)));
}
