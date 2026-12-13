const fail=(message,status=400)=>Object.assign(Error(message),{status});
export const isCrewOnly=unit=>String(unit.unit_label).trim().toLocaleLowerCase("de-AT")==="mannschaft";

// Deterministic equal deductions, capped by each vehicle's standard strength.
export function planBrigadeCrew(units,total,expectedTotal){
  if(!Number.isSafeInteger(total)||total<0||total>2147483647||!Number.isSafeInteger(expectedTotal)||expectedTotal<0)throw fail("Mannschaftsstärke ungültig");
  if(!units.length)throw fail("Feuerwehr nicht gefunden",404);
  if(units.some(u=>u.incident_id!=null))throw fail("Eine Einheit der Feuerwehr ist bereits einer Kachel zugeordnet",409);
  const members=units.filter(u=>u.origin!=="clone");
  if(members.some(u=>!Number.isInteger(u.crew)||u.crew<0))throw fail("Mannschaftsstärke einzelner Einheiten fehlt",409);
  if(members.reduce((n,u)=>n+u.crew,0)!==expectedTotal)throw fail("Mannschaftsstärke wurde bereits geändert",409);
  const vehicles=members.filter(u=>!isCrewOnly(u)).sort((a,b)=>a.unit_id.localeCompare(b.unit_id));
  const extra=members.filter(isCrewOnly).sort((a,b)=>a.unit_id.localeCompare(b.unit_id));
  const standard=vehicles.map(u=>u.crew_standard??u.crew);
  const baseline=standard.reduce((n,x)=>n+x,0);
  let deduction=Math.max(0,baseline-total);
  // Binary search the common reduction; distribute the remaining persons stably.
  let lo=0,hi=Math.max(0,...standard);
  while(lo<hi){const mid=Math.ceil((lo+hi)/2);if(standard.reduce((n,x)=>n+Math.min(x,mid),0)<=deduction)lo=mid;else hi=mid-1;}
  const values=standard.map(x=>Math.max(0,x-lo));
  deduction-=standard.reduce((n,x)=>n+Math.min(x,lo),0);
  for(let i=0;i<values.length&&deduction>0;i++)if(values[i]>0){values[i]--;deduction--;}
  const surplus=Math.max(0,total-baseline);
  const changes=vehicles.map((u,i)=>({unit_id:u.unit_id,crew:values[i],crew_standard:values[i]<standard[i]?standard[i]:null}));
  extra.forEach((u,i)=>{const crew=i===0?surplus:0,original=u.crew_standard??u.crew;changes.push({unit_id:u.unit_id,crew,crew_standard:u.origin==="template"&&crew!==original?original:null});});
  return {changes:changes.filter(c=>{const u=members.find(u=>u.unit_id===c.unit_id);return c.crew!==u.crew||c.crew_standard!==(u.crew_standard??null);}),create:extra.length===0?surplus:0};
}
