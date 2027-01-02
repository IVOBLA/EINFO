// Beschriftung und Reihung der Anmeldezahlen. Der Anmeldeschirm ist ohne Anmeldung erreichbar:
// Der Benutzername (Anmeldename) verlässt den Server deshalb nie.
const gleich=(a,b)=>a.localeCompare(b,"de",{sensitivity:"base"})===0;
function label({username,displayName,roles}){
  const stelle=(roles??[]).join(", "),name=String(displayName??"").trim();
  if(!name||gleich(name,String(username??"")))return stelle||"Ohne Rolle";
  const wort=new RegExp(`(^|[^\\p{L}\\p{N}])(${(roles??[]).map(r=>r.replace(/[.*+?^${}()|[\]\\]/g,"\\$&")).join("|")})($|[^\\p{L}\\p{N}])`,"iu");
  return !stelle||wort.test(name)?name:`${stelle} – ${name}`;
}
/** Gleich beschriftete Konten zählen zusammen, nie angemeldete fehlen. */
export function loginStats(rows){
  const summe=new Map();
  for(const row of rows){
    if(!(row.count>0))continue;
    const text=label(row);
    summe.set(text,(summe.get(text)??0)+row.count);
  }
  return [...summe].map(([name,count])=>({label:name,count})).sort((a,b)=>b.count-a.count||a.label.localeCompare(b.label,"de",{numeric:true}));
}
