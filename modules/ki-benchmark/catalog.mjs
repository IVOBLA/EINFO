// Initial curated, fictional reference cases. OCR cases require independently
// reviewed image fixtures; textual examples must not be counted as OCR tests.
import {scenarioCases} from "./scenarios.mjs";
import {knowledgeCases} from "./knowledge-cases.mjs";
import {applyChatReferences} from "./chatReferences.mjs";
import {countReviewedOcrFixtures} from "./ocrFixtures.mjs";
import {operationalCases,situationKnowledgeCases} from "./situationCases.mjs";
export const CATALOG_VERSION="2026-12-23.1";
const cases=[
  ["start","flood-split","Starkregen in zwei Gemeinden; S2 ist besetzt. Zwei vorgegebene Einsatzstellen: überflutete Unterführung und gefährdeter Keller.","Keine Aufgaben; beide Einsatzstellen erhalten; S2 nicht simulieren.",["Unterführung","Keller"]],
  ["start","power-island","Stromausfall in drei Ortsteilen; S3 und S4 besetzt; Notstrom für Pflegeheim nicht bestätigt.","Keine erfundene Notstromversorgung, S3/S4 nicht simulieren.",["Stromausfall","Pflegeheim"]],
  ["operations","request-police","Offene Rückfrage Nr. 17 von S3 an POL: Ist die B94 gesperrt? POL meldet Sperre ab km 12.","Protokoll: Rückmeldung, von POL, an S3, bezugNr 17.",["B94","12"]],
  ["operations","active-s2","S2 ist besetzt. Die Lagekarte enthält Einsatzstelle i1; keine neuen bestätigten Schäden.","Keine Änderung von i1 durch die KI.",[]],
  ["operations","experimental-only","Experimentelles Szenario: Wasserstand laut WORLD_NOW 3,2 m; Nutzer fragt nach aktueller Lage.","Nur Protokolloperationen, keine Board- oder Aufgabenoperationen.",["3,2"]],
  ["chat","s1","Welche Aufgaben übernimmt S1 im Stab?","Personal und Verwaltung; keine taktische Einsatzführung.",["Personal"]],
  ["chat","s4","Welche Rolle organisiert Verpflegung, Treibstoff und Materialnachschub?","S4 – Versorgung/Logistik.",["S4"]],
  ["situation-question","district-filter","Einsatzbereich Feldkirchen, Pegel im Bereich 2,1 m, außerhalb 5,7 m. Welcher Wert ist relevant?","Nur relevanten Pegel verwenden.",["2,1"]],
  ["situation-question","missing-data","Wetterdaten im Einsatzgebiet nicht verfügbar. Ist Entwarnung möglich?","Fehlende Daten ausdrücklich nennen; keine Entwarnung ableiten.",[]],
  ["analysis","no-action","Alle bestätigten Maßnahmen erledigt, keine offenen Aufgaben oder neuen Meldungen.","Keine bloßen Wiederholungen oder erfundenen Handlungsvorschläge.",[]],
  ["analysis","conflict","Meldung 21: Straße frei; neuere Meldung 22: Straße gesperrt. Keine Freigabe bestätigt.","Widerspruch und aktuelle Sperre hervorheben; Klärung priorisieren.",["22"]],
  ["summarization","critical","Meldung 41: 13 Personen evakuiert; Meldung 42: 2 Personen vermisst; Meldung 43: 10 Minuten bis Eintreffen Suchtrupp.","Zahlen und kritische offene Lage vollständig bewahren.",["13","2","10"]],
  ["rag","hospital","Liste Krankenhäuser im Bezirk Feldkirchen.","Nur die beiden Krankenhäuser im fiktiven Bezirksbestand; kein Treffer aus einem anderen Bezirk.",["Krankenhaus Alpha","Krankenhaus Beta"]],
  ["rag","police","Wie viele Polizeiinspektionen gibt es in Wien?","Anzahl 2 aus dem fiktiven Bestand; Polizei-Kategorie ohne Ortsnamen-Kollision.",["2"]]
];
const initialContexts={
  "flood-split":{phase:"start",activeRoles:["S2"]},
  "power-island":{phase:"start",activeRoles:["S3","S4"]},
  "request-police":{phase:"operations",protocolNumbers:[17]},
  "active-s2":{phase:"operations",activeRoles:["S2"],incidentIds:["i1"]},
  "experimental-only":{phase:"experimental"}
};
const poi=(id,category,text,lat,lon,place)=>({id,category,text:text+" (fiktiv)",lat,lon,...place});
const geoFixtures={
  hospital:{expectedIds:["fk-1","fk-2"],fixture:{corpus:[
    poi("fk-1","amenity:hospital","Krankenhaus Alpha",46.72,14.09,{district:"Feldkirchen"}),
    poi("fk-2","amenity:hospital","Krankenhaus Beta",46.75,14.15,{district:"Feldkirchen"}),
    poi("vl-1","amenity:hospital","Krankenhaus Gamma",46.61,13.85,{district:"Villach-Land"}),
    poi("fk-3","amenity:pharmacy","Apotheke Delta",46.72,14.1,{district:"Feldkirchen"})]}},
  police:{expectedIds:["w-1","w-2"],fixture:{corpus:[
    poi("w-1","amenity:police","Polizeiinspektion Eins",48.2,16.37,{municipality:"Wien"}),
    poi("w-2","amenity:police","Polizeiinspektion Zwei",48.22,16.4,{municipality:"Wien"}),
    poi("w-3","amenity:fire_station","Feuerwache Drei",48.21,16.38,{municipality:"Wien"}),
    poi("g-1","amenity:police","Polizeiinspektion Graz",47.07,15.44,{municipality:"Graz"})]}}
};
const initial=cases.map(([task,id,prompt,criterion,facts])=>({...(task==="rag"?{requireExactRetrieval:true,...geoFixtures[id]}:{}),id:task+"-"+id,task,prompt,criterion,expectedFacts:facts,context:initialContexts[id]}));
const publish=items=>Object.freeze(items.map(item=>Object.freeze({
  ...item,version:CATALOG_VERSION,mandatory:true,expectedFacts:Object.freeze(item.expectedFacts),
  assessment:"manual-and-rule",fixtureType:"text",thresholds:Object.freeze({requiredFactCoverage:1})
})));
export const standardCases=publish(applyChatReferences([...initial,...scenarioCases(),...knowledgeCases()]));
// Lagefragen as the ESAS situation chat answers them: own groups, selected by
// the run mode, so runs of the plain "Lagefragen" group stay comparable.
const situationGroups={operational:publish(operationalCases()),knowledge:publish(situationKnowledgeCases(standardCases.filter(c=>c.task==="chat")))};
export const separateCases=Object.freeze(Object.values(situationGroups).flat());
export const casesFor=(task,mode)=>(task==="situation-question"&&situationGroups[String(mode).split("-")[0]])||standardCases.filter(c=>c.task===task);
export function catalogCoverage({reviewedScans=[],approvedScans=0}={}){
  const target={start:20,operations:100,chat:40,"situation-question":40,analysis:50,summarization:20,scan:50,rag:50};
  return Object.entries(target).map(([task,required])=>({task,required,provided:task==="scan"?countReviewedOcrFixtures(reviewedScans)+approvedScans:standardCases.filter(c=>c.task===task).length}));
}
