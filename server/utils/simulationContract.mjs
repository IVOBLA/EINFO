// Shared production contract; no dependency on the optional benchmark.
import { normalizeRole, isExterneStelle, isStabsstelle, getAllExterneStellen, getAllStabsstellen } from "./simulationRolePolicy.mjs";

const obj = (properties, required = Object.keys(properties)) => ({type:"object", properties, required, additionalProperties:false});
const str = (maxLength = 4000) => ({type:"string", minLength:1, maxLength});
const arr = (items, maxItems = 100) => ({type:"array", items, maxItems});
const en = (...values) => ({type:"string", enum:values});
const incident = {
  id:str(128), humanId:str(128), content:str(), status:en("open","active","closed"),
  ort:str(), typ:str(128), description:{type:"string",maxLength:4000},
  latitude:{type:"number",minimum:-90,maximum:90},longitude:{type:"number",minimum:-180,maximum:180},
  alerted:arr(str(128)),assignedVehicles:arr(str(128))
};
const protocol = obj({
  information:str(), infoTyp:en("Lagemeldung","Auftrag","Rueckfrage","Rueckmeldung","Info"),
  anvon:str(256),richtung:en("ein","aus"),ergehtAn:arr(str(128)),
  bezugNr:{type:"integer",minimum:1}
},["information","infoTyp","anvon","richtung"]);
const board = obj({
  createIncidentSites:arr(obj(incident,["content","status","ort","typ"])),
  updateIncidentSites:arr(obj({incidentId:str(128),changes:obj({...Object.fromEntries(Object.entries(incident).filter(([k])=>!["id","humanId"].includes(k))),status:en("neu","in-bearbeitung","erledigt")},[])}))
});
const protokoll = obj({create:arr(protocol)});
export function simulationSchema(phase) {
  if (phase==="experimental") return obj({operations:obj({protokoll}),user_effects:arr({oneOf:[
    obj({typ:en("resource_reservation"),ressource:en("pumpen","bagger","sandsack_fueller"),deltaReserviert:{type:"number",minimum:-5,maximum:5},dauerTicks:{type:"integer",minimum:1,maximum:24},begruendung:str(120),sourceTaskId:str(128)}),
    obj({typ:en("risk_modifier"),domain:str(128),delta:{type:"number",minimum:-0.1,maximum:0.1},dauerTicks:{type:"integer",minimum:1,maximum:24},begruendung:str(120),sourceTaskId:str(128)}),
    obj({typ:en("info_gain"),thema:str(80),reliability:en("low","med","high"),dauerTicks:{type:"integer",minimum:1,maximum:24},begruendung:str(120),sourceTaskId:str(128)})
  ]},20)},["operations"]);
  if (phase==="start") return obj({
    operations:obj({board:obj({createIncidentSites:board.properties.createIncidentSites},["createIncidentSites"]),protokoll}),
    analysis:{type:"string",maxLength:400},meta:obj({historySummary:{type:"string"},historyState:{type:"object"}},[])
  },["operations"]);
  if (phase==="operations") return obj({operations:obj({board,protokoll})});
  throw new Error("Unbekannte Simulationsphase");
}
// Output format handed to the model: narrower than the check above, so that it
// cannot produce what ESAS refuses or ignores. Senders are external bodies and
// staff roles that are not occupied; incident fields without effect are left out.
const withoutEffect=["id","humanId","alerted","assignedVehicles"];
export function simulationFormat(phase,{activeRoles=[]}={}){
  const format=JSON.parse(JSON.stringify(simulationSchema(phase))),operations=format.properties.operations.properties;
  const active=new Set(activeRoles.map(normalizeRole)),bodies=[...getAllExterneStellen(),...getAllStabsstellen()];
  const message=operations.protokoll.properties.create.items.properties;
  message.anvon={type:"string",enum:bodies.filter(role=>!active.has(role))};
  message.ergehtAn.items={type:"string",enum:bodies};
  const board=operations.board?.properties;
  for(const fields of [board?.createIncidentSites.items.properties,board?.updateIncidentSites?.items.properties.changes.properties])
    if(fields)for(const name of withoutEffect)delete fields[name];
  return format;
}
function check(schema,value,path) {
  if(schema.oneOf)return schema.oneOf.filter(item=>!check(item,value,path)).length===1?null:`${path}: Unzulässige Variante`;
  const fail=reason=>`${path}: ${reason}`;
  if(schema.type==="object"){
    if(!value||typeof value!=="object"||Array.isArray(value))return fail("Objekt erforderlich");
    for(const key of schema.required||[])if(!Object.hasOwn(value,key))return fail(`Pflichtfeld ${key} fehlt`);
    for(const [key,item] of Object.entries(value)){
      if(!Object.hasOwn(schema.properties||{},key)){if(schema.additionalProperties===false)return fail(`Unzulässiges Feld ${key}`);continue;}
      const error=check(schema.properties[key],item,`${path}.${key}`);if(error)return error;
    }
  }else if(schema.type==="array"){
    if(!Array.isArray(value)||value.length>schema.maxItems)return fail("Ungültiges Array");
    for(let i=0;i<value.length;i++){const error=check(schema.items,value[i],`${path}[${i}]`);if(error)return error;}
  }else if(schema.type==="string"){
    if(typeof value!=="string"||value.length<(schema.minLength??0)||value.length>(schema.maxLength??Infinity)||schema.enum&&!schema.enum.includes(value))return fail("Ungültiger Text");
  }else if(schema.type==="number"||schema.type==="integer"){
    if(!Number.isFinite(value)||schema.type==="integer"&&!Number.isSafeInteger(value)||value<(schema.minimum??-Infinity)||value>(schema.maximum??Infinity))return fail("Ungültige Zahl");
  }
  return null;
}
export function validateSimulationResponse(raw,phase,{activeRoles=[],incidentIds,protocolNumbers,taskIds}={}){
  let parsed;
  try { parsed=JSON.parse(raw); } catch { return {valid:false,error:"Antwort ist kein vollständiges JSON"}; }
  const error=check(simulationSchema(phase),parsed,"$");
  if(error)return {valid:false,error};
  const active=new Set(activeRoles.map(normalizeRole));
  for(const entry of parsed.operations.protokoll.create){
    const sender=normalizeRole(entry.anvon.replace(/^Von:\s*/i,""));
    if(active.has(sender)||!(entry.richtung==="ein"?isExterneStelle(sender)||isStabsstelle(sender):isStabsstelle(sender)))
      return {valid:false,error:"Unzulässige Absenderrolle"};
    if(entry.bezugNr!==undefined&&protocolNumbers&&!protocolNumbers.has(entry.bezugNr))return {valid:false,error:"Unbekannte Bezugsnummer"};
  }
  for(const update of parsed.operations.board?.updateIncidentSites||[]){
    if(active.has("S2")||!Object.keys(update.changes).length||incidentIds&&!incidentIds.has(update.incidentId))return {valid:false,error:"Unzulässige Einsatzstellenänderung"};
  }
  for(const effect of parsed.user_effects||[]){
    if(!taskIds?.has(effect.sourceTaskId))return {valid:false,error:"Effekt ohne zulässigen Aufgabenbezug"};
  }
  return {valid:true,parsed};
}
