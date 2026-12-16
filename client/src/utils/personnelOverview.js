import {personnelArea,personnelAssignmentTarget} from "../../../server/utils/personnelAreas.mjs";
import {sectionResourceTotals,totalsForColumn} from "./sectionResourceTotals.js";

export const PERSONNEL_LABELS=Object.freeze({
  deployed:"Im Einsatz",free:"Frei verfügbar",staging:"Bereitstellungsraum",reserve:"Reserve",unavailable:"Nicht verfügbar",otherArea:"Sonstige"
});
export function personnelOverview(board,vehicles,cloneIds,groupAvailability=new Map()){
  const cards=Object.entries(board?.columns??{}).flatMap(([colId,col])=>
    colId==="erledigt"?[]:(col.items??[]).filter(c=>c&&!c.archived).map(card=>({card,colId})));
  const byId=new Map(cards.map(e=>[String(e.card.id),e.card]));
  const assignments=new Map();
  for(const {card} of cards)for(const id of card.assignedVehicles??[])assignments.set(String(id),card);
  const rows=vehicles.filter(v=>v&&!cloneIds.has(String(v.id))).map(vehicle=>{
    const card=assignments.get(String(vehicle.id))??null;
    const groupAvailable=groupAvailability.get(vehicle.ort)??vehicle.groupAvailable!==false;
    const available=vehicle.available!==false&&groupAvailable;
    const state=card?(personnelArea(card)??(card.cardKind==="area"?"otherArea":"deployed")):available?"free":"unavailable";
    const section=card&&(card.cardKind==="section"||(card.cardKind==null&&card.isArea))?card:byId.get(String(card?.areaCardId))??null;
    return {vehicle,card,section,available,groupAvailable,state,deployedSince:vehicle.deployedSince??null};
  });
  const sums=Object.fromEntries(Object.keys(PERSONNEL_LABELS).map(key=>[key,{units:0,persons:0,unitPersons:0,missing:0,availableUnits:0,availablePersons:0}]));
  for(const row of rows){
    const sum=sums[row.state];sum.units++;
    if(row.available){sum.availableUnits++;if(Number.isFinite(row.vehicle.mannschaft))sum.availablePersons+=row.vehicle.mannschaft;}
    if(Number.isFinite(row.vehicle.mannschaft))sum.unitPersons+=row.vehicle.mannschaft;
    else sum.missing++;
  }
  // Existing board rules: active direct sums, not the sum of section headings.
  const vehiclesById=new Map(vehicles.map(v=>[v.id,v]));
  const sumCards=selected=>["neu","in-bearbeitung"].reduce((n,colId)=>n+totalsForColumn(
    {columns:{[colId]:{items:selected.filter(e=>e.colId===colId).map(e=>e.card)}}},colId,vehiclesById,cloneIds).persons,0);
  const cardState=card=>personnelArea(card)??(card.cardKind==="area"?"otherArea":"deployed");
  for(const key of Object.keys(sums)){
    sums[key].persons=key==="free"||key==="unavailable"?sums[key].unitPersons:sumCards(cards.filter(({card})=>cardState(card)===key));
  }
  // Miniature area targets use the same direct/section totals as the board.
  const sectionTotals=sectionResourceTotals(board,vehiclesById,cloneIds);
  const areaTotals=new Map();
  for(const {card,colId} of cards){
    if(!personnelAssignmentTarget(card))continue;
    const id=String(card.id),sectionTotal=sectionTotals.get(id);
    if(sectionTotal)areaTotals.set(id,{vehicles:sectionTotal.vehicles,persons:sectionTotal.persons});
    else{
      const direct=totalsForColumn({columns:{[colId]:{items:[card]}}},colId,vehiclesById,cloneIds);
      areaTotals.set(id,{vehicles:direct.units,persons:direct.persons});
    }
  }
  const boardPersons=sumCards(cards);
  const missing=Object.values(sums).reduce((n,s)=>n+s.missing,0);
  return {rows, cards, sums,areaTotals,boardPersons,missing,recorded:boardPersons+sums.free.persons+sums.unavailable.persons};
}

export function longestDeployment(rows){return rows.map(r=>r.deployedSince).filter(Boolean).sort()[0]??null;}
export function formatDeployment(since,now){if(!since)return "–";const minutes=Math.max(0,Math.floor((now-Date.parse(since))/60000));const days=Math.floor(minutes/1440);return (days?days+" T ":"")+String(Math.floor(minutes/60)%24).padStart(2,"0")+":"+String(minutes%60).padStart(2,"0");}

// Unknown values always sort last, including descending sorts.
const timeValue=value=>value&&Number.isFinite(Date.parse(value))?Date.parse(value):null;
const textValue=value=>value==null||value===""?null:String(value);
export function comparePersonnelValues(a,b,direction="asc"){
  if(a==null||b==null)return a==null?(b==null?0:1):-1;
  const cmp=typeof a==="number"&&typeof b==="number"?a-b:String(a).localeCompare(String(b),"de-AT",{numeric:true,sensitivity:"base"});
  return direction==="desc"?-cmp:cmp;
}
export function personnelSortValue(row,key){
  const v=row.vehicle;
  switch(key){
    case "brigade":return textValue(v.ort);
    case "crew":return Number.isFinite(v.mannschaft)?v.mannschaft:null;
    case "assignment":return textValue(row.card?.content);
    case "status":return PERSONNEL_LABELS[row.state]??null;
    case "available":return !row.available?timeValue(v.unavailableUntil):null;
    case "duration":{const t=timeValue(row.deployedSince);return t===null?null:-t;}
    case "units":return textValue(v.label??v.id);
    default:return null;
  }
}
export function personnelGroupSortValue(name,rows,key,unitCount=rows.length){
  if(key==="brigade")return name;
  if(key==="units")return unitCount;
  if(key==="crew"){const known=rows.map(r=>r.vehicle.mannschaft).filter(Number.isFinite);return known.length?known.reduce((a,b)=>a+b,0):null;}
  const values=rows.map(r=>personnelSortValue(r,key)).filter(v=>v!=null).sort((a,b)=>comparePersonnelValues(a,b));
  if(!values.length)return null;
  if(key==="duration")return values.at(-1); // longest operational phase
  if(key==="available")return values[0]; // earliest known release
  return [...new Set(values)].join(" · ");
}
export function durationTone(since,now,thresholds={warningMinutes:240,criticalMinutes:480}){
  const start=timeValue(since);if(start===null)return "none";
  const minutes=Math.max(0,Math.floor((now-start)/60000));
  return minutes>=thresholds.criticalMinutes?"critical":minutes>=thresholds.warningMinutes?"warning":"normal";
}
