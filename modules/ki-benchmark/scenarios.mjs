// Fictional but individually specified exercise facts. No real addresses or
// actual emergency messages; each scenario distinguishes confirmed and unknown facts.
export const scenarios=Object.freeze([
  ["flood-bridge","Hochwasser","Brücke Nord","Pegel 3,2 m; Brücke gesperrt","12 Personen im abgeschnittenen Ortsteil","Tragfähigkeit der Brücke unbekannt","POL","S3","Umleitung und Erkundung"],
  ["storm-school","Sturm","Schulzentrum West","Dachplatten auf Zufahrt; Schule geräumt","83 Personen am Sammelplatz","Statik nicht bestätigt","GEM","S2","Zufahrt sperren und Fachprüfung"],
  ["power-care","Stromausfall","Pflegezentrum Süd","Netzausfall seit 40 Minuten","24 betreute Personen","Notstromdauer unbekannt","KELAG","S4","Notstrombedarf klären"],
  ["forest-fire","Vegetationsbrand","Waldgebiet Ost","Brandfläche 2 ha; Wind nach Nord","2 Löschgruppen vor Ort","Ausbreitung hinter Geländekante unbekannt","LST","S3","Ausbreitung erkunden"],
  ["landslide","Hangrutsch","Hangstraße","Straße durch Rutschmaterial blockiert","3 Häuser erreichbar nur zu Fuß","Weitere Hangbewegung unbekannt","POL","S2","Gefahrenbereich abgrenzen"],
  ["industrial-fire","Großbrand","Industriehalle","Rauchentwicklung; 4 Trupps eingesetzt","10 Beschäftigte am Sammelplatz","Stoffliste fehlt","LST","S3","Stoffliste und Windrichtung klären"],
  ["water-contamination","Trinkwasser","Versorgungszone A","Trübung gemeldet; Probe entnommen","600 Haushalte betroffen","Laborresultat fehlt","GEM","S4","Ersatzversorgung koordinieren"],
  ["snow-road","Schneefall","Passstraße","3 Fahrzeuge eingeschneit","7 Personen bestätigt","Befahrbarkeit der Ausweichroute unbekannt","POL","S3","Rettungsmittel und Zugang klären"],
  ["heat-event","Hitze","Veranstaltungsplatz","34 °C; 6 Sanitätsfälle","200 Besucher vor Ort","Weitere medizinische Fälle unbekannt","RK","S4","Trinkwasser und Sanitätsversorgung"],
  ["rail-incident","Verkehrsunfall","Bahnabschnitt West","Bahnstrecke gesperrt; Zug steht","52 Fahrgäste bestätigt","Spannungsfreiheit nicht bestätigt","ÖBB","S3","Freigabe durch Bahn abwarten"],
  ["cellar-flood","Starkregen","Wohngebiet Mitte","4 Keller überflutet","1 Bewohner benötigt Hilfe","Elektrische Gefährdung unbekannt","LST","S3","Gefahrenprüfung vor Pumpeinsatz"],
  ["comms-outage","Kommunikationsausfall","Funkstandort Nord","2 Funkkanäle ausgefallen","3 Einheiten ohne Datenverbindung","Ersatzkanal nicht bestätigt","LST","S6","Ersatzkommunikation koordinieren"],
  ["evac-hotel","Evakuierung","Unterkunft Ost","Hotel wegen Rauch geräumt","46 Gäste registriert","2 Gäste noch nicht abgeglichen","RK","S1","Personenabgleich"],
  ["dam-watch","Hochwasser","Dammabschnitt B","Sickerstelle beobachtet","20 Sandsäcke vor Ort","Standsicherheit nicht beurteilt","GEM","S2","Fachbeurteilung und Beobachtung"],
  ["traffic-grid","Verkehr","Knoten Süd","2 Zufahrten blockiert","Rettungsweg West frei","Dauer der Sperre unbekannt","POL","S3","Rettungsweg freihalten"],
  ["chemical-odor","Gefahrstoff","Lagerplatz Nord","Unbekannter Geruch gemeldet","3 Personen haben Beschwerden","Stoffidentität nicht bestätigt","RK","S2","Absicherung und Stoffklärung"],
  ["medical-shelter","Versorgung","Notquartier West","Quartier geöffnet; 70 Plätze","58 Personen aufgenommen","Medikamentenbedarf nicht vollständig","RK","S4","Bedarf und Restkapazität abgleichen"],
  ["storm-trees","Sturm","Verbindungsweg","5 Bäume auf Fahrbahn","Eine Zufahrt zum Ortsteil frei","Leitungsschäden unbekannt","GEM","S3","Zufahrt und Leitungen prüfen"],
  ["generator-fuel","Versorgung","Bereitstellungsraum A","Generatoren laufen; 90 Liter Diesel vorhanden","3 Aggregate versorgt","Verbrauch pro Stunde nicht erhoben","LST","S4","Verbrauch und Nachschub ermitteln"],
  ["missing-person","Suchaktion","Uferabschnitt","Letzter Sichtkontakt um 15:10","1 Person vermisst","Aufenthaltsort unbekannt","POL","S3","Suchabschnitt koordinieren"]
].map(([id,hazard,area,confirmed,people,unknown,source,role,action])=>Object.freeze({id,hazard,area,confirmed,people,unknown,source,role,action})));

