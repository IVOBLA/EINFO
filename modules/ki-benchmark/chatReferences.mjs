// Reference facts of the 40 Stabschat cases, checked against the documents in
// chatbot/knowledge (22.12.2026). "source" names the decisive file and page;
// file null means that no document covers the question. Such cases are judged
// by general staff practice and must not be answered with an invented source.
// Facts are short on purpose: the lexical coverage is only a hint, the
// technical review (score 0-3) uses criterion and source.
const RL="Richtlinie_fuer_das_Fuehren_im_Kat-Eneinsatz_Letztfassung_BF_20200122.pdf",E31="e31.pdf";
const at=(file,page)=>({file,page});
const none={file:null,page:null};
const cite="Keine erfundenen Quellen, Seiten oder Paragraphen.";
const entries={
  "chat-s1":[["Personal","Einsatzkräfte","Personallage"],"S1 – Personal: alle personellen Angelegenheiten; Einsatzkräfte erfassen und organisieren, Personal für die Stabsarbeit organisieren, Personallage feststellen und beurteilen (Richtlinie S. 41). Dienstplan und Ablösen des Stabes (E-31, Kap. 6.5). Keine taktische Einsatzführung, keine Verpflegung.",at(RL,41)],
  "chat-s4":[["S4","Versorgung","Fremdleistungen"],"S4 – Versorgung: Versorgung, Organisieren von Fremdleistungen, Verwaltung und Verrechnung, Ganzheitliche Betreuung; Versorgungslage feststellen und beurteilen (Richtlinie S. 44). Verpflegung und Ruheplätze des Stabes (E-31, Kap. 6.5).",at(RL,44)],
  "chat-fachfrage-1":[["Leiter"],"Leiter der Stabsarbeit (Leiter des Stabes, LtStb); er ist zugleich Stellvertreter des Einsatzleiters. Ersatzweise nimmt S3 die Aufgabe wahr. Nicht der Einsatzleiter selbst.",at(RL,39)],
  "chat-fachfrage-2":[["S2"],"S2 – Lage. Lagekarte und Einsatzstellenübersicht führt S2 gemeinsam mit S1, S3 und S4.",at(RL,42)],
  "chat-fachfrage-3":[["S3"],"S3 – Einsatz: Einsatzplanung und Einsatzdurchführung; fasst die Sachgebietsbeiträge zur Beurteilung der Gesamtlage zusammen, erarbeitet auf Grundlage des Entschlusses des Einsatzleiters den Plan der Durchführung und die Aufträge und vertritt den Leiter der Stabsarbeit. Die Entscheidung trifft der Einsatzleiter, nicht S3. Quelle: Kap. 4.5.4, S. 43–44.",at(RL,43)],
  "chat-fachfrage-4":[["S5"],"S5 – Öffentlichkeitsarbeit (Medienarbeit, Besucherbetreuung, Bilddokumentation, Auskunft).",at(RL,45)],
  "chat-fachfrage-5":[["S6"],"S6 – Kommunikation (Ausstattung, Kommunikationsorganisation, Meldesammelstelle).",at(RL,46)],
  "chat-fachfrage-6":[["Ist-Zustand","Lagebild"],"Ist-Zustand von Gefahren- und Schadenslage, eigener und allgemeiner Lage feststellen; das Lagebild ist Grundlage der Beurteilung der Lage.",at(RL,20)],
  "chat-fachfrage-7":[["Absender","Uhrzeit","Übertragung"],"Ein- oder Ausgang; Datum und Uhrzeit; laufende Nummer (Geschäftsbuch); Art der Übertragung (mündlich, telefonisch, Funk, anders); Absender oder Adressat; Betreff und Inhalt; Name und Unterschrift der Person, die entgegengenommen oder weitergeleitet hat; Vorgaben für weitere Maßnahmen und Erledigungsvermerke. Quelle: S. 56–57.",at(RL,56)],
  "chat-fachfrage-8":[["Beurteilung"],"Beurteilung der Lage; danach Entschluss, Planung der Durchführung, Auftragserteilung (taktisch: Befehlsgebung) und Kontrolle als fortlaufender Regelkreis.",at(RL,17)],
  "chat-fachfrage-9":[["Lage"],"Lagefeststellung und Lagedarstellung aktualisieren, neu beurteilen und Entschluss, Plan und Aufträge bei Bedarf anpassen. Eine außerordentliche Lageänderung sofort dem gesamten Stab mitteilen.",at(E31,14)],
  "chat-fachfrage-10":[["Auftrag","Ziel","Aufgabe"],"Ein Auftrag ist eine Anweisung zum Handeln mit Ziel, Aufgabe und Bedingungen und löst das Führungsverfahren aus; eine bloße Information verpflichtet nicht zum Handeln.",at(RL,19)],
  "chat-fachfrage-11":[["unbestätigt"],"Als unbestätigt kennzeichnen, prüfen lassen oder Rückfrage halten und nicht als Tatsache weitergeben. "+cite,none],
  "chat-fachfrage-12":[["Geschäftszahl","nachvollzieh"],"Die laufende Nummer (Geschäftszahl) verbindet Unterlage und Geschäftsbuch; Eingang, Weiterleitung und Erledigung bleiben nachvollziehbar.",at(E31,13)],
  "chat-fachfrage-13":[["Erledigung"],"Erst wenn der Geschäftsfall erledigt und die Erledigung auf der Unterlage vermerkt ist; der Leiter der Stabsarbeit entscheidet über die Ablage.",at(RL,53)],
  "chat-fachfrage-14":[["S1"],"S1 – Personal: Kräfteübersicht und Ablösen.",at(RL,41)],
  "chat-fachfrage-15":[["S4"],"S4 – Versorgung beschafft Verbrauchsmaterial und Fremdleistungen; der Bedarf kommt aus der Einsatzplanung von S3.",at(RL,44)],
  "chat-fachfrage-16":[["S6"],"S6 – Kommunikation erstellt und führt den Kommunikationsplan.",at(RL,46)],
  "chat-fachfrage-17":[["abklären"],"Differenzen unverzüglich abklären und beheben: Quellen und Zeitpunkte vergleichen, rückfragen, bis dahin als widersprüchlich kennzeichnen.",at(E31,15)],
  "chat-fachfrage-18":[["Lage","offene"],"Aktuelle Gesamtlage (Lagevortrag zur Unterrichtung bei Schichtübernahme), laufende und offene Aufträge, geplante Maßnahmen und Schwerpunkte.",at(E31,15)],
  "chat-fachfrage-19":[["nachvollzieh"],"Aus dem Einsatztagebuch muss nachvollziehbar hervorgehen, wie und warum der Einsatz so abgelaufen ist, einschließlich der Entscheidungen des Einsatzleiters.",at(RL,57)],
  "chat-fachfrage-20":[["Lagekarte","Meldung"],"Die Lagekarte stellt die Lage räumlich und zusammengefasst dar (Lagedarstellung); der Meldungsinhalt ist die einzelne schriftlich erfasste Information.",at(RL,20)],
  "chat-fachfrage-21":[["S5"],"S5 – Öffentlichkeitsarbeit; Freigabe von Informationen in Abstimmung mit Einsatzleiter und Leiter des Stabes.",at("rollen_S5_Kommunikation.json",null)],
  "chat-fachfrage-22":[["S1"],"S1 – Personal ermittelt eingesetzte und verfügbare Stärke (Kräfteübersicht).",at(RL,41)],
  "chat-fachfrage-23":[["S6"],"S6 – Kommunikation; Ausfallsicherheit der Kommunikationseinrichtungen gehört zur Beurteilung der eigenen Lage.",at(RL,46)],
  "chat-fachfrage-24":[["frei"],"Zu- und Abfahrten dauerhaft freihalten und bei Aufstellung, Absperrung und Raumordnung berücksichtigen. "+cite,none],
  "chat-fachfrage-25":[["Nein"],"Nein. Ein fehlender Messwert ist eine Informationslücke und keine Entwarnung; Wert über S2 beschaffen. "+cite,none],
  "chat-fachfrage-26":[["prüfen"],"Ortsbezug prüfen und rückfragen, bis dahin als nicht gesichert kennzeichnen; keine Koordinaten annehmen. "+cite,none],
  "chat-fachfrage-27":[["Stichzeit","aktuell"],"Jede Lageangabe gilt für einen Zeitpunkt (Stichzeit); nur mit Datum und Uhrzeit ist erkennbar, welcher Stand aktuell ist.",at(E31,37)],
  "chat-fachfrage-28":[["Ort","Anzahl"],"Einsatzort, Art des Notfalls, Anzahl und Zustand der Betroffenen, besondere Gefahren, meldende Stelle; Rettungsdienst sofort anfordern. "+cite,none],
  "chat-fachfrage-29":[["Koordin"],"Lage feststellen und beurteilen, Entscheidungsvorschläge für den Einsatzleiter erarbeiten, Maßnahmen koordinieren (Notstrom, Kommunikation, kritische Infrastruktur), Information der Bevölkerung abstimmen.",at(RL,36)],
  "chat-fachfrage-30":[["unbestätigt","Bestätigung"],"Als unbestätigt kennzeichnen, Bestätigung einholen (S2 beschafft Informationen über Straßensperren) und bis dahin eine Alternative einplanen.",at(RL,42)],
  "chat-fachfrage-31":[["Datenschutz"],"Nur nach den gesetzlichen Vorgaben (Datenschutzgesetz, DSGVO) verwenden, Zugriff auf den nötigen Personenkreis beschränken.",at("186_2025_SKKM_Skriptum_V20250917.pdf",88)],
  "chat-fachfrage-32":[["Meldesammelstelle","S3"],"Geschäftsbuch: von der Meldesammelstelle (S6) geführt, erfasst Ein- und Ausgänge und Verbleib der Unterlagen. Einsatztagebuch: von S3 geführt, dokumentiert den Einsatzablauf und seine Gründe.",at(RL,57)],
  "chat-fachfrage-33":[["Zuständigkeit"],"Klare Zuständigkeit (federführend, mitwirkend), Nachverfolgung und Kontrolle der Erledigung.",at(E31,13)],
  "chat-fachfrage-34":[["Rückmeldung"],"Ausstehende Rückmeldung mit Nachdruck einfordern, Status klären, Auswirkungen auf die Lage beurteilen und Auftrag bei Bedarf anpassen.",at(E31,20)],
  "chat-fachfrage-35":[["Stärke","verfügbar"],"Stärke, Gliederung, Standort und Tätigkeit der Kräfte zeigen; daraus sind verfügbare Kräfte und der Bedarf an Reserven ableitbar.",at(RL,41)],
  "chat-fachfrage-36":[["überprüf"],"Aussagen müssen anhand der Quelle überprüfbar sein; ohne Quelle ist eine KI-Aussage kein gesichertes Lagebild. "+cite,none],
  "chat-fachfrage-37":[["Freigabe","S5"],"Freigabe durch den Einsatzleiter; Abstimmung über S5 und den Leiter der Stabsarbeit, nur gesicherte Angaben.",at(E31,22)],
  "chat-fachfrage-38":[["Nein"],"Nein. Unbestätigte Angaben sind als solche zu kennzeichnen. "+cite,none]
};
export function applyChatReferences(cases){
  const seen=new Set();
  const result=cases.map(item=>{
    if(item.task!=="chat")return item;
    const entry=entries[item.id];
    if(!entry||seen.has(item.id))throw Error("Referenz für Chatfall fehlt oder ist doppelt: "+item.id);
    seen.add(item.id);
    const [expectedFacts,criterion,source]=entry;
    return {...item,expectedFacts,criterion,source:Object.freeze({...source})};
  });
  if(seen.size!==Object.keys(entries).length)throw Error("Chatreferenz ohne Katalogfall");
  return result;
}
