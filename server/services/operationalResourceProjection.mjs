const iso=value=>value==null?null:new Date(value).toISOString();
export function projectOperationalVehicle(row){
  const available=row.effective_available??true;
  const untils=[row.unit_available===false?iso(row.unavailable_until):null,row.group_available===false?iso(row.group_unavailable_until):null].filter(Boolean).sort();
  return {id:row.unit_id,label:row.unit_label,ort:row.organization_label,mannschaft:row.crew??null,
    ...(Object.hasOwn(row,"deployedSince")?{deployedSince:row.deployedSince,deployedSinceTruncated:row.deployedSinceTruncated??false}:{}),
    available,groupAvailable:row.group_available??true,unavailableUntil:available?null:untils.at(-1)??null,
    ...(!available&&(row.unavailable_reason||row.group_unavailable_reason)?{unavailableReason:[...new Set([row.unit_available===false?row.unavailable_reason:null,row.group_available===false?row.group_unavailable_reason:null].filter(Boolean))].join(" · ")||null,groupUnavailableReason:row.group_available===false?row.group_unavailable_reason??null:null}:{}),
    ...(row.clone_of?{cloneOf:row.clone_of,isClone:true,clone:"clone"}:{}),
    ...(row.latitude!=null&&row.longitude!=null?{latitude:row.latitude,longitude:row.longitude,source:row.position_channel==="gps"?"gps":row.position_source}:{}),
  };
}
export function projectOperationalResources(units,groups){
  const vehicles=units.map(projectOperationalVehicle);
  const availability=Object.fromEntries(groups.filter(g=>!g.available).map(g=>[g.organization_label,
    g.unavailable_reason?{available:false,until:iso(g.unavailable_until),reason:g.unavailable_reason}:g.unavailable_until==null?false:{available:false,until:iso(g.unavailable_until)}]));
  return {vehicles,availability,alerted:Object.fromEntries(groups.map(g=>[g.organization_label,g.alerted]))};
}
