export const backupTypes={
  core:"Core – Einsatzdaten",files:"Dateien & Anhänge",config:"Config – Einstellungen",geo:"Geo",
  webplaces:"Bestätigte Web-Orte",operational:"Operativpaket",system:"Systempaket",full:"Vollpaket",archive:"Archiv-Paket",
};
export function backupInventory({jobs=[],files=[],packages=[],archives=[],manualJob,externalJob}){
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
  return rows;
}
export function filterBackupInventory(rows,{type="",location="",descending=true}={}){
  return rows.filter(row=>(!type||row.type===type)&&
    (location!=="external"||(row.external&&row.external.status!=="deleted"))&&
    (location!=="internal"||row.status!=="–"&&row.status!=="deleted"))
    .sort((a,b)=>(descending?-1:1)*((Date.parse(a.date)||0)-(Date.parse(b.date)||0)));
}
