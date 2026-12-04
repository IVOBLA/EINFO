// During the board cutover, never retire or rename a vehicle ID that is
// still referenced by the current workspace, historic assignments or clones.
const norm=value=>String(value??"").trim().toLowerCase();
const fail=message=>Object.assign(Error(message),{status:409});
export function assertUnitCatalogChange(current,next,board,extra,overrides,availability={}){
  const nextIds=new Set(next.map(v=>norm(v.id)));
  const removed=current.filter(v=>!next.some(n=>n.id===v.id));
  const extraIds=new Set(extra.map(v=>norm(v.id)));
  if(next.some(v=>extraIds.has(norm(v.id))))throw fail("Fahrzeug-ID bereits im operativen Bestand vorhanden");
  const cards=Object.values(board?.columns??{}).flatMap(c=>c?.items??[]);
  for(const v of removed){
    const aliases=new Set([norm(v.id),norm(v.label),norm(v.label+" "+v.ort)]);
    const used=cards.some(c=>[...(c?.assignedVehicles??[]),...(c?.everVehicles??[])].some(id=>aliases.has(norm(id)))||
      Object.keys(c?.everVehicleLabels??{}).some(id=>aliases.has(norm(id))));
    const cloned=extra.some(e=>aliases.has(norm(e.cloneOf)));
    if(used||cloned||Object.hasOwn(overrides,v.id)||Object.hasOwn(availability,v.id)||nextIds.has(norm(v.id)))
      throw fail("Fahrzeug "+v.id+" ist noch operativ verknüpft. Entfernung oder ID-Änderung nicht möglich.");
  }
}
