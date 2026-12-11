// Resolve only against the authenticated request's current catalog.
// Fuzzy or partial matches are suggestions, never automatic mutations.
const norm=v=>String(v??"").normalize("NFKC").trim().toLocaleLowerCase("de-AT").replace(/\s+/g," ");
const entry=(value,...aliases)=>({value,aliases:[value,...aliases].filter(v=>typeof v==="string"&&v.trim())});
const entries=(rows=[],label="title")=>rows.map(r=>entry(r.id,r[label],r.humanId));
function resolve(value,options,field){
  const n=norm(value);
  const hits=options.filter(o=>o.aliases.some(a=>norm(a)===n));
  if(hits.length===1)return {value:hits[0].value};
  const partial=options.filter(o=>n&&o.aliases.some(a=>norm(a).includes(n)));
  const candidates=(hits.length?hits:partial.length?partial:options).slice(0,20);
  return {clarification:{field,choices:candidates.map(o=>({value:o.value,label:o.aliases.slice(1).join(" – ")||o.value}))}};
}
export function resolveAiEntities(input,catalog){
  if(!input||typeof input.action!=="string"||!input.parameters||Object.getPrototypeOf(input.parameters)!==Object.prototype)return {input};
  const {action}=input,p={...input.parameters};
  const cards=entries(catalog.cards),tasks=entries(catalog.tasks),units=entries(catalog.units,"label");
  const groups=[...new Set((catalog.units??[]).map(u=>u.brigade).filter(Boolean))].map(v=>entry(v));
  const types=(catalog.incidentTypes??[]).map(v=>entry(v));
  const roles=(catalog.roles??[]).map(r=>entry(r.id,r.label));
  const specs=[];
  if(action.startsWith("board.")&&action!=="board.create")specs.push(["id",cards]);
  if(action.startsWith("task.")&&action!=="task.create")specs.push(["id",tasks]);
  if(action.startsWith("geo.")&&action!=="geo.store")specs.push(["id",entries(catalog.geoKnowledge,"subject")]);
  if(action.startsWith("memory.")&&action!=="memory.store")specs.push(["id",entries(catalog.knowledge,"subject")]);
  if(action.startsWith("board."))specs.push(["typ",types],["areaCardId",entries((catalog.cards??[]).filter(r=>r.kind==="section"||r.kind==="area"))]);
  if(action==="board.assignVehicle")specs.push(["vehicleId",units]);
  if(action==="board.assignBrigade")specs.push(["groupName",groups]);
  if(action.startsWith("task."))specs.push(["relatedIncidentId",cards]);
  if(action==="etb.create")specs.push(["incidentId",cards]);
  for(const [field,options] of specs){
    if(p[field]==null)continue;
    const r=resolve(p[field],options,field);
    if(r.clarification)return r;
    p[field]=r.value;
  }
  if(action==="protocol.create"&&Array.isArray(p.recipients)){
    const recipients=[];
    for(const value of p.recipients){
      const r=resolve(value,roles,"recipients");
      if(r.clarification)return r;
      recipients.push(r.value);
    }
    p.recipients=[...new Set(recipients)];
  }
  return {input:{...input,parameters:p}};
}
