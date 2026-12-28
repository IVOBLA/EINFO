// Drehbuch eines Übungsszenarios (Vorgabe 28.12.2026): Einsatzstellen, Gefahren, Fristen, Vorräte und Auskünfte stehen
// vollständig im Szenario. Reine Prüfung ohne Datenbank; Adminpanel, Import und Simulation verwenden dieselbe.
import {checkSchema,MAX_EINSATZSTELLEN} from "./simulationContract.mjs";
import {isExterneStelle,STABSSTELLEN} from "./simulationRolePolicy.mjs";

const obj=(properties,required=Object.keys(properties))=>({type:"object",properties,required,additionalProperties:false});
const str=(maxLength=2000)=>({type:"string",minLength:1,maxLength});
const arr=(items,maxItems=100)=>({type:"array",items,maxItems});
const int=(minimum,maximum=100000)=>({type:"integer",minimum,maximum});
const rolle={type:"string",enum:[...STABSSTELLEN]};
const id=str(60);
const meldung=obj({von:str(20),an:arr(rolle,8),typ:{type:"string",enum:["Lagemeldung","Info","Auftrag"]},text:str()});
const woerter=arr(arr(str(60),30),6);
export const SCRIPT_SCHEMA=obj({
  version:{type:"integer",minimum:1,maximum:1},
  orte:arr(obj({id,name:str(200),auch:arr(str(100),20)})),
  einsatzstellen:arr(obj({id,titel:str(200),typ:str(100),ort:str(200),beschreibung:str(),latitude:{type:"number",minimum:-90,maximum:90},longitude:{type:"number",minimum:-180,maximum:180},erledigt_nach_min:int(1)},
    ["id","titel","typ","ort","beschreibung"]),MAX_EINSATZSTELLEN),
  start:obj({einsatzstellen:arr(id),meldungen:arr(meldung)}),
  ereignisse:arr(obj({id,nach_min:int(0),meldung,einsatzstellen:arr(id)},["id","nach_min"])),
  gefahren:arr(obj({
    id,titel:str(200),start_min:int(0),meldung,
    massnahmen:arr(obj({id,beschreibung:str(400),zustaendig:rolle,frist_min:int(1),wirkt_nach_min:int(0),
      ressource:id,menge_min:int(1),ort:id,stichwoerter:woerter,stelle:str(20),bestaetigung:str(),
      einheiten:obj({einsatzstelle:id,anzahl:int(1,50)}),auftrag:str()},
      ["id","beschreibung","zustaendig","frist_min","wirkt_nach_min","auftrag"]),10),
    eskalation:arr(obj({nach_min:int(1),meldung,einsatzstellen:arr(id)}),10),
    entspannung:meldung
  }),20),
  ressourcen:arr(obj({id,bezeichnung:str(100),einheit:str(40),stelle:str(20),menge:int(0),eintreffen_min:int(0,1440),stichwoerter:woerter,
    antworten:obj({voll:str(),teil:str(),leer:str(),eingetroffen:str()})}),50),
  auskuenfte:arr(obj({id,beschreibung:str(400),stelle:str(20),stichwoerter:woerter,
    antworten:arr(obj({wenn:obj({ab_min:int(0),gefahr:id,stufe_ab:int(1,10),entspannt:{type:"boolean"}},[]),text:str()},["text"]),20)}),50),
  rueckfragen:obj({ort:str(),menge:str()}),
  unbekannt:obj({stelle:str(20),text:str()})
});
const platzhalter={voll:["menge","einheit","ort","minuten"],teil:["menge","verfuegbar","einheit","ort","minuten"],leer:["menge","einheit","ort"],eingetroffen:["menge","einheit","ort"],frage:["bezeichnung"]};

