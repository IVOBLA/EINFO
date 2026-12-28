import test from "node:test";
import assert from "node:assert/strict";
import {readFile,readdir} from "node:fs/promises";
import {scriptErrors,exerciseErrors} from "../utils/scenarioScript.mjs";
import {validateScenarioTemplate} from "../services/scenarioTemplateStore.mjs";
import {initialState,scenarioStep} from "../utils/scenarioEngine.mjs";
import {recognize,refine,sinngleich,verifyRecognition,recognitionPrompt} from "../utils/scenarioRecognition.mjs";
import {validateSimulationResponse} from "../utils/simulationContract.mjs";
const template=JSON.parse(await readFile(new URL("../db/seeds/scenarios/hochwasser_feldkirchen.json",import.meta.url),"utf8"));
const script=template.drehbuch,ALLE=["LTSTB","S1","S2","S3","S4","S5","S6"];
const damm=(ziel="r:sandsaecke",menge=200,ort="tiebelbruecke")=>({ziel,ort,menge});
/** Spielt die Übung; aktionen: {Schrittminute: [[rolle, erkannt[]]]}, wer: Funktion Minute → angemeldete Rollen */
function play({aktionen={},wer=()=>ALLE,einheiten={},takt=5,dauer=90,freigeben=true}={}){
  let state=initialState(script),nr=0,auftraege=[];const sites=[],messages=[],pausen=[];
  for(let n=0;n<2000&&!state.beendet;n++){
    const naechste=state.begonnen?state.minute+takt:0,rollen=wer(naechste,n);
    const meldungen=rollen.length?(aktionen[naechste]??[]).map(([rolle,erkannt])=>({nr:++nr,rolle,erkannt})):[];
    // Aufträge unbesetzter Stellen kommen nach der Freigabe im nächsten Schritt zurück.
    if(rollen.length&&freigeben)meldungen.push(...auftraege.splice(0).map(a=>({nr:++nr,rolle:"S4",erkannt:[{ziel:"f:"+a.massnahme,ort:"",menge:0}]})));
    const r=scenarioStep(script,state,{angemeldet:rollen,meldungen,einheiten,minuten:takt,dauer});
    // Jede Ausgabe muss den produktiven Vertrag exakt erfüllen.
    const raw=JSON.stringify({operations:{board:{createIncidentSites:r.einsatzstellen.map(e=>({content:e.titel,status:"open",ort:e.ort,typ:e.typ,description:e.beschreibung})),updateIncidentSites:[]},protokoll:{create:r.meldungen}}});
    const check=validateSimulationResponse(raw,"operations",{activeRoles:rollen,protocolNumbers:new Set(Array.from({length:nr},(_,i)=>i+1))});
    assert.equal(check.valid,true,check.error);
    assert.doesNotMatch(raw,/\{\{|undefined|NaN/);
    assert.deepEqual(JSON.parse(JSON.stringify(r.state)),r.state,"Stand muss verlustfrei speicherbar sein");
    auftraege.push(...r.auftraege);
    if(r.pausiert)pausen.push(state.minute);
    sites.push(...r.einsatzstellen.map(e=>[r.state.minute,e.key]));messages.push(...r.meldungen.map(m=>({minute:r.state.minute,...m})));state=r.state;
  }
  return {state,sites:sites.map(s=>s[1]),zeiten:sites,messages,pausen};
}
const GUT={10:[["S4",[damm()]]],25:[["S3",[{ziel:"m:altenheim-evakuieren",ort:"altenheim",menge:0}]]],45:[["S4",[damm("r:aggregate",1,"pumpwerk")]]]};
const START=["keller-hauptplatz","b94-ueberflutet"];

test("alle Szenarien mit Drehbuch sind gültig",()=>assert.deepEqual(scriptErrors(script,{durationMinutes:template.duration_minutes}),[]));
test("rechtzeitig gehandelt: alles entspannt, keine zusätzliche Einsatzstelle",()=>{
  const r=play({aktionen:GUT});
  assert.deepEqual(r.sites,START);
  assert.deepEqual(Object.values(r.state.gefahren).map(g=>[g.status,g.stufe]),[["entspannt",0],["entspannt",0],["entspannt",0]]);
  assert.ok(r.messages.some(m=>m.bezugNr===1&&m.information==="200 Sandsäcke für Tiebelbrücke, 10.-Oktober-Straße bestätigt, Eintreffen in 10 Minuten."));
});
test("nicht gehandelt: jede Gefahr eskaliert vollständig",()=>{
  const r=play();
  assert.deepEqual(r.zeiten.slice(2),[[25,"damm-sickert"],[40,"keller-oktober"],[40,"personen-tiefgarage"],[40,"altenheim-wasser"],[55,"altenheim-rettung"],[60,"abwasser-rueckstau"]]);
  assert.deepEqual(Object.values(r.state.gefahren).map(g=>g.status),["offen","offen","offen"]);
});
test("zu spät gehandelt: Eskalation stoppt auf der erreichten Stufe, danach Entspannung",()=>{
  const r=play({aktionen:{...GUT,10:[],30:[["S4",[damm()]]]}});
  assert.deepEqual(r.sites,[...START,"damm-sickert"]);
  assert.deepEqual([r.state.gefahren.tiebeldamm.status,r.state.gefahren.tiebeldamm.stufe],["entspannt",1]);
});
test("die Frist gilt ab dem Schreiben: Der Takt kostet niemanden die Frist",()=>{
  // Meldung zwischen Minute 20 und 25 geschrieben, Frist 20: zählt ab 20.
  assert.deepEqual(play({aktionen:{...GUT,10:[],25:[["S4",[damm()]],...GUT[25]]}}).sites,START);
});
test("zu wenig geliefert reicht nicht, die zweite Lieferung zählt dazu",()=>{
  assert.ok(play({aktionen:{...GUT,10:[["S4",[damm(undefined,100)]]]}}).sites.includes("damm-sickert"));
  assert.deepEqual(play({aktionen:{...GUT,10:[["S4",[damm(undefined,100)]]],15:[["S4",[damm(undefined,100)]]]}}).sites,START);
});
test("falscher Ort wird beliefert, sichert den Damm aber nicht",()=>{
  const r=play({aktionen:{...GUT,10:[["S4",[damm(undefined,200,"hauptplatz")]]]}});
  assert.ok(r.sites.includes("damm-sickert"));
  assert.ok(r.messages.some(m=>m.information==="200 Sandsäcke eingetroffen: Hauptplatz, Feldkirchen."));
});
test("ohne angemeldete Stabsstelle steht die Übung samt Fristen, auch vor dem Start",()=>{
  const aktiv=play({aktionen:GUT}),pause=play({aktionen:GUT,wer:(m,n)=>n<4||(n>7&&n<20)?[]:ALLE});
  assert.equal(pause.pausen.length,16);assert.equal(pause.pausen[0],0);
  assert.deepEqual(pause.zeiten,aktiv.zeiten);assert.deepEqual(pause.messages,aktiv.messages);
  assert.deepEqual(pause.state,aktiv.state);
});
test("Entscheidung A: Unbesetzte Stellen handeln rechtzeitig, nur besetzte können etwas versäumen",()=>{
  const nurS2=play({wer:()=>["S2"]});
  assert.deepEqual(nurS2.sites,START);
  assert.deepEqual(nurS2.messages.filter(m=>m.richtung==="aus").map(m=>[m.minute,m.anvon,m.information]),[
    [10,"S4","Bitte 200 Sandsäcke zur Tiebelbrücke liefern."],[25,"S3","Altenheim Sonnenschein evakuieren, Bewohner in das Notquartier Sporthalle bringen."],[45,"S4","Bitte 1 Notstromaggregat zum Pumpwerk Feldkirchen bringen."]]);
  const s4=play({wer:()=>["S4"]});
  assert.deepEqual(s4.sites,[...START,"damm-sickert","keller-oktober","personen-tiefgarage","abwasser-rueckstau"]);
});
test("Auftrag einer unbesetzten Stelle wirkt erst nach der Freigabe und wird nur einmal erteilt (Codex)",()=>{
  const sofort=structuredClone(script);Object.assign(sofort.gefahren[0],{start_min:0});sofort.gefahren[0].massnahmen[0].frist_min=1;
  let z=initialState(sofort),n=0;for(let i=0;i<4;i++){const x=scenarioStep(sofort,z,{angemeldet:["LTSTB"]});z=x.state;n+=x.auftraege.filter(a=>a.massnahme==="damm-sichern").length;}
  assert.equal(n,1,"auch wenn der Auftrag schon in Minute 0 fällig ist");
  const r=play({wer:()=>["LTSTB"],freigeben:false}),auftraege=r.messages.filter(m=>m.richtung==="aus");
  assert.equal(auftraege.length,3);assert.equal(r.state.bestand.sandsaecke,initialState(script).bestand.sandsaecke);assert.deepEqual(r.state.lieferungen,[]);
  assert.ok(r.sites.includes("damm-sickert"),"ohne Bestätigung durch den LtStb eskaliert die Lage");
});
test("eine Frage vervollständigt keine offene Anforderung (Codex)",()=>{
  const offen=[{rolle:"S4",ziel:"r:sandsaecke",ort:"tiebelbruecke",menge:0,fehlt:["menge"]}];
  assert.equal(recognize(script,"Sind 200 Stück ausreichend?",{offen}).erkannt.some(e=>e.ziel[0]==="r"),false);
  assert.deepEqual(recognize(script,"200 Stück",{offen}).erkannt,[{ziel:"r:sandsaecke",ort:"",menge:200}]);
});
test("die Schrittweite ändert die Folgen nicht: fällige Stufen kommen vor der Entspannung (Codex)",()=>{
  for(const takt of [1,2,3,5,9]){
    const minute=Math.ceil(36/takt)*takt,r=play({takt,aktionen:{[minute]:[["S4",[damm()]]]}}),g=script.gefahren.find(x=>x.massnahmen.some(m=>m.id==="damm-sichern"));
    const wirksam=r.state.gefahren[g.id].massnahmen["damm-sichern"].wirksam_min;
    assert.equal(r.state.gefahren[g.id].stufe,g.eskalation.filter(e=>g.start_min+e.nach_min<wirksam).length,`Schrittweite ${takt}`);
  }
});
test("Maßnahme mit Einheiten: Auftrag allein wirkt nicht, der unbesetzte S3 teilt so viele zu wie verlangt (Codex)",()=>{
  const d=structuredClone(script),g=d.gefahren[0],stelle=START[0];g.massnahmen=[{id:"abstuetzen",beschreibung:"Decke abstützen",zustaendig:"S3",frist_min:20,wirkt_nach_min:0,einheiten:{einsatzstelle:stelle,anzahl:2},auftrag:"Bitte zwei Fahrzeuge zum Hauptplatz entsenden."}];
  assert.deepEqual(scriptErrors(d,{durationMinutes:90}),[]);
  const lauf=wieViele=>{
    let z=initialState(d),nr=0,frei=[],da=0;const verlangt=[];
    while(z.minute<30){
      const r=scenarioStep(d,z,{angemeldet:["LTSTB","S4"],einheiten:{[stelle]:da},spalten:{[stelle]:"in-bearbeitung"},meldungen:frei.map(a=>({nr:++nr,rolle:"S3",erkannt:[{ziel:"f:"+a.massnahme,ort:"",menge:0}]}))});
      z=r.state;frei=r.auftraege;const neu=r.zuteilen.filter(k=>k===stelle).length;verlangt.push(neu);da=Math.min(wieViele,da+neu);
    }
    return {status:z.gefahren[g.id].status,verlangt};
  };
  assert.equal(lauf(1).status,"offen");const voll=lauf(5);assert.equal(voll.status,"entspannt");assert.equal(voll.verlangt.reduce((a,b)=>a+b),2);
});
test("kurze Angabe bei mehreren offenen Anforderungen: Rückfrage statt doppelter Lieferung (Codex)",()=>{
  let z=scenarioStep(script,initialState(script),{angemeldet:ALLE}).state,nr=0;
  const sende=text=>{const r=scenarioStep(script,z,{angemeldet:ALLE,meldungen:[{nr:++nr,rolle:"S4",erkannt:recognize(script,text,{offen:z.offen}).erkannt}]});z=r.state;return r.meldungen.filter(m=>m.bezugNr===nr);};
  const vorrat=structuredClone(z.bestand);sende("Bitte Sandsäcke zur Tiebelbrücke liefern.");sende("Bitte Pumpen zum Hauptplatz schicken.");assert.equal(z.offen.length,2);
  const [frage]=sende("200 Stück");assert.equal(frage.infoTyp,"Rueckfrage");assert.match(frage.information,/Sandsäcke, Tauchpumpen/);assert.deepEqual(z.bestand,vorrat);assert.equal(z.offen.length,2);
  sende("200 Sandsäcke");assert.equal(z.bestand.sandsaecke,vorrat.sandsaecke-200);assert.equal(z.bestand.pumpen,vorrat.pumpen);assert.equal(z.offen.length,1);
  sende("3 Stück");assert.equal(z.bestand.pumpen,vorrat.pumpen-3);
});
test("Vorrat: voll, teilweise, leer, nie negativ",()=>{
  const r=play({aktionen:{5:[["S4",[damm("r:pumpen",4,"hauptplatz")]]],10:[["S4",[damm("r:pumpen",4,"hauptplatz")]]],15:[["S4",[damm("r:pumpen",1,"hauptplatz")]]]}});
  assert.deepEqual(r.messages.filter(m=>m.anvon==="LST"&&m.bezugNr).map(m=>m.information),[
    "4 Tauchpumpen für Hauptplatz, Feldkirchen zugesagt, Eintreffen in 15 Minuten.",
    "Nur 2 statt 4 Tauchpumpen verfügbar. Sie gehen an Hauptplatz, Feldkirchen, Eintreffen in 15 Minuten.",
    "Alle Tauchpumpen sind im Einsatz. Die Anforderung für Hauptplatz, Feldkirchen kann nicht erfüllt werden."]);
  assert.equal(r.state.bestand.pumpen,0);
});
test("fehlende Angaben: Rückfrage, die Nachreichung vervollständigt die Anforderung",()=>{
  const r=play({aktionen:{...GUT,5:[["S4",[damm(undefined,0,"")]]],10:[["S4",[damm(undefined,200,"")]]],15:[["S4",[damm(undefined,0,"tiebelbruecke")]]]}});
  assert.deepEqual(r.messages.filter(m=>m.infoTyp==="Rueckfrage").map(m=>[m.minute,m.information]),[[5,"Sandsäcke: Wohin soll geliefert werden? Sandsäcke: Welche Menge wird benötigt?"],[10,"Sandsäcke: Wohin soll geliefert werden?"]]);
  assert.deepEqual(r.sites,START);
});
test("Auskünfte folgen Zeit und Lage, Unbekanntes wird nie erfunden",()=>{
  const frage=z=>["S2",[{ziel:z,ort:"",menge:0}]];
  const r=play({aktionen:{5:[frage("a:damm"),frage("a:pegel")],30:[frage("a:damm")],45:[frage("a:damm"),frage("a:pegel")],75:[frage("a:pegel"),frage("unbekannt")]}});
  assert.deepEqual(r.messages.filter(m=>m.bezugNr).map(m=>m.information),["Der Tiebeldamm hält noch, ist aber ohne Sandsäcke gefährdet.","Pegel Tiebel 230 cm, steigend mit 20 cm pro Stunde.",
    "Am Tiebeldamm tritt Sickerwasser aus.","Der Tiebeldamm ist überströmt.","Pegel Tiebel 245 cm, steigend mit 5 cm pro Stunde.","Pegel Tiebel 248 cm, gleichbleibend.","Das Anliegen ist aufgenommen. Derzeit ist dazu nichts bekannt oder verfügbar."]);
});
test("die Antwort passt zur Lagemeldung desselben Schritts (Codex)",()=>{
  let z=initialState(script);for(let m=-5;m<35;m+=5)z=scenarioStep(script,z,{angemeldet:ALLE}).state;
  const r=scenarioStep(script,z,{angemeldet:ALLE,meldungen:[{nr:1,rolle:"S2",erkannt:recognize(script,"Hält der Damm noch?").erkannt}]});
  assert.deepEqual([r.state.minute,r.state.gefahren[script.gefahren[0].id].stufe],[40,2]);
  assert.equal(r.meldungen.find(m=>m.bezugNr===1).information,"Der Tiebeldamm ist überströmt.");
});
test("dieselbe Meldung wirkt nur einmal",()=>{
  const eins=scenarioStep(script,initialState(script),{angemeldet:ALLE}).state,m={nr:7,rolle:"S4",erkannt:[damm()]};
  const zwei=scenarioStep(script,eins,{angemeldet:ALLE,meldungen:[m]}).state,drei=scenarioStep(script,zwei,{angemeldet:ALLE,meldungen:[m]});
  assert.equal(drei.state.bestand.sandsaecke,300);assert.equal(drei.meldungen.some(x=>x.bezugNr===7),false);
});
test("2000 Zufallsläufe: Vertrag, Vorrat und Einmaligkeit halten immer",()=>{
  let a=7;const rnd=n=>{a=a+0x6D2B79F5|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return ((t^t>>>14)>>>0)%n;};
  const ziele=["r:sandsaecke","r:pumpen","r:aggregate","m:altenheim-evakuieren","a:pegel","a:damm","a:b94","unbekannt"],orte=["",...script.orte.map(o=>o.id),"anderer"];
  for(let i=0;i<2000;i++){
    const takt=[1,2,5,7,10][rnd(5)],aktionen={};
    for(let k=0;k<rnd(12);k++)(aktionen[Math.floor(rnd(90)/takt)*takt]??=[]).push([ALLE[rnd(7)],[{ziel:ziele[rnd(8)],ort:orte[rnd(orte.length)],menge:rnd(400)}]]);
    const r=play({aktionen,takt,wer:()=>rnd(4)?ALLE.filter(()=>rnd(3)):[]});
    assert.ok(Object.values(r.state.bestand).every(v=>v>=0));
    assert.equal(new Set(r.sites).size,r.sites.length);
    assert.equal(r.state.beendet,true);
  }
});
test("exaktes JSON: jede Abweichung im Drehbuch wird mit Pfad abgelehnt",()=>{
  const bad=(f,re)=>{const s=structuredClone(script);f(s);assert.match(scriptErrors(s,{durationMinutes:90}).join("\n"),re);};
  bad(s=>{s.gefahren[0].frist=3;},/gefahren\[0\]: Unzulässiges Feld frist/);
  bad(s=>{delete s.unbekannt;},/Pflichtfeld unbekannt fehlt/);
  bad(s=>{s.gefahren[0].start_min="0";},/start_min: Ungültige Zahl/);
  bad(s=>{s.gefahren[0].massnahmen[0].frist_min=25;},/vor der ersten Eskalation/);
  bad(s=>{s.gefahren[0].massnahmen[0].ressource="sand";},/Ressource „sand“ gibt es nicht/);
  bad(s=>{s.gefahren[0].eskalation[0].einsatzstellen=["x"];},/Einsatzstelle „x“ gibt es nicht/);
  bad(s=>{s.gefahren[0].meldung.von="Bauhof";},/„Bauhof“ ist keine bekannte externe Stelle/);
  bad(s=>{s.ressourcen[0].antworten.voll="{{anzahl}}";},/unbekannter Platzhalter \{\{anzahl\}\}/);
  bad(s=>{s.ressourcen[0].menge=100;},/Vorrat hat nur 100/);
  bad(s=>{s.auskuenfte[0].antworten.pop();},/letzte Antwort muss ohne/);
  bad(s=>{s.einsatzstellen.push({...s.einsatzstellen[0]});},/doppelt/);
  bad(s=>{s.gefahren[2].eskalation[0].nach_min=60;},/nach dem Ende der Übung/);
});
test("Modellantwort: nur exaktes JSON mit erlaubten Werten, nie eine Maßnahme oder Lieferung",()=>{
  const v=raw=>verifyRecognition(script,typeof raw==="string"?raw:JSON.stringify(raw)),leer=[{ziel:"unbekannt",ort:"",menge:0}];
  assert.deepEqual(v({absicht:"frage",ziel:"a:pegel"}),{absicht:"frage",ziel:"a:pegel"});
  for(const raw of [{absicht:"frage"},{absicht:"wunsch",ziel:"keine"},{absicht:"frage",ziel:"a:wetter"},{absicht:"frage",ziel:"keine",mehr:1},'{"absicht":"frage"','```json\n{}\n```',"[]","null"])assert.equal(v(raw),null);
  assert.deepEqual(refine(leer,{absicht:"frage",ziel:"a:pegel"}),[{ziel:"a:pegel",ort:"",menge:0}]);
  assert.deepEqual(refine(leer,{absicht:"auftrag",ziel:"m:altenheim-evakuieren"}),leer);
  assert.deepEqual(refine([],{absicht:"auftrag",ziel:"r:sandsaecke"}),leer);
  assert.deepEqual(refine([],{absicht:"bericht",ziel:"keine"}),[]);assert.deepEqual(refine(leer,null),leer);
  assert.match(recognitionPrompt(script,{text:"200 Stück",offen:[{}]}).user,/fehlenden Angabe/);
});
test("nur eine echte Ergänzung vervollständigt eine offene Anforderung, kein neuer Auftrag (Codex)",()=>{
  const menge=[{rolle:"S4",ziel:"r:sandsaecke",ort:"tiebelbruecke",menge:0,fehlt:["menge"]}],ort=[{rolle:"S4",ziel:"r:sandsaecke",ort:"",menge:200,fehlt:["ort"]}];
  for(const text of ["Bitte 3 Hubschrauber entsenden","Bitte 3 große Zelte liefern","20 Mann Verstärkung zur Tiebelbrücke","2 Busse für das Altenheim"])for(const offen of [menge,ort]){
    const r=recognize(script,text,{offen});assert.deepEqual([r.erkannt.filter(e=>e.ziel!=="unbekannt"),r.unklar],[[],true],text);}
  for(const text of ["200","200 Stück","Bitte ca. 200 Stk.","Wir brauchen 200 davon.","Menge: 200 Stück, bitte rasch liefern","200 Stück zur Tiebelbrücke, 10.-Oktober-Straße"])
    assert.deepEqual(recognize(script,text,{offen:menge}).erkannt,[{ziel:"r:sandsaecke",ort:"",menge:200}],text);
  assert.equal(recognize(script,"Zwölf Stück",{offen:menge}).erkannt[0].menge,12);
  for(const text of ["Zur Tiebelbrücke!","Ort: Tiebelbrücke, Feldkirchen","An den Damm bitte.","Lieferung zur Tiebelbrücke, 10.-Oktober-Straße"])
    assert.deepEqual(recognize(script,text,{offen:ort}).erkannt,[{ziel:"r:sandsaecke",ort:"tiebelbruecke",menge:0}],text);
});
test("Mengen gehören nur zu dem Material, bei dem sie stehen, sonst Rückfrage; Fragen vererben nichts an fremde Aufträge (Codex)",()=>{
  const sand=(menge,ort="tiebelbruecke")=>({ziel:"r:sandsaecke",ort,menge}),pumpen=(menge,ort="hauptplatz")=>({ziel:"r:pumpen",ort,menge}),nur=ziel=>({ziel,ort:"",menge:0});
  for(const [text,soll] of [
    ["Sind 200 Sandsäcke verfügbar? Bitte 3 Hubschrauber zur Tiebelbrücke schicken.",[nur("unbekannt"),nur("v:sandsaecke")]],
    ["Sind Sandsäcke da? Sind Pumpen da? Dann bitte 3 zum Hauptplatz liefern.",[sand(0,"hauptplatz"),pumpen(0)]],
    ["Sind 200 Sandsäcke und 3 Pumpen verfügbar? Dann bitte zum Hauptplatz liefern.",[sand(200,"hauptplatz"),pumpen(3)]],
    ["Sind 200 Sandsäcke zur Tiebelbrücke und 3 Pumpen verfügbar?",[nur("v:sandsaecke"),nur("v:pumpen")]],
    ["Sind 200 Sandsäcke verfügbar? Wenn ja, bitte zur Tiebelbrücke liefern.",[sand(200)]],
    ["Bitte 3 Hubschrauber und Sandsäcke zur Tiebelbrücke.",[sand(0)]],["Sandsäcke für 3 Häuser bei der Tiebelbrücke benötigt.",[sand(0)]],["Bitte mit 20 Mann Sandsäcke zur Tiebelbrücke bringen.",[sand(0)]],
    ["Bitte binnen 30 Minuten Sandsäcke zur Tiebelbrücke.",[sand(0)]],["Bitte Sandsäcke zum Damm, 3 Pumpen zum Hauptplatz.",[sand(0),pumpen(3)]],["200 Sandsäcke zum Damm, 3 Pumpen zum Hauptplatz liefern.",[sand(200),pumpen(3)]],
    ["Bitte 200 bereits gefüllte Sandsäcke zur Tiebelbrücke.",[sand(200)]],["Bitte Sandsäcke zur Tiebelbrücke, 200 Stück.",[sand(200)]],["Sandsäcke zur Tiebelbrücke, wir brauchen 200.",[sand(200)]]
  ])assert.deepEqual(recognize(script,text),{erkannt:soll,unklar:false},text);
});
test("Bitte um Bestätigung oder Auskunft, Ankündigung und Bericht bestellen nichts (Codex)",()=>{
  const bestellt=text=>recognize(script,text).erkannt.some(e=>/^[rm]:/.test(e.ziel)),t="200 Sandsäcke zur Tiebelbrücke";
  for(const text of [`Können Sie bestätigen, dass ${t} geliefert wurden?`,`Könnten Sie uns sagen, wann Sie ${t} liefern?`,`Können wir davon ausgehen, dass ${t} kommen?`,`Bitte um Bestätigung, dass ${t} geliefert werden.`,
    "Bitte bestätigen Sie die Lieferung von 200 Sandsäcken zur Tiebelbrücke.","Können Sie bestätigen, dass das Altenheim evakuiert wurde?","Bitte bestätigen, dass das Altenheim evakuiert wird.",
    `Wir werden ${t} liefern.`,`${t} treffen um 10 Uhr ein.`,`${t} kommen in 10 Minuten.`,`Der Bauhof soll ${t} geliefert haben.`,"Zur Info: 200 Sandsäcke an der Tiebelbrücke."])assert.equal(bestellt(text),false,text);
  for(const text of [`Können Sie ${t} liefern und mitteilen, wann sie eintreffen?`,`Können Sie veranlassen, dass ${t} geliefert werden?`,`${t}, bitte bestätigen.`,`Bitte ${t} liefern und Eintreffen melden.`,
    `Der Bauhof soll ${t} liefern.`,`Wir werden ${t} brauchen.`,"Können Sie das Altenheim evakuieren?"])assert.equal(bestellt(text),true,text);
});
test("mehrere Maßnahmen mit gleichem Material am gleichen Ort: Lieferung wird aufgeteilt, früheste Frist zuerst (Codex)",()=>{
  const s=structuredClone(script),g=s.gefahren.find(x=>x.massnahmen.some(m=>m.ressource==="sandsaecke")),eins=g.massnahmen.find(m=>m.ressource==="sandsaecke");
  eins.menge_min=100;const zwei={...structuredClone(eins),id:"zweite-reihe",frist_min:eins.frist_min-1};g.massnahmen.push(zwei);assert.deepEqual(scriptErrors(s),[]);
  const lauf=mengen=>{let z=scenarioStep(s,initialState(s),{angemeldet:ALLE}).state;mengen.forEach((n,i)=>{z=scenarioStep(s,z,{angemeldet:ALLE,meldungen:[{nr:i+1,rolle:"S4",erkannt:[damm(undefined,n)]}]}).state;});
    const m=z.gefahren[g.id].massnahmen;return [m[eins.id],m[zwei.id]].map(x=>[x?.menge??0,x?.wirksam_min!=null]);};
  assert.deepEqual(lauf([200]),[[100,true],[100,true]]);assert.deepEqual(lauf([150]),[[50,false],[100,true]]);assert.deepEqual(lauf([150,50]),[[100,true],[100,true]]);assert.deepEqual(lauf([250]),[[150,true],[100,true]]);
});
test("mehrere Orte in einer Meldung: jede Menge an ihren Ort, sonst Rückfrage und keine Lieferung (Codex)",()=>{
  const k=(text,offen=[])=>recognize(script,text,{offen}).erkannt.map(e=>`${e.ziel.slice(2)}@${e.ort||"?"}:${e.menge}`).join(" "),beide="sandsaecke@tiebelbruecke:100 sandsaecke@hauptplatz:50",frage="sandsaecke@?:0";
  for(const [text,soll] of [["Bitte insgesamt 150 Sandsäcke liefern, davon 100 zur Tiebelbrücke und 50 zum Hauptplatz.",beide],["100 Sandsäcke zur Tiebelbrücke und 50 zum Hauptplatz.",beide],["100 Sandsäcke zur Tiebelbrücke, 50 zum Hauptplatz",beide],
    ["Sind 150 Sandsäcke verfügbar? Dann bitte 100 zur Tiebelbrücke liefern und 50 zum Hauptplatz.",beide],["Je 100 Sandsäcke zur Tiebelbrücke und zum Hauptplatz","sandsaecke@tiebelbruecke:100 sandsaecke@hauptplatz:100"],
    ["Bitte 200 Sandsäcke, davon 150 zur Tiebelbrücke und 100 zum Hauptplatz.",frage],["200 Sandsäcke zur Tiebelbrücke, davon 50 zum Hauptplatz",frage],["Sandsäcke zur Tiebelbrücke, 100 zum Hauptplatz",frage],
    ["100 Sandsäcke zur Tiebelbrücke und zum Hauptplatz","sandsaecke@?:100"],["200 Sandsäcke liefern, davon 100 zur Tiebelbrücke und der Rest zum Hauptplatz","sandsaecke@?:200"],
    ["200 Sandsäcke vom Hauptplatz zur Tiebelbrücke bringen",`sandsaecke@tiebelbruecke:200`],["200 Sandsäcke zur Tiebelbrücke, davon 100 sofort","sandsaecke@tiebelbruecke:200"],["Bitte Sandsäcke zur Tiebelbrücke. 200 Stück.","sandsaecke@tiebelbruecke:200"],
    ["2 Pumpen zum Hauptplatz und 3 zum Altenheim","pumpen@hauptplatz:2 pumpen@altenheim:3"]])assert.equal(k(text),soll,text);
  const offen=menge=>[{rolle:"S4",ziel:"r:sandsaecke",ort:"",menge,fehlt:menge?["ort"]:["ort","menge"]}];
  assert.equal(k("100 zur Tiebelbrücke und 50 zum Hauptplatz",offen(0)),beide);assert.equal(k("100 zur Tiebelbrücke und 50 zum Hauptplatz",offen(150)),beide);
  assert.equal(k("100 zur Tiebelbrücke und 50 zum Hauptplatz",offen(200)),frage);assert.equal(k("Zur Tiebelbrücke und zum Hauptplatz",offen(200)),frage);
  let z=scenarioStep(script,initialState(script),{angemeldet:ALLE}).state;const vorrat=z.bestand.sandsaecke;
  const erkannt=recognize(script,"Bitte insgesamt 200 Sandsäcke liefern, davon 100 zur Tiebelbrücke und 100 zum Hauptplatz.").erkannt;z=scenarioStep(script,z,{angemeldet:ALLE,meldungen:[{nr:1,rolle:"S4",erkannt}]}).state;
  assert.equal(z.bestand.sandsaecke,vorrat-200);assert.deepEqual(z.lieferungen.map(l=>[l.ort,l.menge]),[["tiebelbruecke",100],["hauptplatz",100]]);
  assert.equal(Object.values(z.gefahren).map(g=>g.massnahmen["damm-sichern"]).find(Boolean).wirksam_min,null,"100 von 200 sichern den Damm nicht");
});
test("weitere Mengen werden addiert, Wiederholungen nicht; jede Zahl gehört nur zu einem Material (Codex)",()=>{
  const k=text=>recognize(script,text).erkannt.map(e=>`${e.ziel.slice(2)}@${e.ort||"?"}:${e.menge}`).join(" "),t="Sandsäcke zur Tiebelbrücke",z=n=>"sandsaecke@tiebelbruecke:"+n,frage="sandsaecke@?:0";
  for(const [text,soll] of [[`Bitte 100 ${t}. Bitte weitere 100 ${t}.`,z(200)],[`100 ${t} und weitere 100.`,z(200)],[`100 ${t}, zusätzlich 50 Stück`,z(150)],[`100 ${t}. Außerdem 100 ${t}.`,z(200)],
    [`100 ${t} und weitere 50 zum Hauptplatz.`,z(100)+" sandsaecke@hauptplatz:50"],[`100 ${t} und 50 Sandsäcke zum Hauptplatz.`,z(100)+" sandsaecke@hauptplatz:50"],
    [`Wir benötigen 200 ${t}. Bitte 200 ${t} liefern.`,z(200)],[`Wir brauchen 200 Sandsäcke. Bitte ${t} liefern.`,z(200)],[`100 ${t}. 200 ${t}.`,frage],[`Bitte weitere 100 ${t}.`,z(100)],
    ["Bitte 200 Sandsäcke sowie Pumpen zur Tiebelbrücke liefern.",z(200)+" pumpen@tiebelbruecke:0"],["Bitte Pumpen sowie 200 Sandsäcke zur Tiebelbrücke liefern.","pumpen@tiebelbruecke:0 "+z(200)],["Bitte 200 Sandsäcke, 3 Pumpen und 1 Aggregat zum Hauptplatz.","sandsaecke@hauptplatz:200 pumpen@hauptplatz:3 aggregate@hauptplatz:1"],["Bitte 200 Sandsäcke oder 3 Pumpen zur Tiebelbrücke.",z(0)+" pumpen@tiebelbruecke:0"],
    [`Bitte 2 x 100 ${t}.`,z(200)],["Zwei Paletten zu je 100 Sandsäcken zur Tiebelbrücke.",z(200)],["200 Sandsäcke/Pumpen zur Tiebelbrücke",z(200)+" pumpen@tiebelbruecke:0"],["Sandsäcke 200, Pumpen 3, alles zum Hauptplatz","sandsaecke@hauptplatz:200 pumpen@hauptplatz:3"]
  ])assert.deepEqual(k(text).split(" ").sort(),soll.split(" ").sort(),text);
});
test("Wahl zwischen Materialien, Mengen oder Orten: Rückfrage, keine Lieferung (Codex)",()=>{
  const start=scenarioStep(script,initialState(script),{angemeldet:ALLE}).state;
  for(const text of ["Bitte entweder eine Pumpe oder ein Aggregat zum Pumpwerk liefern.","Bitte eine Pumpe oder ein Aggregat zum Pumpwerk liefern.","Bitte 200 Sandsäcke, 3 Pumpen oder ein Aggregat zum Pumpwerk.","Bitte 100 oder 200 Sandsäcke zur Tiebelbrücke.","Bitte 200 Sandsäcke zur Tiebelbrücke oder zum Hauptplatz.","Können Sie eine Pumpe oder ein Aggregat zum Pumpwerk liefern?"]){
    const r=scenarioStep(script,start,{angemeldet:ALLE,meldungen:[{nr:1,rolle:"S4",erkannt:recognize(script,text).erkannt}]});
    assert.deepEqual([r.state.bestand,r.state.lieferungen],[start.bestand,[]],text);assert.ok(r.meldungen.some(m=>m.bezugNr===1&&m.infoTyp==="Rueckfrage"),text);
  }
  assert.equal(recognize(script,"Bitte 200 Sandsäcke zur Tiebelbrücke, Rückmeldung an S3 oder S4.").erkannt[0].menge,200);
});
test("3000 zusammengesetzte Aufträge: nie eine Lieferung, die so nicht verlangt war",()=>{
  let x=11;const w=liste=>liste[Math.floor((x=x*48271%2147483647)/2147483647*liste.length)];
  const material=[["Sandsäcke","r:sandsaecke"],["Pumpen","r:pumpen"],["Aggregate","r:aggregate"],["Zelte",""],["Decken",""]],orte=[["zur Tiebelbrücke","tiebelbruecke"],["zum Hauptplatz","hauptplatz"],["zum Altenheim","altenheim"],["",""]];
  for(let i=0;i<3000;i++){
    const verlangt=[],anfang=w(["Bitte ","Wir benötigen ","Können Sie "]);let text=anfang,ziel=null;
    for(let k=0,n=w([1,2,3]);k<n;k++){
      const weg=k&&w([true,false,false]),[m,z]=weg?["",ziel]:w(material),[o,ort]=w(orte),menge=11+w([...Array(80).keys()]);
      text+=(k?w([" und ",", "," sowie "]):"")+[menge,m,o].filter(Boolean).join(" ");verlangt.push([z,ort,menge]);ziel=z;
    }
    text+=anfang.startsWith("Können")?" liefern?":" liefern.";
    for(const e of recognize(script,text).erkannt)if(e.ziel[0]==="r"&&e.ort&&e.menge)
      assert.ok(verlangt.some(([z,ort,menge])=>z===e.ziel&&menge===e.menge&&(!ort||ort===e.ort)),`${text} → ${JSON.stringify(e)}`);
  }
  // Nach fremdem Material gehört eine Menge ohne Bezeichnung nicht mehr zum Material davor.
  assert.deepEqual(recognize(script,"Bitte 13 Aggregate zur Tiebelbrücke, 47 Decken zur Tiebelbrücke sowie 28 zum Altenheim!").erkannt,[{ziel:"r:aggregate",ort:"tiebelbruecke",menge:13}]);
});
test("bearbeiteter Auftrag: ein Zusatz ändert nichts, andere Menge, anderer Inhalt oder Absage schon",()=>{
  for(const a of script.gefahren.flatMap(g=>g.massnahmen).map(m=>m.auftrag)){
    assert.equal(sinngleich(script,a,a+" Dringend!"),true,a);assert.equal(sinngleich(script,a,"Dringend: "+a),true,a);
    for(const b of [a.replace(/\.?$/,", 77 Stück."),"Bitte Verpflegung für den Stab.","Auftrag wird zurückgestellt."])assert.equal(sinngleich(script,a,b),false,b);
  }
});
test("Sprachregeln: Auftrag, Frage, Bericht, Absage, Ort und Menge",()=>{
  const k=(t,offen)=>recognize(script,t,{offen}).erkannt,evak=[{ziel:"m:altenheim-evakuieren",ort:"altenheim",menge:0}],a=z=>[{ziel:z,ort:"",menge:0}];
  for(const [text,soll] of [
    ["Bitte 200 Sandsäcke zur Tiebelbrücke liefern.",[damm()]],["Können Sie uns 200 Sandsäcke zur Tiebelbrücke bringen?",[damm()]],["1.000 Sandsäcke zur Tiebelbrücke!",[damm(undefined,1000)]],
    ["Bauhof: sofort 350 Sandsäcke an den Damm, 10.-Oktober-Straße.",[damm(undefined,350)]],["Sandsäcke dringend zur Tiebelbrücke, Anzahl folgt.",[damm(undefined,0)]],["Bitte 150 Sandsäcke schicken.",[damm(undefined,150,"")]],
    ["Schickt zwei Pumpen zum Hauptplatz",[damm("r:pumpen",2,"hauptplatz")]],["Notstrom für das Pumpwerk organisieren, ein Aggregat genügt.",[damm("r:aggregate",1,"pumpwerk")]],
    ["Bitte 100 Sandsäcke zur Tiebelbrücke und 2 Tauchpumpen zum Hauptplatz.",[damm(undefined,100),damm("r:pumpen",2,"hauptplatz")]],
    ["Altenheim Sonnenschein ist sofort zu evakuieren.",evak],["Bewohner des Pflegeheims bitte unverzüglich evakuieren.",evak],
    ["Die 200 Sandsäcke sind bei der Tiebelbrücke eingetroffen.",[]],["Es werden keine Sandsäcke mehr benötigt.",[]],["Altenheim wird vorerst nicht evakuiert.",[]],["Evakuierung des Altenheims abgesagt.",[]],["Lagebesprechung um 10:30 Uhr im Stabsraum.",[]],
    ["Danke für die Lieferung der Sandsäcke.",[]],["Mit der Evakuierung des Altenheims wird noch zugewartet.",[]],["Lieferung von 200 Stk. Sandsäcken zum Damm veranlassen.",[damm()]],
    ["Ist die B94 gesperrt?",a("a:b94")],["Bitte um Meldung des Wasserstandes.",a("a:pegel")],["Hält der Damm noch?",a("a:damm")],["Wie ist der Pegel? Außerdem 200 Sandsäcke zur Tiebelbrücke.",[...a("a:pegel"),damm()]],
    // Laufende Tätigkeiten sind Berichte (Codex), dieselben Wörter als Auftrag bleiben Aufträge.
    ["200 Sandsäcke werden gerade zur Tiebelbrücke geliefert.",[]],["Wir bringen 200 Sandsäcke zur Tiebelbrücke.",[]],["Die FF Feldkirchen liefert 200 Sandsäcke zur Tiebelbrücke.",[]],["Das Altenheim wird soeben evakuiert.",[]],["Das Rote Kreuz evakuiert das Altenheim Sonnenschein.",[]],
    ["200 Sandsäcke wurden zur Tiebelbrücke gebracht.",[]],["Wir haben noch 100 Sandsäcke auf Lager.",[]],["Am Damm liegen bereits 200 Sandsäcke.",[]],["Die Evakuierung des Altenheims läuft.",[]],["Die Sandsäcke reichen aus.",[]],
    ["Altenheim Sonnenschein: Evakuierung abgeschlossen",[]],["Der Damm ist mit 200 Sandsäcken gesichert.",[]],["S4 hat 200 Sandsäcke zur Tiebelbrücke bestellt.",[]],["200 Sandsäcke an der Tiebelbrücke übernommen",[]],["Die FF Sirnitz füllt gerade Sandsäcke.",[]],
    ["Schickt uns 200 Sandsäcke zur Tiebelbrücke, der Damm hält nicht mehr lange.",[damm()]],["Hiermit werden 200 Sandsäcke für die Tiebelbrücke angefordert.",[damm()]],["Die Evakuierung des Altenheims wird angeordnet.",evak],["Wir haben die Lage beurteilt und brauchen 200 Sandsäcke an der Tiebelbrücke.",[damm()]],
    ["Bitte um Lieferung von 200 Sandsäcken zur Tiebelbrücke, Rückmeldung wann sie eintreffen.",[damm()]],["Wir haben Bedarf an 200 Sandsäcken bei der Tiebelbrücke.",[damm()]],
    ["200 Sandsäcke müssen zur Tiebelbrücke geliefert werden.",[damm()]],["Liefert 200 Sandsäcke zur Tiebelbrücke!",[damm()]],["200 Sandsäcke werden bei der Tiebelbrücke benötigt.",[damm()]],["Wir benötigen 200 Sandsäcke bei der Tiebelbrücke.",[damm()]],["200 Sandsäcke sind zur Tiebelbrücke zu liefern.",[damm()]],["Das Altenheim muss evakuiert werden.",evak],
    ["Bitte 3 Hubschrauber entsenden",a("unbekannt")]])assert.deepEqual(k(text),soll,text);
  assert.deepEqual(k("200 Stück",[{ziel:"r:sandsaecke",fehlt:["menge"]}]),[damm(undefined,200,"")]);
  assert.deepEqual(k("Zur Tiebelbrücke!",[{ziel:"r:sandsaecke",fehlt:["ort"]}]),[damm(undefined,0)]);
  assert.equal(recognize(script,"Bitte 200 Sandsäcke zur Tiebelbrücke").unklar,false);assert.equal(recognize(script,"Verpflegung anliefern").unklar,true);
});
test("Fragen bestellen nichts und bekommen immer eine Antwort, auch mit einem weiteren Satz danach (Codex)",()=>{
  const ziel=text=>recognize(script,text).erkannt;
  for(const text of ["Sind 200 Sandsäcke zur Tiebelbrücke verfügbar? Danke.","Sind 200 Sandsäcke zur Tiebelbrücke verfügbar?","Wie viele Sandsäcke sind noch da? Bitte um Rückmeldung."])
    assert.deepEqual(ziel(text),[{ziel:"v:sandsaecke",ort:"",menge:0}],text);
  // Bestellt wird nur, wenn ein Satz es verlangt; Ort und Menge dürfen auf beide Sätze verteilt sein.
  for(const text of ["Sind 200 Sandsäcke verfügbar? Dann bitte zur Tiebelbrücke liefern.","Haben Sie noch Sandsäcke? Wir brauchen 200 bei der Tiebelbrücke.","Können Sie 200 Sandsäcke zur Tiebelbrücke liefern? Danke.","Bitte 200 Sandsäcke zur Tiebelbrücke. Geht das?"])
    assert.deepEqual(ziel(text),[{ziel:"r:sandsaecke",ort:"tiebelbruecke",menge:200}],text);
  assert.deepEqual(ziel("Ist das Altenheim schon evakuiert?").map(e=>e.ziel),["s:altenheim-evakuieren"]);
  let z=scenarioStep(script,initialState(script),{angemeldet:["S3","S4"]}).state;
  const frage=(nr,text)=>{const r=scenarioStep(script,z,{angemeldet:["S3","S4"],meldungen:[{nr,rolle:"S4",erkannt:ziel(text)}]});z=r.state;return r.meldungen.filter(m=>m.bezugNr===nr).map(m=>[m.anvon,m.information]);};
  const vorrat=z.bestand.sandsaecke;
  assert.deepEqual(frage(1,"Sind 200 Sandsäcke zur Tiebelbrücke verfügbar? Danke."),[["GEM",`Sandsäcke: Bestand ${vorrat}, Lieferzeit 10 Minuten.`]]);
  assert.equal(z.bestand.sandsaecke,vorrat);assert.equal(z.lieferungen.length,0);
  assert.match(frage(2,"Ist das Altenheim schon evakuiert?")[0][1],/bisher nicht beauftragt\.$/);
});
test("Dauer, Schrittweite und Takt müssen brauchbare Zahlen sein, beim Speichern und beim Start (Codex)",()=>{
  assert.deepEqual(exerciseErrors(template),[]);assert.deepEqual(exerciseErrors({...template,simulation:undefined}),[]);
  for(const [feld,wert] of [["minutes_per_step","5"],["minutes_per_step",0],["minutes_per_step",-5],["minutes_per_step",2.5],["llm_interval_minutes","5"],["llm_interval_minutes",0]]){
    const kaputt={...template,simulation:{...template.simulation,[feld]:wert}};
    assert.match(exerciseErrors(kaputt).join(),new RegExp(feld),`${feld}=${JSON.stringify(wert)}`);
    assert.throws(()=>validateScenarioTemplate(kaputt),{status:400});
  }
  for(const wert of [undefined,"90",0,1.5])assert.match(exerciseErrors({...template,duration_minutes:wert}).join(),/duration_minutes/);
});
test("jedes gültige Drehbuch hält den Vertrag ein, auch im größten Schritt (Codex)",()=>{
  const d=structuredClone(script),lang="x".repeat(1990);
  for(let i=d.einsatzstellen.length;i<200;i++){d.einsatzstellen.push({id:"e"+i,titel:"Stelle "+i,typ:"T",ort:"O",beschreibung:"B"});(i<150?d.start.einsatzstellen:(d.ereignisse[0].einsatzstellen??=[])).push("e"+i);}
  d.start.einsatzstellen=d.start.einsatzstellen.slice(0,100);const angelegt=new Set([...d.start.einsatzstellen,...d.ereignisse.flatMap(e=>e.einsatzstellen??[]),...d.gefahren.flatMap(g=>g.eskalation.flatMap(e=>e.einsatzstellen))]);
  d.ereignisse.push({id:"rest",nach_min:0,einsatzstellen:d.einsatzstellen.map(e=>e.id).filter(id=>!angelegt.has(id))});d.ereignisse[0].nach_min=0;
  for(const a of d.auskuenfte)a.antworten.forEach(x=>{x.text=lang;});
  assert.deepEqual(scriptErrors(d,{durationMinutes:90}),[]);
  const alle=d.auskuenfte.map(a=>({ziel:"a:"+a.id,ort:"",menge:0})),r=scenarioStep(d,initialState(d),{angemeldet:ALLE,meldungen:Array.from({length:150},(_,i)=>({nr:i+1,rolle:"S2",erkannt:alle}))});
  assert.ok(r.einsatzstellen.length>100&&r.meldungen.length>150);
  const raw=JSON.stringify({operations:{board:{createIncidentSites:r.einsatzstellen.map(e=>({content:e.titel,status:"open",ort:e.ort,typ:e.typ,description:e.beschreibung})),updateIncidentSites:[]},protokoll:{create:r.meldungen}}});
  assert.equal(validateSimulationResponse(raw,"operations",{activeRoles:ALLE}).error,undefined);
});
test("ausgelieferte Szenarien: gültig, lösbar und bei Untätigkeit mit Eskalation; der eigene Auftragstext wird erkannt",async()=>{
  const names=(await readdir(new URL("../db/seeds/scenarios/",import.meta.url))).filter(n=>n.endsWith(".json"));assert.equal(names.length,4);
  for(const name of names){
    const t=JSON.parse(await readFile(new URL("../db/seeds/scenarios/"+name,import.meta.url),"utf8")),s=t.drehbuch;
    assert.deepEqual(scriptErrors(s,{durationMinutes:t.duration_minutes}),[],name);
    assert.ok(s.einsatzstellen.every(e=>Number.isFinite(e.latitude)),name+": Koordinaten für die Zuteilung");
    const play=(rollen,handeln)=>{
      let z=initialState(s),nr=0,frei=[];const offen=s.gefahren.flatMap(g=>g.massnahmen.map(m=>({ab:g.start_min,m})));
      do{
        const faellig=handeln&&z.begonnen?offen.filter(o=>z.minute>=o.ab):[];faellig.forEach(o=>offen.splice(offen.indexOf(o),1));
        const meldungen=faellig.map(({m})=>{const {erkannt}=recognize(s,m.auftrag);assert.equal(erkannt[0]?.ziel,m.ressource?"r:"+m.ressource:"m:"+m.id,m.auftrag);return {nr:++nr,rolle:m.zustaendig,erkannt};});
        meldungen.push(...frei.map(a=>({nr:++nr,rolle:"S4",erkannt:[{ziel:"f:"+a.massnahme,ort:"",menge:0}]})));
        const r=scenarioStep(s,z,{angemeldet:rollen,meldungen,minuten:t.simulation.minutes_per_step,dauer:t.duration_minutes});z=r.state;frei=r.auftraege;
      }while(!z.beendet);
      return z;
    };
    const alle=["LTSTB","S1","S2","S3","S4","S5","S6"],stufen=z=>Object.values(z.gefahren).map(g=>g.stufe);
    assert.equal(Object.keys(play(alle,false).einsatzstellen).length,s.einsatzstellen.length,name+": alle Einsatzstellen erreichbar");
    for(const z of [play(alle,true),play(["LTSTB"],false)])assert.ok(stufen(z).every(n=>n===0)&&Object.values(z.gefahren).every(g=>g.status==="entspannt"),name);
  }
});
