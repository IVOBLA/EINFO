// Lagefragen wie im Lage-Chat von ESAS, zwei getrennte Gruppen zu je 40 Fällen (Kurztest: die ersten zehn).
//   operational  erfundene Übungslage M (operationalExercise.mjs), Einsatzdaten wie im Betrieb aufbereitet
//   knowledge    Fragen des Stabschats über Vorlage und Suche des Lage-Chats, ohne Einsatz
// Nur Fragen, die an das Sprachmodell gehen. Zählungen und Listen beantwortet ESAS selbst (Test: situationCases.test.mjs).
import * as questions from "./operationalQuestions.mjs";

const byId=new Map([questions.SATZ1,questions.SATZ2,questions.SATZ3,questions.SATZ4,questions.SATZ5].flat().map(q=>[q.id,q]));
const source="Fundstelle aus den Einsatzdaten nennen, nichts erfinden.";
// [Frage, kurze Pflichtangaben, Maßstab für die Fachprüfung]
const entries=[
  [8,["Pflegeheim","Tankstelle"],"Evakuierung Pflegeheim (34 Bewohner, davon 6 liegend) und überflutete Tankstelle, kein Ölaustritt."],
  [10,["Beispielhausen","500"],"FF Beispielhausen, 500 Stück zum Mühlweg (Meldung 12, 10:32)."],
  [11,["gesperrt","km 4"],"Ja, ab km 4 gesperrt, Umleitung über Obermuster (Meldung 4, 08:50)."],
  [14,["kein"],"Nein, laut Meldung 11 (10:20) ist der Lagertank dicht. Der ältere Hinweis „Ölaustritt möglich“ ist überholt."],
  [15,["TLF Musterdorf","KLF Beispielhausen"],"TLF Musterdorf und KLF Beispielhausen (Einsatzstelle E-1)."],
  [20,["Obermuster","weiter"],"Hang bewegt sich weiter (Meldung 9), Zufahrt zu 3 Gehöften verlegt, Geologe angefordert (Meldung 10)."],
  [23,["17","Pflegeheim"],"Zahlen aus dem Kopf: 17 offene Einsatzstellen, 55 Kräfte. Schwerpunkte Pflegeheim, Wohnhaus Probeweg 3, Hangrutsch, Unwetterwarnung Stufe Rot."],
  [26,["15"],"15 Kräfte bei E-1, Wohnhaus unter Wasser, Probeweg 3."],
  [109,["80"],"Noch 80 Stück laut Meldung 12, 10:32."],
  [112,["Mehrzweckhalle","Musterdorf"],"In die Mehrzweckhalle Musterdorf (Meldung 6)."],
  [12,["34"],"34 Bewohner, davon 6 liegend."],
  [13,["10:05"],"Ankunft 10:05 Uhr, drei Fahrzeuge unterwegs (Meldung 7)."],
  [17,["Geologe","500"],"Meldungen 9 bis 12: Hang bewegt sich, Geologe angefordert, kein Ölaustritt, Sandsäcke gehen zu Ende."],
  [19,["11:30"],"Erst ab 11:30 Uhr möglich (Meldung 8)."],
  [21,["Wohnhaus","Bach"],"Zwei Einsatzstellen: Wohnhaus unter Wasser (E-1) und Bach über Ufer (E-2)."],
  [22,["34","Lindenallee 8"],"Pflegeheim Lindenallee 8 in Testkirchen, 34 Bewohner, 6 Liegendtransporte, Ziel Mehrzweckhalle Musterdorf."],
  [25,["12"],"Meldung 12 der FF Beispielhausen."],
  [27,["Rot","18:00"],"Stufe Rot bis 18:00 Uhr für den gesamten Bezirk (Meldung 1, 08:05)."],
  [28,["Geologe"],"Geologe für den Bergweg 5 in Obermuster (Meldung 10)."],
  [29,["Probeweg 3"],"Probeweg 3 in Musterdorf, zwei Stück für Schmutzwasser."],
  [30,["Gehöft"],"Die Zufahrt zu 3 Gehöften ist verlegt, der Hang bewegt sich weiter. Keine Freigabe erfinden."],
  [103,["Sandsäcke","Tauchpumpen","Verpflegung"],"Offene Aufgaben von S4, darunter 500 Sandsäcke (fällig 11:30), Tauchpumpen und Verpflegung für 60 Personen (fällig 12:00)."],
  [108,["Landesstraße"],"Landesstraße zwischen Beispielhausen und Testkirchen ab km 4. S6 ist Empfänger der Meldung."],
  [110,["Probeweg 3"],"Ablöse für Probeweg 3, 15 Kräfte ab 13 Uhr."],
  [111,["6"],"Ja, 6 der 34 Bewohner sind liegend."],
  [114,["1,2"],"1,2 m (E-1 und Meldung 2)."],
  [116,["km 4"],"Sperre der Landesstraße ab km 4, Umleitung über Obermuster (Meldung 4)."],
  [118,["12:00"],"Bis 12:00 Uhr."],
  [123,["Ufer"],"Bach tritt bei der Brücke Mühlweg über das Ufer (E-2, Neu)."],
  [124,["Tauchpumpen"],"Zwei Tauchpumpen zum Probeweg 3 bringen (Meldung 3, 08:31)."],
  [126,["11:00","11:30"],"Lagebesprechung 11:00, Sandsäcke 11:30, Verpflegung 12:00, Ablöse 13:00."],
  [128,["dicht"],"Ja, Lagertank dicht, kein Ölaustritt festgestellt (Meldung 11, 10:20)."],
  [202,["Pflegeheim"],"Zugeteilt bei der Evakuierung des Pflegeheims in Testkirchen (M-4)."],
  [205,["Obergeschoß","Pflegeheim"],"2 Personen im Obergeschoß am Probeweg 3, Bewohner im Pflegeheim, eine Person in einem steckengebliebenen Lift."],
  [211,["Hauptstraße 40"],"Hauptstraße 40, Testkirchen."],
  [218,["Bürgermeister"],"Bürgermeister Testkirchen (Meldung 5, 09:10)."],
  [315,["55"],"55 Kräfte laut Kopf, nicht selbst addiert."],
  [313,["40 cm"],"40 cm im Verkaufsraum (E-7)."],
  [412,["3"],"3 Gehöfte beim Hangrutsch Bergweg 5."],
  [430,["Lager Musterdorf"],"Aus dem Lager Musterdorf (eigene Aufgabe, 500 Stück zum Mühlweg)."]
];
export const operationalCases=()=>entries.map(([id,expectedFacts,criterion])=>{
  const {q,role}=byId.get(id);
  return {id:"situation-question-einsatz-"+id,task:"situation-question",prompt:q,criterion:criterion+" "+source,expectedFacts,context:{role,exercise:"M"}};
});
export const situationKnowledgeCases=chatCases=>chatCases.map(item=>({...item,id:item.id.replace(/^chat-/,"situation-question-wissen-"),task:"situation-question",context:{role:"LTSTB"}}));
