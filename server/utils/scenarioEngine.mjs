// Regelwerk der Übungssimulation. Rein und deterministisch: gleicher Stand + gleiche Eingaben = gleiches Ergebnis.
// Keine Texte vom Sprachmodell. Jede Meldung stammt wörtlich aus dem Drehbuch, Zahlen kommen aus dem Vorrat.
import {MAX_TEXT} from "./simulationContract.mjs";
const fill=(text,values)=>text.replace(/\{\{(\w+)\}\}/g,(_,k)=>String(values[k])).slice(0,MAX_TEXT);
const STATE_VERSION=1;
export const AUFGABENSTATUS=["Neu","In Bearbeitung","Erledigt"];

/** Eine erkannte Anforderung mit der offenen derselben Stelle zusammenführen. Fehlt danach noch etwas, bleibt sie offen. */
export function ergaenzeAnforderung(offen,rolle,{ziel,ort:neuerOrt,menge:neueMenge}){
  const alt=offen.find(o=>o.rolle===rolle&&o.ziel===ziel),ort=neuerOrt||alt?.ort||"",menge=neueMenge||alt?.menge||0;
  const fehlt=[...(ort?[]:["ort"]),...(menge?[]:["menge"])],rest=offen.filter(o=>o!==alt);
  return {ort,menge,fehlt,offen:fehlt.length?[...rest,{rolle,ziel,ort,menge,fehlt}]:rest};
}
export function initialState(script){
  return {version:STATE_VERSION,minute:0,begonnen:false,beendet:false,angehalten:false,
    gefahren:Object.fromEntries(script.gefahren.map(g=>[g.id,{status:"wartet",stufe:0,massnahmen:{}}])),
    bestand:Object.fromEntries(script.ressourcen.map(r=>[r.id,r.menge])),
    lieferungen:[],offen:[],ereignisse:[],verarbeitet:[],einsatzstellen:{},angelegt:{},aufgaben:{},auftraege:{},verlauf:[]};
}
const reached=(m,minute)=>m!==undefined&&m.wirksam_min!==null&&m.wirksam_min<=minute;

/**
 * @param angemeldet Stabsstellen, die gerade angemeldet sind
 * @param meldungen  [{nr,rolle,erkannt:[{ziel,ort,menge}]}] freigegebene, noch nicht verarbeitete Ausgänge
 * @param einheiten  {einsatzstelle: Anzahl zugeteilter Einheiten}
 * @param spalten    {einsatzstelle: "neu"|"in-bearbeitung"|"erledigt"}, fehlt sie auf dem Board, fehlt sie auch hier
 * @returns {{state,pausiert,einsatzstellen,meldungen,auftraege,aufgaben,statuswechsel,zuteilen}} zuteilen = Einsatzstellen ohne Einheit;
 *   auftraege = {index,massnahme}: meldungen[index] ist der Auftrag einer unbesetzten Stelle. Er wirkt erst, wenn er als
 *   freigegebene Meldung mit dem Ziel „f:<massnahme>“ zurückkommt, also nach Bestätigung und Weiterleitung wie jeder andere.
 */
