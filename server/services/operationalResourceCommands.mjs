// HTTP resource commands; scope, actor and selected catalog values are
// supplied by the authorized caller, never by the submitted JSON body.
import {randomUUID} from "node:crypto";
import {projectOperationalVehicle} from "./operationalResourceProjection.mjs";
import {normalizeAvailabilityReason} from "../utils/availabilityReason.mjs";
const fail=(message,status=400)=>Object.assign(Error(message),{status});
function availability(payload,now){
  const available=payload.available!==false;
  const value=payload.until??payload.untilMs??payload.untilTimestamp;
  const ms=value==null||value===""?NaN:Number.isFinite(Number(value))?Number(value):Date.parse(value);
  return {available,reason:normalizeAvailabilityReason(available,payload.reason),until:!available&&Number.isFinite(ms)&&ms>now?new Date(ms).toISOString():null};
}
export function createOperationalResourceCommands({domain,clock=Date.now}){
  async function createExtra({scope,actor,payload={},cloneSourceId=null}){
    const label=typeof payload.label==="string"?payload.label.trim():"";
    const organization=typeof payload.ort==="string"?payload.ort.trim():"";
    const crew=Number(payload.mannschaft??0);
    if(!label||!organization||!Number.isSafeInteger(crew)||crew<0)throw fail("Einheit ungültig");
    return domain.atomic({scope,board:true},async tx=>{
      const {unit}=await tx.units.register({actor,unitId:"X"+randomUUID(),input:{label,organization,crew,status:"available",
        origin:cloneSourceId?"clone":"extra",cloneOf:cloneSourceId}});
      return {ok:true,vehicle:projectOperationalVehicle(unit)};
    });
  }
  async function unitAvailability({scope,actor,unitId,payload={}}){
    const change=availability(payload,clock());
    return domain.atomic({scope,board:true},async tx=>{
      await tx.resources.setUnitAvailability({unitId,actor,...change});
      return {ok:true,id:unitId,...change};
    });
  }
  async function brigadeCrew({scope,actor,organization,payload={}}){
    if(!actor.roles?.includes("S1"))throw fail("Nur S1 darf die Mannschaftsstärke ändern",403);
    return domain.atomic({scope,board:true},tx=>tx.resources.setBrigadeCrew({organization,actor,total:payload.total,expectedTotal:payload.expectedTotal}));
  }
  async function groupAvailability({scope,actor,organization,payload={}}){
    const change=availability(payload,clock());
    return domain.atomic({scope,board:true},async tx=>{
      await tx.resources.setGroupStatus({organization,actor,...change});
      return {ok:true,name:organization,...change};
    });
  }
  async function position({scope,actor,unitId,payload={},clear=false}){
    const lat=clear?null:payload.lat==null?NaN:Number(payload.lat);
    const lon=clear?null:payload.lng==null?NaN:Number(payload.lng);
    if(!clear&&(!Number.isFinite(lat)||!Number.isFinite(lon)))throw fail("lat/lng erforderlich");
    return domain.atomic({scope,board:true},async tx=>{
      await tx.resources.recordPosition({unitId,actor,channel:"override",recordedAt:new Date(clock()),lat,lon,
        source:clear?"clear":"manual",incidentId:clear?null:payload.incidentId??null});
      return {ok:true};
    });
  }
  return Object.freeze({createExtra,unitAvailability,brigadeCrew,groupAvailability,position});
}
