// Public board read contract. Uses only scoped, normalized SQL results; never
// serializes arbitrary details as trusted card fields or falls back to a file.
const names={"neu":"Neu","in-bearbeitung":"In Bearbeitung","erledigt":"Erledigt"};
function timestamp(value){
  if(value==null)return null;
  const ms=new Date(value).getTime();
  if(!Number.isFinite(ms))throw Error("Ungültiger Einsatzzeitpunkt in Core");
  return new Date(ms).toISOString();
}
const text=value=>typeof value==="string"?value:"";
export function projectOperationalCard(row){
  const d=row.details||{},kind=row.card_kind;
  if(!Number.isSafeInteger(row.human_id)||row.human_id<1||
    !["incident","section","area"].includes(kind)||!Object.hasOwn(names,row.column_id))
    throw Error("Ungültige Einsatzstelle in Core");
  return {
    id:row.id,content:row.title,createdAt:timestamp(row.created_at),
    statusSince:timestamp(row.status_since),assignedVehicles:[...row.assigned_unit_ids],
    everVehicles:[...row.ever_unit_ids],everVehicleLabels:row.ever_unit_labels,
    everPersonnel:row.closed_personnel??0,
    humanId:(kind!=="incident"?"B":row.origin==="import"?"E":"M")+"-"+row.human_id,
    ort:text(d.ort),typ:kind==="incident"?text(row.incident_type):"",
    externalId:text(d.externalId),alerted:text(d.alerted),
    latitude:row.latitude,longitude:row.longitude,location:text(d.location??row.address),
    description:row.description,notes:row.notes,timestamp:timestamp(d.timestamp),
    updated:timestamp(d.updated),cardKind:kind,isArea:kind!=="incident",
    areaCardId:row.area_card_id,areaColor:row.area_color??(kind!=="incident"?"#2563eb":null),
    manualPersonnel:row.manual_personnel,createdBy:row.origin==="import"?null:row.creator_label??null,
    revision:row.revision,...(row.archived_at?{archived:true}:{}),
  };
}
export function projectOperationalBoard(rows){
  const columns=Object.fromEntries(Object.entries(names).map(([id,name])=>[id,{name,items:[]}]));
  for(const row of rows){
    const card=projectOperationalCard(row);
    columns[row.column_id].items.push(card);
  }
  return {columns};
}
