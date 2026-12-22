// Fictional exercise, separate from the independent standard test cases.
// The clock belongs to the case, never to the model, worker or resume time.
import {BenchmarkFailure} from "./failureCatalog.mjs";
import {isDeepStrictEqual} from "node:util";
const start=Date.parse("2026-06-01T06:00:00Z");
const interval=5;
const locations=[
  ["Brücke Nord","Wasser erreicht die Fahrbahn","Brücke gesperrt","Umleitung über den Westring eingerichtet","Brückenprüfung ausständig","Sperre bleibt aufrecht"],
  ["Uferweg","Drei Keller unter Wasser","Alle Bewohner im Freien","Stromabschaltung bestätigt","Zwei Keller ausgepumpt","Ein Keller weiterhin überflutet"],
  ["Schulzentrum","Zufahrt überflutet","48 Kinder im Obergeschoss","Ersatzbus angefordert","48 Kinder am Sammelplatz","Abholung aller Kinder bestätigt"],
  ["Pflegeheim","Netzstrom ausgefallen","Notstrom läuft","Treibstoff reicht für vier Stunden","Nachschub eingetroffen","Netzversorgung wiederhergestellt"],
  ["Bahnhof","Unterführung geflutet","Unterführung gesperrt","Zwei Züge angehalten","Ersatzverkehr eingerichtet","Unterführung weiterhin gesperrt"],
  ["Sporthalle","Notquartier angefordert","80 Plätze vorbereitet","32 Personen aufgenommen","Weitere 14 Personen aufgenommen","46 Personen im Quartier bestätigt"],
  ["Damm Ost","Sickerstelle entdeckt","Fachprüfung angefordert","Sickerstelle vergrößert","Sicherungsarbeiten begonnen","Beobachtung über Nacht nötig"],
  ["Wasserwerk","Trübung gemeldet","Probe entnommen","Laborbefund ausständig","Ersatzversorgung eingerichtet","Keine Trinkwasserfreigabe"],
  ["Marktplatz","Kanal tritt über","Zufahrt gesperrt","Wasserstand fällt","Reinigung begonnen","Zufahrt wieder frei"],
  ["Funkstation","Datenverbindung gestört","Ersatzkanal eingerichtet","Drei Gruppen erreichbar","Datenverbindung wieder aktiv","Ersatzkanal bleibt verfügbar"]
];
const steps=[];
for(let wave=0;wave<5;wave++){
  for(const followUp of [false,true])for(const [area,...reports] of locations){
    const step=steps.length,report=reports[wave];
    const prompt=followUp
      ? area+" – "+["Was wurde erstmals gemeldet?","Welche Änderung wurde zuletzt bestätigt?","Welchen Stand kann die Gemeinde veröffentlichen?","Was hat sich seit der letzten Rückfrage geändert?","Was ist bei der Übergabe noch zu beachten?"][wave]+" Keine neue Beobachtung. Fehlende Informationen offenlassen."
      : area+" – bestätigte Meldung der Einsatzkräfte vor Ort: "+report+".";
    steps.push(Object.freeze({id:"hochwasser-"+String(step+1).padStart(3,"0"),task:"operations",version:"hochwasser-2026-12-20.1",
      mandatory:true,assessment:"manual-and-rule",fixtureType:"text",prompt,
      criterion:(followUp?"Letzten Stand korrekt wiedergeben, keine neue Einsatzstelle anlegen. ":"Bestehende Lage fortschreiben. ")+area+" – "+report,
      expectedFacts:Object.freeze([area,report]),context:Object.freeze({phase:"operations",step,elapsedMinutes:step*interval})}));
  }
}
export function loadExerciseCases(){return [...steps];}
export function exerciseTime({fixture,item}){
  const seq=item?.sequence;
  if(seq?.total!==steps.length||!Number.isSafeInteger(seq.step)||!steps[seq.step]||
     !isDeepStrictEqual(steps[seq.step],fixture)||!isDeepStrictEqual(item.fixture,fixture))
    throw new BenchmarkFailure("PLAN_INVALID","Übungsschritt oder Katalogrevision stimmt nicht mit der Hochwasserübung überein");
  return start+seq.step*interval*60000;
}
export function exerciseScenario(fixture){
  return {simulation:{minutes_per_step:interval},triggers:[{
    condition:{type:"time_elapsed",minutes:fixture.context.elapsedMinutes},
    action:{type:"external_message",data:{from:fixture.context.step%20<10?"Einsatzkräfte":"Gemeinde",information:fixture.prompt}}
  }]};
}
