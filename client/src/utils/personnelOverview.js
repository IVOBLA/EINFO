import {personnelArea} from "../../../server/utils/personnelAreas.mjs";
import {totalsForColumn} from "./sectionResourceTotals.js";

export const PERSONNEL_LABELS=Object.freeze({
  deployed:"Im Einsatz",free:"Frei verfügbar",staging:"Bereitstellungsraum",reserve:"Reserve",unavailable:"Nicht verfügbar",otherArea:"Freier Bereich"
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
  const boardPersons=sumCards(cards);
  const missing=Object.values(sums).reduce((n,s)=>n+s.missing,0);
  return {rows, cards, sums,boardPersons,missing,recorded:boardPersons+sums.free.persons+sums.unavailable.persons};
}

export function longestDeployment(rows){return rows.map(r=>r.deployedSince).filter(Boolean).sort()[0]??null;}
export function formatDeployment(since,now){if(!since)return "–";const minutes=Math.max(0,Math.floor((now-Date.parse(since))/60000));const days=Math.floor(minutes/1440);return (days?days+" T ":"")+String(Math.floor(minutes/60)%24).padStart(2,"0")+":"+String(minutes%60).padStart(2,"0");}