/** @returns {string[]} alle Fehler mit genauem Pfad; leer = gültig */
export function scriptErrors(script,{durationMinutes=null}={}){
  const schema=checkSchema(SCRIPT_SCHEMA,script,"drehbuch");
  if(schema)return [schema];
  const errors=[],add=(path,text)=>errors.push(`drehbuch.${path}: ${text}`);
  const unique=(list,path)=>{const seen=new Set();list.forEach((e,i)=>{if(seen.has(e.id))add(`${path}[${i}].id`,`„${e.id}“ ist doppelt`);seen.add(e.id);});return seen;};
  const orte=unique(script.orte,"orte"),stellen=unique(script.einsatzstellen,"einsatzstellen"),gefahren=unique(script.gefahren,"gefahren"),
    vorraete=unique(script.ressourcen,"ressourcen");
  unique(script.auskuenfte,"auskuenfte");unique(script.ereignisse,"ereignisse");
  for(const o of orte)if(["","anderer"].includes(o))add("orte",`„${o}“ ist reserviert`);
  const extern=(v,path)=>{if(!isExterneStelle(v))add(path,`„${v}“ ist keine bekannte externe Stelle`);};
  const ref=(set,v,path,was)=>{if(!set.has(v))add(path,`${was} „${v}“ gibt es nicht`);};
  const msg=(m,path)=>{extern(m.von,path+".von");if(!m.an.length)add(path+".an","mindestens ein Empfänger");if(/\{\{/.test(m.text))add(path+".text","Platzhalter sind hier nicht erlaubt");};
  const tokens=(text,allowed,path)=>{for(const [,t] of text.matchAll(/\{\{(.*?)\}\}/g))if(!allowed.includes(t))add(path,`unbekannter Platzhalter {{${t}}}`);};
  const words=(list,path)=>{if(!list.length||list.some(g=>!g.length))add(path,"jede Gruppe braucht mindestens ein Stichwort");};
  const used=new Map();
  const place=(ids,path)=>ids.forEach((v,i)=>{ref(stellen,v,`${path}[${i}]`,"Einsatzstelle");if(used.has(v))add(`${path}[${i}]`,`Einsatzstelle „${v}“ wird schon in ${used.get(v)} angelegt`);used.set(v,path);});
  script.einsatzstellen.forEach((e,i)=>{if((e.latitude===undefined)!==(e.longitude===undefined))add(`einsatzstellen[${i}]`,"latitude und longitude nur gemeinsam");});
  place(script.start.einsatzstellen,"start.einsatzstellen");script.start.meldungen.forEach((m,i)=>msg(m,`start.meldungen[${i}]`));
  script.ereignisse.forEach((e,i)=>{const p=`ereignisse[${i}]`;if(!e.meldung&&!e.einsatzstellen?.length)add(p,"Meldung oder Einsatzstelle erforderlich");if(e.meldung)msg(e.meldung,p+".meldung");place(e.einsatzstellen??[],p+".einsatzstellen");});
  const measures=new Set();
  script.gefahren.forEach((g,i)=>{
    const p=`gefahren[${i}]`;msg(g.meldung,p+".meldung");msg(g.entspannung,p+".entspannung");
    if(!g.massnahmen.length)add(p+".massnahmen","mindestens eine Maßnahme");if(!g.eskalation.length)add(p+".eskalation","mindestens eine Stufe");
    g.eskalation.forEach((s,k)=>{msg(s.meldung,`${p}.eskalation[${k}].meldung`);place(s.einsatzstellen,`${p}.eskalation[${k}].einsatzstellen`);
      if(k&&s.nach_min<=g.eskalation[k-1].nach_min)add(`${p}.eskalation[${k}].nach_min`,"muss nach der vorigen Stufe liegen");
      if(durationMinutes&&g.start_min+s.nach_min>=durationMinutes)add(`${p}.eskalation[${k}].nach_min`,"liegt nach dem Ende der Übung");});
    g.massnahmen.forEach((m,k)=>{
      const q=`${p}.massnahmen[${k}]`;
      if(measures.has(m.id))add(q+".id",`„${m.id}“ ist doppelt`);measures.add(m.id);
      const arten=["ressource","stichwoerter","einheiten"].filter(a=>m[a]!==undefined);
      if(arten.length!==1)add(q,"genau eines von ressource, stichwoerter oder einheiten");
      if(m.frist_min>=(g.eskalation[0]?.nach_min??Infinity))add(q+".frist_min","muss vor der ersten Eskalation liegen");
      if(m.ort!==undefined)ref(orte,m.ort,q+".ort","Ort");
      if(m.ressource!==undefined){
        ref(vorraete,m.ressource,q+".ressource","Ressource");
        if(m.ort===undefined||m.menge_min===undefined)add(q,"bei ressource sind ort und menge_min Pflicht");
        const r=script.ressourcen.find(x=>x.id===m.ressource);if(r&&m.menge_min>r.menge)add(q+".menge_min",`Vorrat hat nur ${r.menge}`);
      }else if(m.menge_min!==undefined)add(q+".menge_min","nur bei ressource");
      if(m.stichwoerter!==undefined){words(m.stichwoerter,q+".stichwoerter");if(!m.stelle||!m.bestaetigung)add(q,"bei stichwoerter sind stelle und bestaetigung Pflicht");else extern(m.stelle,q+".stelle");}
      if(m.einheiten)ref(stellen,m.einheiten.einsatzstelle,q+".einheiten.einsatzstelle","Einsatzstelle");
    });
  });
  // Reicht der Vorrat für alle Gefahren zusammen? Sonst wäre die Übung nicht lösbar.
  for(const [i,r] of script.ressourcen.entries()){
    const p=`ressourcen[${i}]`,need=script.gefahren.flatMap(g=>g.massnahmen).filter(m=>m.ressource===r.id).reduce((n,m)=>n+(m.menge_min??0),0);
    if(need>r.menge)add(p+".menge",`reicht nicht: alle Gefahren zusammen brauchen ${need}`);
    extern(r.stelle,p+".stelle");words(r.stichwoerter,p+".stichwoerter");for(const [k,t] of Object.entries(r.antworten))tokens(t,platzhalter[k],`${p}.antworten.${k}`);
  }
  script.auskuenfte.forEach((a,i)=>{
    const p=`auskuenfte[${i}]`;extern(a.stelle,p+".stelle");words(a.stichwoerter,p+".stichwoerter");
    if(!a.antworten.length||a.antworten.at(-1).wenn)add(p+".antworten","die letzte Antwort muss ohne „wenn“ gelten");
    a.antworten.forEach((x,k)=>{tokens(x.text,[],`${p}.antworten[${k}].text`);if(k<a.antworten.length-1&&!x.wenn)add(`${p}.antworten[${k}]`,"nur die letzte Antwort darf ohne „wenn“ sein");
      if(x.wenn?.gefahr!==undefined)ref(gefahren,x.wenn.gefahr,`${p}.antworten[${k}].wenn.gefahr`,"Gefahr");
      if((x.wenn?.stufe_ab!==undefined||x.wenn?.entspannt!==undefined)&&x.wenn.gefahr===undefined)add(`${p}.antworten[${k}].wenn`,"stufe_ab und entspannt brauchen gefahr");});
  });
  for(const k of ["ort","menge"])tokens(script.rueckfragen[k],platzhalter.frage,"rueckfragen."+k);
  extern(script.unbekannt.stelle,"unbekannt.stelle");tokens(script.unbekannt.text,[],"unbekannt.text");
  script.einsatzstellen.forEach((e,i)=>{if(!used.has(e.id))add(`einsatzstellen[${i}]`,`„${e.id}“ wird nirgends angelegt`);});
  return errors;
}
/** Prüft Dauer, Schrittweite, Takt und Drehbuch einer Vorlage. Eine Schrittweite als Text würde die Übungszeit verfälschen, 0 sie anhalten. */
export function exerciseErrors(template){
  const errors=[],{duration_minutes:dauer,simulation}=template,takt=simulation?.llm_interval_minutes,schritt=simulation?.minutes_per_step;
  if(!Number.isInteger(dauer)||dauer<1||dauer>10080)errors.push("duration_minutes: ganze Zahl von 1 bis 10080 erforderlich");
  if(schritt!=null&&(!Number.isInteger(schritt)||schritt<1||schritt>60))errors.push("simulation.minutes_per_step: ganze Zahl von 1 bis 60 erforderlich");
  if(takt!=null&&(typeof takt!=="number"||!(takt>=0.1&&takt<=60)))errors.push("simulation.llm_interval_minutes: Zahl von 0,1 bis 60 erforderlich");
  return errors.length?errors:scriptErrors(template.drehbuch,{durationMinutes:dauer});
}
