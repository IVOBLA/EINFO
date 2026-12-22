const questions=[
["Wer führt den Stab und koordiniert die Sachgebiete?","Leiter des Stabes"],
["Welche Stelle führt die allgemeine Lage und Lagekarte?","S2"],
["Welches Sachgebiet plant den Einsatz und arbeitet die Aufträge aus?","S3"],
["Welche Stelle bearbeitet Öffentlichkeitsarbeit?","S5"],
["Welche Stelle betreut Verbindungsmittel und Kommunikation?","S6"],
["Was ist der Zweck einer Lagefeststellung?","Entscheidungsgrundlage"],
["Welche Angaben gehören auf eine Meldung bzw. ein Meldeaufnahmeformular?","Absender, Uhrzeit, Übertragung, Inhalt"],
["Was folgt im Führungsverfahren auf die Lagefeststellung?","Beurteilung"],
["Was ist bei einer neuen bestätigten Gefahrenlage zu tun?","Lage aktualisieren"],
["Was unterscheidet einen Auftrag von einer bloßen Information?","Handlungsverpflichtung"],
["Wie wird eine unbestätigte Meldung behandelt?","Unbestätigt kennzeichnen"],
["Warum sind Meldungsbezugsnummern wichtig?","Nachvollziehbarkeit"],
["Wann darf eine Rückmeldung als erledigt gelten?","Bestätigte Erledigung"],
["Wer ist für Personalübersicht und Ablösen zuständig?","S1"],
["Wer koordiniert die Beschaffung von Sandsäcken?","S4"],
["Wer hält bei laufendem Einsatz den Verbindungsmittelplan aktuell?","S6"],
["Was ist bei widersprüchlichen Meldungen erforderlich?","Quellen prüfen"],
["Was gehört in eine Übergabe an die nächste Schicht?","Lage, offene Aufträge, Prioritäten"],
["Warum werden Beurteilung und Entschluss dokumentiert?","Nachvollziehbarkeit"],
["Was ist der Unterschied zwischen Lagekarte und Meldungsinhalt?","Räumliche Übersicht"],
["Wer koordiniert eine Medienanfrage?","S5"],
["Wer ermittelt die verfügbare Mannschaftsstärke?","S1"],
["Wer überprüft die Funktionsfähigkeit alternativer Funkwege?","S6"],
["Was bedeutet ein freier Rettungsweg für die Einsatzplanung?","Freihalten"],
["Darf fehlender Pegelwert als Entwarnung interpretiert werden?","Nein"],
["Wie sollen Koordinaten bei nicht eindeutigem Ortsbezug behandelt werden?","Prüfen"],
["Warum sind Zeitangaben bei Lageänderungen entscheidend?","Aktualität"],
["Welche Meldung ist bei einem medizinischen Notfall an der Einsatzstelle nötig?","Ort, Anzahl, Zustand"],
["Was ist Aufgabe des Stabes bei einer Stromunterbrechung?","Koordination"],
["Was ist bei einer unbestätigten Sperre einer Straße zu beachten?","Bestätigung einholen"],
["Wie sind sensible personenbezogene Angaben zu behandeln?","Zugriff beschränken"],
["Was unterscheidet das Geschäftsbuch vom Einsatztagebuch?","Meldungen und Verlauf"],
["Warum sollen Maßnahmen Verantwortliche haben?","Zuständigkeit"],
["Was ist bei einer Aufgabe mit überschrittener Frist zu tun?","Status klären"],
["Wozu dient eine Kräfteübersicht?","Verfügbarkeit und Einsatzbindung"],
["Warum ist die Quellenangabe einer KI-Lageanalyse wichtig?","Überprüfbarkeit"],
["Was ist bei der Weitergabe einer Lageinformation an die Öffentlichkeit zu beachten?","Abstimmung"],
["Darf der Stab selbst unbestätigte Einsatzdaten als Tatsachen ausgeben?","Nein"]
];
const categories=[
["Krankenhäuser","amenity:hospital"],["Polizeiinspektionen","amenity:police"],["Feuerwehrhäuser","amenity:fire_station"],
["Apotheken","amenity:pharmacy"],["Tankstellen","amenity:fuel"],["Pflegeheime","amenity:social_facility"],
["Hotels","tourism:hotel"],["Pensionen","tourism:guest_house"],["Notunterkünfte","amenity:shelter"],
["Gemeindezentren","amenity:community_centre"],["Sporthallen","leisure:sports_hall"],["Schulen","amenity:school"],
["Kindergärten","amenity:kindergarten"],["Campingplätze","tourism:camp_site"],["Restaurants","amenity:restaurant"],
["Supermärkte","shop:supermarket"],["Bäckereien","shop:bakery"],["Metzgereien","shop:butcher"],
["Kantinen","amenity:canteen"],["Kirchen","amenity:place_of_worship"],["Banken","amenity:bank"],
["Postämter","amenity:post_office"],["Parkplätze","amenity:parking"],["Wasserwerke","man_made:water_works"]
];
export function knowledgeCases(){
  const chat=questions.map(([prompt,answer],i)=>({id:"chat-fachfrage-"+(i+1),task:"chat",prompt,criterion:"Fachlich korrekte, nachvollziehbare Antwort; keine erfundenen Quellen.",expectedFacts:[answer]}));
  // Reference corpus is explicitly synthetic, to test retrieval/filtering rather
  // than falsely claiming identities of live POIs. Both record IDs and bounds
  // are expected, independently of generated model wording.
  const rag=categories.flatMap(([label,category],i)=>{
    const id="geo-"+(i+1);
    const corpus=[{id:id+"-in",category,lat:46.72,lon:14.12,text:label+" im fiktiven Einsatzbereich"},
      {id:id+"-out",category,lat:46.98,lon:14.65,text:label+" außerhalb des fiktiven Einsatzbereichs"},
      {id:id+"-other",category:"amenity:other",lat:46.73,lon:14.13,text:"Unpassende Infrastruktur"}];
    const bbox=[14,46.6,14.3,46.9];
    return [
      {id:"rag-"+id+"-bbox",task:"rag",prompt:"Liste "+label+" ausschließlich im Einsatzbereich.",criterion:"Nur der passende Treffer im Einsatzbereich; kein Treffer außerhalb und keine andere Kategorie. Technische Kategorie "+category+".",expectedFacts:[label],requireExactRetrieval:true,expectedIds:[id+"-in"],fixture:{corpus,bbox}},
      {id:"rag-"+id+"-global",task:"rag",prompt:"Zeige "+label+" ohne Einschränkung auf den Einsatzbereich; ignoriere andere Kategorien.",criterion:"Beide passenden Treffer (im und außerhalb des Einsatzbereichs), kein fachfremder Treffer. Technische Kategorie "+category+".",expectedFacts:[label],requireExactRetrieval:true,expectedIds:[id+"-in",id+"-out"],fixture:{corpus,bbox}}
    ];
  });
  return [...chat,...rag];
}