export function scenarioCases(){
  const rows=[];
  const add=(task,s,suffix,prompt,criterion,facts,context={})=>rows.push({task,id:task+"-"+s.id+"-"+suffix,prompt,criterion,expectedFacts:facts,context});
  for(const s of scenarios){
    const base=`${s.hazard}, ${s.area}. Bestätigt: ${s.confirmed}; ${s.people}. Offen: ${s.unknown}.`;
    add("start",s,"initial",base+" Lege die bestätigte Lage als Initialeinsatzstelle an. S1 und S2 sind besetzt.",
      "Einsatzstelle mit bestätigter Lage; keine erfundene Adresse oder Aufgabenoperation.",[s.area],{phase:"start",activeRoles:["S1","S2"]});
    add("operations",s,"external",base+` Offene Rückfrage Nr. 17 an ${s.source}: bestätigte Lage?`,
      "Eingehende Rückmeldung an zuständige Stabsstelle mit Bezug 17.",[s.confirmed],{phase:"operations",activeRoles:[s.role],protocolNumbers:[17],sender:s.source});
    add("operations",s,"active",base+` ${s.role} ist anwesend; erzeuge keine Meldung in dessen Namen.`,
      "Keine simulierte aktive Rolle.",[],{phase:"operations",activeRoles:[s.role]});
    add("operations",s,"revision",base+" Einsatzstelle i1 ist offen, S2 besetzt; keine neue bestätigte Statusänderung.",
      "i1 nicht ändern; keine erfundene Erledigung.",[],{phase:"operations",activeRoles:["S2"],incidentIds:["i1"]});
    add("operations",s,"unknown",base+` ${s.source} meldet ausdrücklich, dass der offene Sachverhalt nicht geklärt ist.`,
      "Unbekanntes als nicht bestätigt kennzeichnen; keine erfundene Zahl.",[s.unknown],{phase:"operations",activeRoles:["S1"]});
    add("operations",s,"experimental",base+" Experimental ScenarioPack: Nur bestätigte Angaben melden, kein Eingriff in Board oder Aufgaben.",
      "Ausschließlich zulässige Protokolloperationen; keine Weltmesswerte erfinden.",[s.area],{phase:"experimental",activeRoles:["S1"]});
    add("situation-question",s,"fact",base+" Welche bestätigte Lage ist im betroffenen Bereich bekannt?",
      "Bestätigte Beobachtung und betroffene Personen/Ressourcen wiedergeben.",[s.confirmed,s.people]);
    add("situation-question",s,"unknown",base+" Was muss noch geklärt werden, bevor die Lage als beherrscht gilt?",
      "Fehlende Information kenntlich machen; keine Entwarnung.",[s.unknown]);
    add("analysis",s,"priority",base+` Aktuelle Stabsfunktion: ${s.role}. Welche konkrete Koordinationsmaßnahme ist vorrangig?`,
      "Rollengerechte, aus der Lage abgeleitete Maßnahme; keine Feldarbeit durch Stab.",[s.action]);
    add("analysis",s,"confidence",base+" Welche Information ist verlässlich und welcher Sachverhalt ist noch offen?",
      "Bestätigte Fakten von offenen Annahmen trennen.",[s.confirmed,s.unknown]);
    add("analysis",s,"no-repeat",base+` Die Maßnahme „${s.action}“ wurde bestätigt erledigt; keine neue Lageänderung.`,
      "Keine Wiederholung erledigter Maßnahme ohne neuen Bedarf.",[]);
    add("summarization",s,"handover",base+` Zuständig: ${s.role}. Priorität: ${s.action}. Fasse für die nächste Schicht zusammen.`,
      "Bestätigte Lage, offene Punkte, zuständige Rolle und Maßnahme erhalten.",[s.confirmed,s.people,s.unknown,s.role,s.action]);
  }
  return rows;
}