export function scenarioStep(script,previous,{angemeldet=[],meldungen=[],einheiten={},spalten={},minuten=5,dauer=null}={}){
  if(previous.version!==STATE_VERSION)throw Error("Übungsstand hat eine unbekannte Version");
  const state=structuredClone(previous),active=new Set(angemeldet),sites=[],messages=[],orders=[],tasks=[],moves=[],assign=[];
  const result=pausiert=>({state,pausiert,einsatzstellen:sites,meldungen:messages,auftraege:orders,aufgaben:tasks,statuswechsel:moves,zuteilen:assign});
  if(state.beendet||state.angehalten||!active.size)return result(!state.beendet);
  const before=state.minute,first=!state.begonnen;
  if(!first)state.minute+=minuten;
  state.begonnen=true;
  const now=state.minute,note=text=>state.verlauf.push({minute:now,text});
  const place=id=>script.orte.find(o=>o.id===id)?.name??"angegebenen Ort";
  const send=(m,extra={})=>messages.push({information:m.text,infoTyp:m.typ,anvon:m.von,richtung:"ein",ergehtAn:m.an,...extra});
  const answer=(nr,rolle,stelle,text,typ="Rueckmeldung")=>{
    const same=messages.find(x=>x.bezugNr===nr&&x.anvon===stelle&&x.infoTyp===typ);
    if(same&&same.information.length+text.length<MAX_TEXT)same.information+=" "+text;else messages.push({information:text.slice(0,MAX_TEXT),infoTyp:typ,anvon:stelle,richtung:"ein",ergehtAn:[rolle],bezugNr:nr});
  };
  const create=ids=>ids.forEach(id=>{if(!Object.hasOwn(state.einsatzstellen,id)){state.einsatzstellen[id]=null;state.angelegt[id]=state.minute;sites.push({key:id,...script.einsatzstellen.find(e=>e.id===id)});}});
  const measures=script.gefahren.flatMap(g=>g.massnahmen.map(m=>({g,m})));
  // Eine Meldung zählt ab dem Beginn des Schritts, in dem sie geschrieben wurde: Der Takt darf niemandem die Frist kosten.
  const record=({g,m},{durch,nr=null,ort="",menge=0,ab=before,dauerMin=0})=>{
    const s=state.gefahren[g.id].massnahmen,old=s[m.id];
    if(old?.wirksam_min!=null)return;
    const summe=(old?.menge??0)+menge,genug=m.menge_min===undefined||summe>=m.menge_min;
    s[m.id]={menge:summe,durch,nr,ort,erkannt_min:ab,wirksam_min:genug?ab+dauerMin+m.wirkt_nach_min:null,rechtzeitig:genug&&ab<=g.start_min+m.frist_min};
    note(`${m.beschreibung}: ${genug?(s[m.id].rechtzeitig?"rechtzeitig":"verspätet")+" veranlasst":`${summe} von ${m.menge_min}`} (${durch}${nr?`, Meldung ${nr}`:""})`);
  };
  const deliver=(r,menge,ort,an)=>{state.bestand[r.id]-=menge;state.lieferungen.push({ressource:r.id,menge,ort,an,min:before+r.eintreffen_min});};

  if(first){create(script.start.einsatzstellen);script.start.meldungen.forEach(m=>send(m));note("Übung begonnen");}
  for(const e of script.ereignisse)if(now>=e.nach_min&&!state.ereignisse.includes(e.id)){state.ereignisse.push(e.id);create(e.einsatzstellen??[]);if(e.meldung)send(e.meldung);}
  for(const g of script.gefahren)if(state.gefahren[g.id].status==="wartet"&&now>=g.start_min){state.gefahren[g.id].status="offen";send(g.meldung);note(g.titel+": Gefahr gemeldet");}

  // Fragen zur Lage beantwortet erst der Stand am Ende des Schritts, sonst widerspräche die Antwort der gleichzeitigen Lagemeldung.
  const antworten=[];
  for(const msg of [...meldungen].sort((a,b)=>a.nr-b.nr)){
    if(state.verarbeitet.includes(msg.nr))continue;
    state.verarbeitet.push(msg.nr);
    for(const e of msg.erkannt){
      const [art,id]=[e.ziel[0],e.ziel.slice(2)];
      if(e.ziel==="unbekannt"){antworten.push(()=>answer(msg.nr,msg.rolle,script.unbekannt.stelle,script.unbekannt.text));note(`Meldung ${msg.nr}: nicht im Drehbuch`);}
      else if(art==="a"){
        const a=script.auskuenfte.find(x=>x.id===id);
        const fits=w=>!w||(w.ab_min===undefined||now>=w.ab_min)&&(w.stufe_ab===undefined||state.gefahren[w.gefahr].stufe>=w.stufe_ab)&&(w.entspannt===undefined||(state.gefahren[w.gefahr].status==="entspannt")===w.entspannt);
        antworten.push(()=>answer(msg.nr,msg.rolle,a.stelle,a.antworten.find(x=>fits(x.wenn)).text));
      }else if(art==="f"){
        const {g,m}=measures.find(x=>x.m.id===id),alt=state.gefahren[g.id].massnahmen[id];
        // Einheiten: Der Auftrag allein genügt nicht, wirksam ist erst die Zuteilung.
        if(state.auftraege[id])state.auftraege[id].frei=true;
        if(alt?.wirksam_min!=null||m.einheiten)continue;
        const r=m.ressource&&script.ressourcen.find(x=>x.id===m.ressource),menge=r?Math.min(state.bestand[r.id],m.menge_min-(alt?.menge??0)):0;
        if(r&&!menge)continue;
        if(r)deliver(r,menge,m.ort,msg.rolle);
        record({g,m},{durch:msg.rolle+" (simuliert)",nr:msg.nr,ort:m.ort??"",menge,dauerMin:r?r.eintreffen_min:0});
      }else if(art==="k"){
        const offen=state.offen.filter(o=>o.rolle===msg.rolle).map(o=>script.ressourcen.find(r=>"r:"+r.id===o.ziel));
        if(offen.length)answer(msg.nr,msg.rolle,offen.at(-1).stelle,`Mehrere Anforderungen sind offen: ${offen.map(r=>r.bezeichnung).join(", ")}. Bitte die Angabe mit der Bezeichnung wiederholen.`,"Rueckfrage");
      }else if(art==="v"){
        const r=script.ressourcen.find(x=>x.id===id),da=state.bestand[r.id];
        answer(msg.nr,msg.rolle,r.stelle,da?`${r.bezeichnung}: Bestand ${da}, Lieferzeit ${r.eintreffen_min} Minuten.`:`${r.bezeichnung}: derzeit kein Bestand.`);
      }else if(art==="s"){
        const {g,m}=measures.find(x=>x.m.id===id);
        antworten.push(()=>{const s=state.gefahren[g.id].massnahmen[m.id];answer(msg.nr,msg.rolle,m.stelle,`${m.beschreibung}: ${reached(s,now)?"erledigt":s?.wirksam_min!=null?"läuft, noch nicht abgeschlossen":"bisher nicht beauftragt"}.`);});
      }else if(art==="m"){
        const hit=measures.find(x=>x.m.id===id);
        record(hit,{durch:msg.rolle,nr:msg.nr,ort:e.ort});answer(msg.nr,msg.rolle,hit.m.stelle,hit.m.bestaetigung);
      }else if(art==="r"){
        const r=script.ressourcen.find(x=>x.id===id),{ort,menge,fehlt,offen}=ergaenzeAnforderung(state.offen,msg.rolle,e);
        state.offen=offen;
        if(fehlt.length){
          for(const f of fehlt)answer(msg.nr,msg.rolle,r.stelle,fill(script.rueckfragen[f],{bezeichnung:r.bezeichnung}),"Rueckfrage");
          continue;
        }
        const da=state.bestand[r.id],geliefert=Math.min(da,menge),values={menge:geliefert,verfuegbar:da,einheit:r.einheit,ort:place(ort),minuten:r.eintreffen_min};
        answer(msg.nr,msg.rolle,r.stelle,geliefert===menge?fill(r.antworten.voll,values):geliefert?fill(r.antworten.teil,{...values,menge}):fill(r.antworten.leer,{...values,menge}));
        note(`Meldung ${msg.nr}: ${geliefert} von ${menge} ${r.bezeichnung} nach ${place(ort)}`);
        if(!geliefert)continue;
        deliver(r,geliefert,ort,msg.rolle);
        // Brauchen mehrere Maßnahmen dasselbe Material am selben Ort, wird aufgeteilt: früheste Frist zuerst, der Überschuss zur letzten.
        const bisher=({g,m})=>state.gefahren[g.id].massnahmen[m.id],frist=({g,m})=>g.start_min+m.frist_min;
        const passend=measures.filter(x=>x.m.ressource===r.id&&x.m.ort===ort&&bisher(x)?.wirksam_min==null).sort((a,b)=>frist(a)-frist(b));
        let rest=geliefert;
        for(const x of passend){
          const teil=x===passend.at(-1)?rest:Math.min(rest,x.m.menge_min-(bisher(x)?.menge??0));
          if(teil)record(x,{durch:msg.rolle,nr:msg.nr,ort,menge:teil,dauerMin:r.eintreffen_min});
          rest-=teil;
        }
      }
    }
  }
  for(const {g,m} of measures){
    const s=state.gefahren[g.id];
    if(s.status!=="offen"||s.massnahmen[m.id]?.wirksam_min!=null)continue;
    if(m.einheiten&&(einheiten[m.einheiten.einsatzstelle]??0)>=m.einheiten.anzahl){record({g,m},{durch:"Einheiten zugeteilt"});continue;}
    // Entscheidung A: Eine unbesetzte Stelle erteilt den Auftrag zu ihrer Maßnahme selbst, zur halben Frist und nur einmal.
    if(!active.has(m.zustaendig)&&!state.auftraege[m.id]&&now>=g.start_min+Math.floor(m.frist_min/2)){
      const r=m.ressource&&script.ressourcen.find(x=>x.id===m.ressource),rest=r?m.menge_min-(s.massnahmen[m.id]?.menge??0):0;
      if(r&&state.bestand[r.id]<rest)continue;
      messages.push({information:m.auftrag,infoTyp:"Auftrag",anvon:m.zustaendig,richtung:"aus",ergehtAn:[r?r.stelle:m.stelle??"LST"]});
      state.auftraege[m.id]={min:now,frei:false};orders.push({index:messages.length-1,massnahme:m.id});note(`${m.beschreibung}: ${m.zustaendig} (simuliert) erteilt den Auftrag`);
    }
  }
  state.lieferungen=state.lieferungen.filter(l=>{
    if(l.min>now)return true;
    const r=script.ressourcen.find(x=>x.id===l.ressource);
    messages.push({information:fill(r.antworten.eingetroffen,{menge:l.menge,einheit:r.einheit,ort:place(l.ort)}),infoTyp:"Info",anvon:r.stelle,richtung:"ein",ergehtAn:[l.an]});
    return false;
  });
  for(const g of script.gefahren){
    const s=state.gefahren[g.id];
    if(s.status!=="offen")continue;
    const all=g.massnahmen.map(m=>s.massnahmen[m.id]);
    // Verspätetes Handeln verhindert nur Stufen, die nach dem Wirksamwerden fällig wären. Stufen davor kommen auch dann noch,
    // wenn die Wirkung zwischen zwei Schritten eingetreten ist.
    if(!all.every(m=>m?.rechtzeitig)){
      const ende=all.every(m=>m?.wirksam_min!=null)?Math.max(...all.map(m=>m.wirksam_min)):Infinity;
      while(s.stufe<g.eskalation.length&&now>=g.start_min+g.eskalation[s.stufe].nach_min&&g.start_min+g.eskalation[s.stufe].nach_min<ende){
        const e=g.eskalation[s.stufe++];create(e.einsatzstellen);send(e.meldung);note(`${g.titel}: Eskalation Stufe ${s.stufe}`);
      }
    }
    if(all.every(m=>reached(m,now))){s.status="entspannt";send(g.entspannung);note(`${g.titel}: entspannt auf Stufe ${s.stufe}`);}
  }
  for(const antwort of antworten)antwort();
  // Aufgaben unbesetzter Stellen: aus der Maßnahme des Drehbuchs, je Schritt höchstens ein Statuswechsel. Was ein Mensch schon
  // erledigt hat, bekommt keine Aufgabe; meldet sich die Stelle an, übernimmt sie ihre Aufgaben ab dann selbst.
  for(const {g,m} of measures){
    const hazard=state.gefahren[g.id],s=hazard.massnahmen[m.id],old=state.aufgaben[m.id];
    if(hazard.status==="wartet"||active.has(m.zustaendig))continue;
    const ziel=reached(s,now)?2:s?.wirksam_min!=null||state.auftraege[m.id]?1:0;
    if(!old){
      if(s?.wirksam_min!=null&&!s.durch.endsWith("(simuliert)"))continue;
      state.aufgaben[m.id]={rolle:m.zustaendig,stand:0};
    }else if(old.stand<ziel)old.stand++;
    else continue;
    tasks.push({massnahme:m.id,rolle:m.zustaendig,titel:m.beschreibung,beschreibung:m.auftrag,status:AUFGABENSTATUS[state.aufgaben[m.id].stand]});
  }
  // Unbesetzter S3 teilt jeder Einsatzstelle Einheiten zu, unbesetzter S2 führt den Status. Bis zum Schluss bleibt
  // mindestens eine Einsatzstelle „In Bearbeitung“.
  let laufend=Object.values(spalten).filter(s=>s==="in-bearbeitung").length;
  for(const [key,min] of Object.entries(state.angelegt)){
    const spalte=spalten[key],nach=script.einsatzstellen.find(e=>e.id===key).erledigt_nach_min;
    if(min===now||!["neu","in-bearbeitung"].includes(spalte))continue;
    if(!active.has("S3")){
      // Mindestens eine Einheit, für eine freigegebene Maßnahme so viele, wie das Drehbuch verlangt.
      const soll=Math.max(1,...measures.filter(({g,m})=>m.einheiten?.einsatzstelle===key&&state.auftraege[m.id]?.frei&&state.gefahren[g.id].status==="offen").map(({m})=>m.einheiten.anzahl));
      for(let n=einheiten[key]??0;n<soll;n++)assign.push(key);
    }
    if(active.has("S2"))continue;
    if(spalte==="neu"){moves.push({key,nach:"in-bearbeitung"});laufend++;}
    else if(nach!==undefined&&now>=min+nach&&laufend>1){moves.push({key,nach:"erledigt"});laufend--;note(`Einsatzstelle erledigt: ${script.einsatzstellen.find(e=>e.id===key).titel}`);}
  }
  if(dauer!==null&&now>=dauer){state.beendet=true;note("Übung beendet");}
  return result(false);
}
