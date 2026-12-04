import {projectOperationalVehicle} from "./operationalResourceProjection.mjs";

// SQL replacement for the single server-side WMS snapshot provider.
// Only already scoped repositories are used, in one consistent snapshot.
export function readOperationalWmsSnapshot(domain){
  return domain.snapshot(async(_state,read)=>{
    if(!read)throw Object.assign(Error("Arbeitsbereich noch nicht eingerichtet"),{status:503});
    const [board,rows]=await Promise.all([read.board(),read.resources.list()]);
    const vehicles=rows.map(projectOperationalVehicle),gpsList=[],overrides={};
    for(const row of rows){
      if(row.latitude==null||row.longitude==null)continue;
      if(row.position_channel==="gps")gpsList.push({realname:row.unit_label+" "+row.organization_label,
        lat:row.latitude,lng:row.longitude});
      else if(row.position_channel==="override")overrides[row.unit_id]={lat:row.latitude,lng:row.longitude,source:row.position_source};
    }
    return {board,vehicles,gpsList,overrides};
  });
}
