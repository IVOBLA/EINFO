# Änderungen der Anforderungen (Anwendervorgaben)

Dieses Dokument hält verbindliche Vorgaben des Anwenders fest, die bestehende
Anforderungen ändern oder ergänzen. Jede Vorgabe nennt Datum, Inhalt, Grund und
Umsetzung. Neue Vorgaben werden oben angefügt; überholte Einträge bleiben stehen
und werden als „abgelöst“ markiert.

Technische Details stehen in [INSTALLATION.md](INSTALLATION.md) (Betrieb,
Sicherung) und [ap4-operational-core.md](ap4-operational-core.md) (Lebenszyklus,
Datenmodell).

## 02.01.2027 – Meldung am Anmeldeschirm während einer Sperre

- **Vorgabe:** Ist ESAS wegen eines KI-Benchmarks gesperrt, zeigt der Anmeldeschirm eine Meldung.
- **Anlass:** Mit noch vorhandener Sitzung zeigte der Browser nur `{"error":"MAINTENANCE"}`.
- **Umsetzung:** Der Anmeldeschirm nennt den Grund, sperrt die Eingabefelder und gibt sie nach dem Ende von selbst frei. Das gilt auch für Rücksicherungen.

## 02.01.2027 – Anmeldezahlen am Anmeldeschirm im Demomodus

- **Vorgabe:** Im Demomodus zeigt der Anmeldeschirm ein Balkendiagramm, wie oft sich eine Stabsstelle bzw. ein Benutzer bereits angemeldet hat. Die Zahlen sind im Adminpanel rücksetzbar.
- **Festlegungen:**
  1. Maßgeblich ist der stabsunabhängige Demomodus. Gezählt wird jede erfolgreiche Anmeldung, auch außerhalb des Demomodus.
  2. Der Anmeldeschirm ist ohne Anmeldung sichtbar. Er nennt deshalb Stabsstelle und Anzeigename, nie den Benutzernamen.
  3. Das Rücksetzen betrifft immer alle Zahlen und wird protokolliert.
- **Hinweis:** Die Zählung beginnt mit dem Update. Frühere Anmeldungen sind nicht auswertbar, weil Sitzungen nach einem Tag gelöscht werden.

## 31.12.2026 – Übung im Adminpanel starten

- **Vorgabe:** Übungen mit Simulation sollen sich im Adminpanel starten lassen.
- **Grund:** Die Bedienseite des Chatbots ist nur am Server selbst erreichbar (`127.0.0.1:3100`) und hat keine Anmeldung. Von anderen Rechnern war ein SSH-Tunnel nötig.
- **Umsetzung:** Abschnitt „Übung“ mit Szenarioauswahl, Starten, Anhalten, Fortsetzen, Beenden und Stand der Übung. Er verwendet die vorhandenen, für Änderungen auf Administratoren beschränkten Routen `/api/sim/*`. Die Chatbot-Seite bleibt unverändert bedienbar, Port 3100 bleibt lokal.

## 31.12.2026 – KI-Vorschläge nicht zu Unrecht verwerfen

- **Vorgabe:** Rollenkürzel zählen beim Vergleich mit Aufgaben nicht als Zahl, Orte werden erkannt. Vorschläge, die einer erledigten Aufgabe ähneln, werden gekennzeichnet statt verworfen.
- **Grund:** „S3“ galt als Zahl 3. Stand in einer offenen Aufgabe ebenfalls eine 3, verschwand der Vorschlag ohne Hinweis.
- **Umsetzung:** Ausgeblendet wird nur, was gegenüber einer offenen Aufgabe derselben Rolle nichts Neues enthält. Ähnliches bleibt sichtbar und nennt die vorhandene Aufgabe. Aufgaben anderer Rollen werden wegen der Leserechte nicht verglichen.

## 28.12.2026 – Experimentelle Simulation entfernen

- **Vorgabe:** Alle Dateien der experimentellen Simulation (ScenarioPack) sind zu entfernen.
- **Grund:** Der Modus lief nicht: Der Worker fragte den Status der normalen Simulation ab und führte keinen Schritt aus.
- **Umsetzung:** Programm, Adminpanel, Prompt-Vorlagen, Benchmark-Gruppen „ScenarioPack“ und die Vorlage `winter_experimental` entfallen. Config-Schema 50 räumt bestehende Anlagen auf. Bisherige Benchmark-Läufe bleiben lesbar, ScenarioPack-Läufe sind nicht mehr startbar. Exportdateien der KI-Einstellungen mit diesen Abschnitten bleiben importierbar.

## 23.12.2026 – Embedding-Modell bei der Wissensbasis einstellen

- **Vorgabe:** Die Einstellung des Modells für den Ingest gehört in den Bereich „Knowledge-Basis (RAG)“.
- **Grund:** Auswahl, Neuaufbau und Anzeige des Index gehören zusammen. Bisher waren zwei Bereiche und getrenntes Speichern nötig.
- **Umsetzung:** Auswahlfeld dort statt unter „Ollama-Server“. „Ingest starten“ speichert eine geänderte Auswahl mit. Der Server für Embeddings bleibt unter „Ollama-Server“. Ändert den Ort aus dem Eintrag „Embedding-Modell im Adminpanel wählen“.

## 23.12.2026 – Wissensbasis: letzten Ingest und verwendetes Modell anzeigen

- **Vorgabe:** Im Adminpanel muss sichtbar sein, mit welchem Modell und wann der letzte Ingest erstellt wurde.
- **Grund:** Beim Vergleich mehrerer Embedding-Modelle war nicht erkennbar, welcher Index gerade gilt.
- **Umsetzung:** Anzeige unter „Knowledge-Basis (RAG)“ mit Zeitpunkt, Embedding-Modell, Dateien und Abschnitten. Sie gilt auch für bereits aufgebaute Indizes.

## 23.12.2026 – Embedding-Modell im Adminpanel wählen

- **Vorgabe:** Das Embedding-Modell muss im Adminpanel wählbar sein, ohne `server/.env` in der Konsole zu ändern.
- **Grund:** Beim Vergleich mehrerer Embedding-Modelle war jeder Wechsel nur über die Konsole möglich.
- **Umsetzung:** Auswahlfeld „Embedding-Modell“ unter „Ollama-Server“ mit den Suchmodellen des gewählten Servers. Ohne Auswahl gilt weiter `server/.env`. Das neue Modell gilt erst mit neu aufgebautem Index; danach startet ein laufender Chatbot neu, nicht jedoch während einer Simulation. Kein automatischer Index-Aufbau beim Speichern.

## 23.12.2026 – KI-Modellbenchmark: Datei beschreibt den Lauf vollständig

- **Vorgabe:** Aus der Datei eines Laufs muss erkennbar sein, um welchen Test es sich handelt. Alle KI-relevanten Parameter müssen enthalten sein, damit ein Skill sie auswerten kann.
- **Grund:** Bei automatisch nacheinander ausgeführten Läufen kann niemand die Dateien von Hand zuordnen.
- **Umsetzung:** Das Prüfpaket enthält zusätzlich Test, Modelle, Einstellungen und Zeiten und genügt allein zur Auswertung. Für Meldezettel-Scans und fehlgeschlagene Läufe gilt der JSON-Export mit denselben Angaben, ohne Antworten. Test und Zeitpunkt stehen im Dateinamen. Nicht erfasst: Umgebungseinstellungen des Ollama-Dienstes, weil Ollama sie nicht meldet.

## 23.12.2026 – KI-Modellbenchmark: geplante Läufe nacheinander ausführen

- **Vorgabe:** Geplante Läufe müssen automatisch nacheinander laufen, ohne jeden einzeln zu starten.
- **Grund:** Die Messreihe umfasst viele lange Läufe. Bisher musste jemand auf das Ende jedes Laufs warten.
- **Umsetzung:** „Alle geplanten nacheinander starten“ in der Laufliste, bei angekreuzten Läufen nur diese, in der Reihenfolge der Planung. Nach einem Fehler folgt wahlweise der nächste Lauf. Pause und Abbruch beenden die Warteschlange. Anmeldung, Freigabe, Master-Key und inaktiver Stab werden vor jedem Lauf neu geprüft.

## 21.12.2026 – Installierte Vergleichsmodelle auswählen

Das Adminpanel fragt verfügbare Modellserver und die wirksame Basiskonfiguration der gewählten Aufgabe ab. Es prüft je Seite bis zu 20 installierte Namen auf Identität und Fähigkeiten. Bis zu 32 Vergleichsmodelle können über mehrere Server vorgemerkt werden. Ein Wechsel der Modellversion, der Serveradresse oder des Ollama-Stands zwischen Auswahl und Planung verwirft die betroffene Auswahl mit Hinweis. Keine Modellinstallation oder Inferenz durch die Abfrage.

## 21.12.2026 – Hintergrundprozesse vor Wartung vollständig abwarten

Der Server erfasst die Vorbereitung von einmaligen und dauerhaften Fetcher-Aufträgen und der RAG-Indexierung. Gestartete Fetcher, Chatbot, Worker und Indexaufbau bleiben bis zur Abschlussmeldung des jeweiligen Prozesses erfasst. Eine bereits gesendete Stoppanforderung reicht nicht als Stillstandsnachweis. Die gemeinsame Wartungssperre verhindert neue Starts auch nach asynchroner Vorbereitung. Die Prüfung umfasst die vom aktuellen Serverprozess gestarteten Kinder. Unabhängige Dienste müssen weiterhin gesondert geprüft werden.

## 21.12.2026 – ScenarioPack getrennt prüfen

Der Modus ScenarioPack verwendet die 21 unabhängigen Protokollfälle des Katalogs mit jeweils genau einer Meldung. Die Übung ändert weder die reale Szenariosteuerung noch Aufgaben oder Einsatzboard. Jede erlaubte Meldung wird innerhalb der zurückgerollten Core-Probe geprüft. Die Ergebnisse werden von der 100-Schritte-Folge getrennt ausgewertet. Das ist kein Nachweis eines durchgängigen experimentellen Szenarioverlaufs.

## 21.12.2026 – Modellprofil bestätigen und zurücknehmen

Für Stabschat und Zusammenfassung kann ein Administrator nach vollständiger Fachprüfung den schnellsten geeigneten Kandidaten mit niedrigerem Median prüfen. Kurztests und Fehlerwiederholungen sind ausgeschlossen. Vor der Bestätigung sind die Zielhardware und die Modellversion zu prüfen. ESAS prüft Inventar, Fachrevisionen und Einstellungen erneut. Änderung, Sicherung und Audit erfolgen in einer Config-Transaktion. Der Rückfall stellt die vorherigen Aufgabenwerte wieder her und bricht bei nachträglicher Bearbeitung ab. Das Entfernen des Zusatzmoduls entfernt dessen Sicherung, die ausdrücklich übernommenen ESAS-Werte bleiben bestehen.

## 21.12.2026 – Fehlgeschlagene Benchmarkfälle wiederholen

Die Wiederholung erhält eine eigene Lauf-ID mit Verweis auf den ursprünglichen Lauf und die ursprünglichen Indizes. Bei unabhängigen Textaufgaben werden die betroffenen Fälle erneut geplant, bei zusammenhängenden Übungen jede betroffene Folge einmal vollständig. Bei einem fehlgeschlagenen Lauf wird auch der erste nicht gespeicherte Schritt berücksichtigt. Abgebrochene Läufe und ungeklärte Wiederherstellungen sind ausgeschlossen. Vor Start und Fortsetzung prüft der Dienst den Plan erneut gegen die ursprünglichen Fälle und Bewertungen. Wiederholungen dienen der Fehlerkontrolle und können keine Empfehlung zur Modellübernahme begründen.

## 21.12.2026 – Parametervergleich im Adminpanel

Für freigegebene Prüfungen lässt sich die Basis gezielt mit Varianten eines einzelnen Parameters vergleichen. Zur Auswahl stehen Temperatur, Kontextgröße, GPU-Layer, Denkmodus, Antwortlimit, Top P, Top K und Wiederholungsstrafe. Identische Varianten entfallen. Die GPU-Automatik lässt num_gpu im Modellaufruf aus. Andere Modellparameter, RAG und geografische Einstellungen bleiben unverändert. Die Laufplanung übernimmt keine produktiven Parameter.

## 21.12.2026 – HTTPS-Prüfung beim Fullsetup und Fachprüfung nach Installation

Im Ubuntu-Test war der HTTPS-Port nach der Einrichtung trotz erfolgreicher nginx-Konfigurationsprüfung nicht erreichbar. Nur wenn der Verbindungsaufbau nach dem Deployment mit curl-Code 7 scheitert, prüft das Fullsetup die Konfiguration und den aktiven nginx-Dienst und lädt einmal neu. Anschließend muss derselbe HTTPS-Aufruf samt Zertifikats-, Hostnamen- und Antwortprüfung erfolgreich sein. Bei Zertifikatsfehlern oder unpassenden Antworten gibt es keinen zusätzlichen Reload. Die Prüfung bestehender Domains bleibt unverändert.

Der Ubuntu-Test prüft über den installierten Proxy die gesperrte Ausführung, eine synthetische Fachbewertung, den Revisionskonflikt und den Export ohne Rohantwort und Begründung.

## 21.12.2026 – Fachprüfung im optionalen Benchmark

Mit dem Modulupdate über --mit-benchmark wird ausschließlich das optionale Core-Schema auf Revision 2 angehoben. Die neue Tabelle ki_benchmark_reviews speichert je abgeschlossenem Fall Faktenprüfung, Kontextprüfung, Begründung, Prüfer und Zeitpunkt. Der Laufzeitdienst darf Bewertungen lesen und anfügen. Unveränderte Originalmessungen bleiben erhalten. Die jüngste Revision fließt ohne Rohantwort, Prüferkennung oder Begründung in den Vergleich und Export ein. Technische Ausschlusskriterien bleiben verbindlich. Die Moduldeinstallation entfernt alle Revisionen vor den zugehörigen Ergebnissen. Vor einer Entfernung gewünschte Ergebnisberichte gesondert sichern. Vorhandene Installationen auf Revision 1 können ihre bisherigen Messwerte bis zum Modulupdate weiterhin lesen.

## 21.12.2026 – Kurztests und vollständige Standardläufe für Stabschat und Zusammenfassungen

Das Adminpanel bietet bei gesonderter Ausführungsfreigabe die Auswahl von Aufgabe und Umfang an. Die Textläufe verwenden die vorhandenen ESAS-Vorlagen. Bei Zusammenfassungen formatiert ESAS den Falltext als isolierte Lagemeldung und verwendet die konfigurierten Zusammenfassungsparameter. Für den Stabschat bleibt der Verlauf leer. Die Referenzfakten dienen ausschließlich der Auswertung. Geänderte Vorlagen und abweichende Fallfolgen verhindern die weitere Ausführung. Die technische Prüfung mit vorgegebenen Antworten ersetzt keine fachliche Abnahme.

## 20.12.2026 – Lokale NUC-Nachweise zur Hochwasserübung

Der JSON-Export enthält Laufstatus, Fortschritt und Gesamtumfang. Die Offline-Prüfung in [NUC.md](../modules/ki-benchmark/NUC.md) erfasst auf Wunsch das lokale Hardwareinventar und prüft je Wiederholung 100 geordnete Simulationsschritte mit Versionsbindung und technischen Nachweisen. Sie trennt Messwerte von unbestätigter Herkunft und fachlicher Freigabe. Die NUC-Abnahme und die übrigen Aufgabenarten bleiben gesondert nachzuweisen.

## 20.12.2026 – Fremde Datenbankverbindungen bei der Übungsaufnahme

Die ausdrückliche Bestätigung zum Stillstand externer Schreiber reicht allein nicht aus. Vor und nach dem Erwerb der Datenbanksperren vergleicht der Dienst die PostgreSQL-Verbindungen je Datenbank mit den eigenen Verbindungen des geprüften Pools. Fremde Sitzungen verhindern den Start auch bei gleichem Anwendungsnamen. Der Vergleich erteilt keine zusätzlichen Rechte und beendet keine fremde Verbindung. Er ist eine Momentaufnahme. Die Datenbanksperren bleiben für später aufgebaute Verbindungen maßgeblich. Eine Prüfung aller externen Prozesse außerhalb der Datenbanken bleibt erforderlich.

## 20.12.2026 – Hochwasserübung im Adminpanel

Nur wenn Dienst und Ausführungsfreigabe verfügbar sind, zeigt der Benchmark die getrennte Planung und Laufsteuerung. Das konfigurierte Modell kann mit einem weiteren installierten Modell verglichen werden. Eine Wiederholung enthält 100 Schritte je Modell. Während der Übung zeigt die Ansicht die laufende Prüfung und bietet Pause und kontrollierten Abbruch an. Die serverseitige Prüfung des vollständigen Plans bleibt verbindlich. Der Schalter im Adminpanel erteilt keine Ausführungsfreigabe.

## 20.12.2026 – Langübung in der PostgreSQL-Integrationsprüfung

Die Prüfung des vollständigen Systempakets enthält vor der Deinstallation eine Übung mit 100 vorgegebenen Modellantworten. Sie verlangt eine Pause bei Schritt 25, die Fortsetzung mit einem neuen Übungsdienst, die Abweisung von Schreibversuchen in Config und Geo und den Nachweis der Rücknahme nach jedem Schritt. Nach beiden Teilstrecken prüft sie die Nummernkreise, Einsatz- und Meldungsanzahl sowie die Freigabe aller drei Sperren. Die Prüfung misst keine Modellqualität.

## 20.12.2026 – Steuerung der isolierten Hochwasserübung

Die optionale Admin-API verbindet Planung, Start und Fortsetzung mit der exklusiven Wartung. Eine Sitzung kann während der eigenen Wartung nur Status, Pause und Abbruch ohne Verlängerung der Sitzung nutzen. Bei fehlender Freigabe, aktiver Stabsarbeit, Demo, fehlendem Nachweis zum Prozessstillstand oder laufenden Sicherungen darf keine Modellübung beginnen. Die zusätzliche SQL-Freigabe bleibt ausgeschaltet.

Lokal liefen 100 Schritte mit vorgegebenen Modellantworten, Pause nach 25 Schritten und Fortsetzung mit einem neuen Manager. Die Prüfung verwendete PostgreSQL mit dem vollständigen Core-Schema sowie vereinfachten Config- und Geo-Tabellen mit den echten Wartungstriggern. Schreibversuche in beiden Datenbanken scheiterten während der Übung. Die Geo-Importrolle verlor währenddessen das Verbindungsrecht. Nach der Übung waren alle drei Sperren frei und die Nummernkreise unverändert. Die Abnahme mit vollständigen Zielschemata und realen Modellen steht aus.

## 20.12.2026 – Getrennte Prüfung der 21 experimentellen Katalogfälle

Für die unabhängigen ScenarioPack-Fälle stehen ausschließlich Protokolloperationen zur Verfügung. Die Fälle enthalten keine offenen Bezugsnummern und keine Aufgabenänderungen. Die Prüfung verwirft deshalb unbelegte Effekte, unbekannte Bezüge, Meldungen aktiver Rollen und Antworten außerhalb des vorgegebenen Meldungsrahmens. Die reguläre Simulation und die isolierten Fälle verwenden dieselbe Szenario-Steuerung für ScenarioPack. Ein interner Adapter erzeugt die experimentellen Eingaben mit den ESAS-Vorlagen. Ein unvollständig konfigurierter Prüfpfad kann keinen Modellaufruf auslösen. Der bestehende Einzelaufruf ohne Aufgabenabfrage übergibt wieder ausschließlich den Arbeitsbereich und die Boardsperre.

Die Vergleichstabelle trennt die beiden Betriebsarten. Neue Simulationsergebnisse enthalten die Phase auch in CSV und JSON. Lokal wurden 21 Fälle mit separatem Worker, vorgegebenen Modellantworten und der realen PostgreSQL-Core-Anwendung geprüft. Jede einzelne Meldung wurde nach der Anwendung zurückgerollt. Eine vollständige Simulation mit Weltfortschreibung oder echten Modellen wurde damit nicht nachgewiesen. Die produktive Ausführung bleibt gesperrt.

## 20.12.2026 – Aufgaben als Lesekontext der Hochwasserübung

Die Hochwasserübung liest die Aufgabenboards aktiver Rollen gemeinsam in der gesicherten Core-Transaktion. Der ESAS-Komprimierer filtert die offenen Aufgaben. Aufgabenkennungen, Anlagen und personenbezogene Metadaten werden nicht als eigene Felder in den Modellkontext aufgenommen. Die KI kann damit keine Aufgaben anlegen, bearbeiten oder abschließen. Ein geänderter Aufgabenstand verhindert die Fortsetzung mit der alten Vergleichsbasis.

Lokaler Funktionsnachweis mit PostgreSQL 16.6, allen 33 Core-Migrationen, eingeschränkten Laufzeitrollen und einer Core-Verbindung im Pool. Der Manager speicherte mit simuliertem Ollama 100 Ergebnisse, pausierte nach Schritt 25 und setzte mit einem neuen Manager fort. Die operative Anzahl von Einsatzstellen und Protokolleinträgen sowie beide Nummernkreise blieben unverändert. Geprüft wurden auch die wiederholte SQL-Entfernung und die deaktivierte Neuinstallation ohne alte Läufe. Für Config kamen nur die Modultabellen zum Einsatz. Die Prüfung umfasst weder das vollständige Drei-Datenbank-System noch die Modellqualität oder die Hardwareabnahme.

## 20.12.2026 – Interner Übungsmanager, Antwortbeginn und begrenzte Exporte

Der interne Manager verbindet die konfigurierte Planung mit der exklusiven Aufnahme, der Hochwasserübung und dem separaten Worker. Er prüft die gespeicherte Übungsfolge vor dem Start unter der Sperre. Ein Neustart verwendet den bestätigten Fortschritt. Der Dienst und das Adminpanel dürfen noch keine Ausführung freigeben. Im Integrationstest sind Modellserver, Core-Probe und Datenhaltung simuliert.

Die Zeit bis zum ersten sichtbaren Antwortteil (TTFT) beginnt beim Absenden der Modellanfrage. Interne Denktexte zählen nicht. Ohne Zwischenantwort bleibt der Wert unbekannt. Unvollständige Datenströme und doppelte Enden werden abgewiesen. PDF-, JSON- und CSV-Exporte verwenden die reduzierte Datenbankabfrage des Vergleichs ohne Rohantworten und gespeicherte Simulationsverläufe. Bei Lücken oder unpassendem Fortschritt wird keine Datei ausgegeben.

## 20.12.2026 – Zusammenhängende Hochwasserübung für den KI-Modellbenchmark

Der Langzeittest plant je Modell, Profil und Wiederholung 100 aufeinanderfolgende Schritte im Abstand von fünf simulierten Minuten. Die fiktive Übung umfasst zehn Orte mit je fünf Lageänderungen und fünf Rückfragen. Sie zählt getrennt vom Standardkatalog. Der interne Übungsadapter verwendet die ESAS-Operationsvorlagen, den aktuellen Zeittrigger und die komprimierten Core-Projektionen von Einsatzstellen und Protokoll. Die Geschäftszahl bleibt über die Rückrollung hinweg als Bezug erhalten. Referenzantworten und spätere Meldungen gelangen nicht in die Eingabe. Bei geänderten Vorlagen, aktiven Rollen oder Kontextgrenzen verweigert der Adapter die Fortsetzung.

Der Test mit zwei Worker-Prozessen simuliert Core und Modellserver. Er prüft die Unterbrechung nach 50 Schritten, die Wiederaufnahme und beide Entladungen. Aufgaben, externe Wissensquellen, die Freigabe über das Adminpanel und der Nachweis mit einem realen Modell auf dem Zielgerät sind noch offen.

## 20.12.2026 – Vergleichsbasis über Modell- und Profilwechsel

- **Umsetzung (AP4):** Eine neue Langzeit-Modell-/Profil-/Wiederholungssequenz muss den ersten bestätigten Checkpoint des gesamten Laufs als Vergleichsbasis verwenden, auch nach Pause oder Prozessneustart. Der Core prüft die ursprüngliche Ausgangskennung erneut; kein Übernehmen des Operationsverlaufs eines anderen Modells. Fehlende, unpassende oder veränderte Basis verhindert einen neuen Vergleich. Die fachliche Prompt-/Kataloganbindung und Zielsystemabnahme bleiben offen.

## 20.12.2026 – Wiederaufnahme bestätigter normaler Simulationsschritte

- **Umsetzung (AP3/AP4, in Arbeit):** Ein Core-seitiger Sequenzprovider rekonstruiert zuvor bestätigte Operations-Schritte in derselben exklusiv verriegelten Rollback-Transaktion über die produktive Schema-/Rollenprüfung und die SQL-Fachkommandos. Die unveränderte Ausgangslage und der kanonische fachliche Zustand werden per Digest gebunden; dynamische Revisionskarten werden aus dem rekonstruierten Zustand ermittelt, insbesondere wenn SQL Protokoll-UUIDs neu vergibt. Frühere bestätigte Rollen werden je Wiedergabeschritt berücksichtigt; aktuelle Rollen werden vor und nach Anwendung geprüft. Unbestätigte oder abweichende Wiedergaben führen nicht zu einem Checkpoint. Der optionale Kontextprovider bindet Lauf, Sequenz, Fach-Scope und eingefrorenen Schrittzeitpunkt; der Promptresolver erhält den realen Core-Snapshot und nur bestätigte Operationen werden dem Verlauf hinzugefügt. Die vollständige fachliche Prompt-/Kataloganbindung, UI-Laufsteuerung und 100-Schritte-Zielsystemabnahme bleiben offen.

## 20.12.2026 – Autoritative Core-Kontextaufnahme für Simulationsproben

- **Umsetzung (AP3/AP4, in Arbeit):** Der strikt validierte Core-Simulationsdienst kann den aktuellen Einsatzstellen- und Meldungsstand und dessen tatsächliche Kennungen/Revisionen im selben exklusiv verriegelten SQL-Transaktionsbereich erfassen. Eine optionale Post-Anwendungsaufnahme liefert die nach den Core-Kommandos tatsächlich vergebenen IDs und Geschäftsnummern, nicht aus Modelltext abgeleitete Werte. Die Rollback-Probe gibt den Snapshot ausschließlich nach bestätigter Rückrollung aus; bestehende Aufrufer bleiben unverändert. Der Modell-Worker erhält bei Einzel- und Langzeitschritten ausschließlich die Bestätigungen und Zählwerte, nicht den Core-Snapshot oder die kanonischen Operationsdaten. Kein neuer HTTP-Pfad, keine Freigabe des produktiven Modelllaufs. Reproduzierbare Wiederaufnahme des Zustands in Folgeschritten und Zielsystemabnahme bleiben offen.

## 20.12.2026 – Dynamische Referenzen in Langzeitschritten

- **Umsetzung (AP4):** Der Core-Kontextprovider muss je Langzeitschritt einen separaten typgeprüften Validierungssnapshot (aktive Rollen, Einsatzstellen-IDs, Protokollnummern, Aufgaben-IDs) bereitstellen. Dieser ersetzt die statischen Referenzlisten für die Vorvalidierung im Worker; der Testfall und die autoritative Core-Rückrollprüfung bleiben unverändert. Ohne gültigen Snapshot findet keine Inferenz statt. Revisions- und Anwendungsmetadaten verbleiben im Core. Der fortlaufende Provider selbst und die Zielsystemabnahme bleiben offen.

## 20.12.2026 – Abschlussnachweis bei offenen Core-Anfragen

- **Umsetzung (AP1/AP4):** Der Core zählt pro Worker-Auftrag noch laufende IPC-Anfragen. Eine vorzeitige Erfolgsmeldung oder Fehlermeldung bei offener Core-Anfrage führt zu unbestätigtem Modellzustand, Prozessbeendigung und Recovery statt zu einem Checkpoint oder einer Freigabe. Späte Provider-Antworten werden nicht mehr an den beendeten Auftrag weitergegeben. Der bestehende Wartungsmarker schützt weiterhin vor unbestätigten Rückroll- bzw. Bereinigungszuständen.

## 20.12.2026 – Fortlaufender Simulationskontext im separaten Benchmark-Worker

- **Umsetzung (AP4, in Arbeit):** Der Worker-Transport bietet Langzeitschritte nur bei vollständig konfiguriertem Core-seitigem Kontext- und Fortschreibungsprovider an. Ein neuer Worker erhält über den Runner den zuvor gespeicherten Kontext; die Anwendung und der Rollback werden vom Core bestätigt. Der unveränderte Kontext wird bei Schemafehlern oder fachlich abgewiesenen Operationen weitergeführt. Nur bestätigte kanonische Anwendungsoperationen dürfen den isolierten Kontext fortschreiben. Die Fortschreibung ist Teil des zeitlich begrenzten Worker-Auftrags und ein fehlender Nachweis führt zur Recovery. Keine Freigabe des produktiven Ausführungswegs: Der fachliche Provider und die reale 100-Schritte-Abnahme bleiben offen.

## 20.12.2026 – Lesender Zugriff auf den KI-Modellbenchmark bei Master-Lock

- **Umsetzung der bestehenden Vorgabe:** Die Modulerkennung über die lesende Worker-Konfiguration erfolgt unabhängig von der entsperrungspflichtigen Rollenabfrage. Bei aktivem Master-Lock bleiben Katalog, Laufhistorie und Ergebnisexporte für Administratoren erreichbar. Änderungen und der Modulschalter bleiben bis zur bestätigten Entsperrung gesperrt. Kein Start eines Modelllaufs und keine Änderung der Serverberechtigungen.

## 19.12.2026 – KI-Modellbenchmark separat deaktivieren

- **Vorgabe:** Administrative Deaktivierung und vollständige Deinstallation sind getrennte Vorgänge. Ohne Zusatzmodul sollen keine Modulaufrufe stattfinden.
- **Umsetzung:** Die bestehende Admin-Antwort zur Worker-Konfiguration meldet den verfügbaren Modulstatus. Administratoren können bei entsperrtem Master-Key den Katalog und die Ergebnisse deaktivieren und wieder freigeben. Die Einstellung und die letzte Änderung werden in Config gespeichert. Die Ausführungsberechtigung und die produktiven Modelle bleiben unverändert.

## 19.12.2026 – Exklusive Wartung bei laufenden Scan-Aufträgen

- **Vorgabe:** Die Wartung darf nicht gleichzeitig mit einem Scan oder einer KI-Auswertung schreiben.
- **Umsetzung:** Die Eintrittssperre umfasst einen gesamten Scan-Auftrag mit allen Seiten, der Handschrifterkennung und dem abschließenden Entladeversuch. Auch die manuell wiederholte Auswertung bleibt bis zum Abschluss registriert. Neue Aufträge werden während der Wartung abgewiesen. Die Sperre gilt ebenso für die Rücksicherung ohne installiertes Benchmark-Modul.

## 19.12.2026 – Modellbenchmark nach der Umstellung der KI-Einstellungen

- **Referenzmessung:** Die Laufplanung berücksichtigt den gespeicherten Denkmodus je Aufgabe und die Fähigkeiten des jeweiligen Modells. Die Auswahl der Testvarianten darf die Referenz nicht umdefinieren. Bei aktivem Denkmodus entfallen dieselben Stoppzeichen wie in ESAS. Eine Antwort mit bloßem Denktext gilt als Fehler.
- **Betrieb:** Das optionale Modul ändert keine produktiven KI-Einstellungen. Die Admin-Hilfe beschreibt die Prüfung und den Wiederanlauf nach einem Abbruch im Wartungsmodus.

## 19.12.2026 – KI-Modelle, Einstellungen und Denkmodus

- **Vorgabe:** Die empfohlenen Modelle und Einstellungen für den Referenz-NUC umsetzen. Der Denkmodus der Modelle ist über das Adminpanel optional.
- **Grund:** Simulation und Lageanalyse verwendeten ein zweites großes Modell, das mit dem Chat-Modell um 8 GB VRAM konkurrierte. Denkfähige Modelle überlegten ungefragt vor jeder Antwort. Das Modell der Wissenssuche war auf Englisch ausgelegt.
- **Umsetzung:** KI-Profil `gpu`: `gemma4:26b` für alle Textaufgaben, `qwen3-vl:8b` für den Scan; alle Profile: `bge-m3` für die Wissenssuche. Denkmodus je KI-Aufgabe, Standard aus. Ein Update ändert Modelle und Werte bestehender Installationen nicht; umgestellt wird mit `fullinstall.sh --nur-modelle`. Adressen, POI und Gebäude bleiben außerhalb des Wissensindex (PostGIS).

## 14.12.2026 – Filmauswahl im Demomodus bei Anmeldung

- **Vorgabe:** Die Filmauswahl bei LtStb und S2 darf nicht durch den automatischen Wechsel zur Arbeitsansicht verschwinden.
- **Umsetzung:** Die Zwischenroute `#/start` bietet die Filmauswahl noch nicht an. Erst am endgültigen Ziel wird sie einmal je Anmeldung geöffnet und als angeboten markiert. Bestehende Filmdateien und Berechtigungen bleiben unverändert.

## 14.12.2026 – Katastrophenkategorien vom Einsatzboard trennen

- **Vorgabe:** Stabsbeginn und Checklisten verwenden einen eigenen, administrierbaren Katalog breiter Katastrophenkategorien, keine Alarmstichwörter des Einsatzboards.
- **Umsetzung:** Config v43, getrennte Kataloge; historische Szenarien und Checklistenvorlagen bleiben unverändert. Nicht mehr zugeordnete Vorlagen bleiben sichtbar und können neu zugeordnet werden. Die allgemeinen Stabsbeginn-Vorlagen bleiben unverändert wirksam.

## 14.12.2026 – Checklisten importieren und exportieren

- **Vorgabe:** Rollenbezogene CSV-/JSON-Übertragung, Pflicht-Probelauf, Ergänzen oder Ersetzen nur mit Bestätigung.
- **Umsetzung:** Server validiert alle Zeilen und den Katalog, prüft Versionsstand des Probelaufs und schreibt transaktional mit Audit. Keine Änderung anderer Rollen oder des Einsatzartenkatalogs.

## 14.12.2026 – Wiederkehrende Checklistenaufgaben

- **Vorgabe:** Folgeaufgabe erst beim Erledigen mit Frist im bestehenden Takt; keine Zeitgeber und keine Doppelten.
- **Umsetzung:** Statuswechsel und Folgeaufgabe in derselben Core-Transaktion, aktuell aktive Vorlage wird gelesen; Ende über Schaltfläche, Stabsende oder Löschen. Wiederaufnahme eines alten Durchgangs startet keine neue Serie.

## 14.12.2026 – Ausgabe der Checklisten

- **Vorgabe:** Jeder aktive Eintrag wird beim Stabsbeginn eine eigene Rollenaufgabe; keine doppelten Aufgaben, auch beim Wiederholen der Ausgabe.
- **Umsetzung:** Gebündelte Core-Transaktion im neuen aktiven Scope, deterministische Auftrags-ID je Einsatz/Eintrag/Durchgang; Ausgabefehler hindert den Stabsbeginn nicht. LtStb/Admin können erneut ausgeben.

## 14.12.2026 – Rollenbezogene Checklisten

- **Vorgabe:** Checklisten je Einsatzart und Rolle im Adminpanel pflegen, je Eintrag eigene Aufgabe; Fristen, Aktivität und Wiederholungsintervall konfigurierbar.
- **Umsetzung:** Config v42, transaktionale Speicherung und Audit der Vorlagen; keine Vorlagen vorgegeben. Katalogentfernung lässt bestehende Vorlagen stehen und kennzeichnet sie.

## 14.12.2026 – Einsatzart beim Stabsbeginn

- **Vorgabe:** Einsatzart aus dem bestehenden Katalog wählen; Ausgangslage bleibt Freitext.
- **Umsetzung:** Einsatzart und Ausgangslage werden getrennt gespeichert. Katalogauswahl auch bei laufender Änderung der Art des Ereignisses; keine Migration alter Einsätze. Unverändert mitgesendete historische Werte und die Anzeige „Unbekannt“ überschreiben die gespeicherte Einsatzart nicht. Die ETB-Startmeldung enthält die Einsatzart.

## 14.12.2026 – Weitere Schaltflächen nach Berechtigung (PR #1032)

- **Vorgabe:** Auch andere Schaltflächen auf die passenden Rechte prüfen.
- **Umsetzung:** Einsatzboard (PDF, Import, Anlage, Reset, Kartenstärke), Meldestelle (Anlage, Speichern/Drucken, Erledigt, Einsatzführung), Aufgabenboard (Anlage, Status und Meldung aus Aufgabe), Dateiablage (Hochladen, Neu, Umbenennen, Freigabe, Löschen). Bestehende Rechte, Ausnahmen und reine Lesefunktionen bleiben erhalten.

## 14.12.2026 – Einsatz-Info: Schaltflächen nach Berechtigung

- **Vorgabe:** Schaltflächen nur anzeigen, wenn der Benutzer das passende Recht besitzt.
- **Umsetzung:** Mail senden, Bild anfordern und Drucken nur mit Einsatzboard-Bearbeitungsrecht; Bearbeiten bleibt an dasselbe Recht und die Bearbeitbarkeit der Kachel gebunden. ETB-Übernahme weiterhin separat über die ETB-Zugriffsprüfung; S6-Kontaktmodus unverändert. Keine Änderung der Rollen- oder API-Freigaben.

## 14.12.2026 – Arbeitsansichten: Panelhöhen speichern

- **Vorgabe:** Manuelle Panelgrößenänderungen müssen gespeichert werden.
- **Umsetzung:** Panelhöhen werden im persönlichen Layout über **Layout speichern** mitgespeichert; Standardlayout wiederherstellen entfernt die individuellen Höhen. Vorhandene Layouts bleiben kompatibel.

## 14.12.2026 – Arbeitsansichten: Stab/BAWZ-Umschalter

- **Vorgabe:** Den Umschalter nur anzeigen, wenn er in der aktuellen Ansicht sinnvoll ist.
- **Umsetzung:** Nur in der Gesamtansicht oder bei sichtbarem Einsatzboard, Abschnittskacheln oder S6-Kontaktübersicht; beim Ausblenden bzw. Maximieren anderer Panels dynamisch anpassen; gespeicherte Wahl unverändert.

## 14.12.2026 – S5: E-Mail-Postfach in der Arbeitsansicht (PR #1030)

- **Vorgabe:** In S5 ausschließlich den Zugriff auf das bestehende E-Mail-Postfach ergänzen; keine Social-Media-Integration.
- **Umsetzung:** Rollenbezogenes, auswählbares Postfach-Panel nur für S5; vorhandene E-Mail-Funktionen, Zugriffsrechte und separater Postfachzugang bleiben erhalten.

## 14.12.2026 – Arbeitsansichten: kompakte Panelsteuerung (PR #1030)

- **Vorgabe:** Steuerung platzsparend; Panelhöhe per Ziehen am unteren Rand statt Plus/Minus verändern. Maximieren/Wiederherstellen und Ausblenden als kleine Symbolschaltflächen mit Hover-Hinweis.
- **Vorgabe:** Der Spaltentrenner darf nicht über geöffneten Dialogen erscheinen.
- **Umsetzung:** Höhen-Ziehgriff mit Maus- und Tastaturbedienung; bestehende Panelanordnung, Berechtigungen und Drag-and-drop erhalten.

## 14.12.2026 – S1: Kräfteübersicht und Bereichskacheln (PR #1030)

- **Vorgabe:** „Aktuell Beteiligt“ summiert nur Im Einsatz, Bereitstellungsraum, Reserve und Sonstige (Mannschaft und Fahrzeuge). Frei verfügbar neben Erfasste Fzg.; Nicht verfügbar ganz rechts.
- **Vorgabe:** Alle kompakten Bereichs- und Abschnittskacheln zeigen Fzg., Mannschaft und zugeordnete Farbe; „Nur Ansicht“ entfällt. Such- und Filterleiste direkt über die Tabelle.
- **Umsetzung:** Bestehende Summenregeln und Rahmenfarbe des Einsatzboards verwenden; Berechtigungen und Drag-and-drop unverändert, Anzeige unabhängig von Suchfiltern.

## 14.12.2026 – S6: Einsatz-Info und Kontaktpflege nach Berechtigung

- Für S6 ohne Einsatzboard-Schreibrecht sind nur Verantwortlicher und Kontaktmöglichkeit bearbeitbar; weitere Einsatz-Info-Aktionen entfallen. Mailversand der Einsatzkarte, Bildanforderung und serverseitiger Druck werden am API-Endpunkt für S6 ohne Board-Schreibrecht abgelehnt. S6 mit eigenem Board-Schreibrecht oder einer entsprechend berechtigten weiteren Rolle hat in Arbeits- und Gesamtansicht die regulären Kachelaktionen; die Kontaktübersicht und das Telefonsymbol bleiben auf die Kontaktpflege beschränkt. Die Kontaktübersicht startet mit dem Filter **Handlungsbedarf**. Andere Arbeitsbereiche bleiben unverändert.

## 13.12.2026 – Pflichtgrund bei Nicht-Verfügbarkeit (PR #1028)

- **Vorgabe:** Beim Nicht-Verfügbar-Stellen einer Gruppe oder Einheit muss ein Grund erfasst werden, unabhängig von der optionalen Dauer.
- **Umsetzung:** Pflichtfeld mit maximal 500 Zeichen, serverseitig geprüft; bei Abbruch oder leerer Eingabe bleibt der Status unverändert. Grund wird gespeichert und in der Kräfteverwaltung sowie im Einsatzboard angezeigt. Nach Wiederverfügbarkeit wird er nicht mehr als aktueller Grund angezeigt; die Historie bleibt erhalten.

## 12.12.2026 – Exklusive KI-Benchmark-Wartung (PR #1007, in Arbeit)

- Ein persistierter exklusiver Wartungsmarker verhindert den normalen Serverstart sowie die Freigabe eines rückgesicherten Core-Datenbestands. Ein Datenbank-Lesefehler darf die Sperre nicht umgehen.
- Der Marker wird nicht automatisch gelöscht. Die administrative, nachgewiesene Wiederherstellung und der Benchmark-Start im Server sind noch nicht angebunden.
- Ohne Wartungsmarker bleibt der reguläre Serverstart unabhängig vom optionalen Benchmark-Modul möglich.

## 11.12.2026 – KI-Chat und lagebezogene Handlungsvorschläge (PR #1006)

- Explizite Geo-Listen und POI-Zählungen anhand des angefragten Gebiets, mit tatsächlicher Gesamtzahl und Seiten zu je 500 Einträgen; keine Kürzung durch das Sprachmodell.
- Alle Handlungsvorschläge müssen auf konkreten aktuellen, rollenspezifischen Handlungsbedarf zurückführbar sein. Keine Mindestanzahl, keine redundanten Routineaufgaben; konkrete Gefahrenhinweise und sicherheitskritische Datenlücken berücksichtigen.
- Explizite Handlungsvorschlagsregeln als bestätigungspflichtiges Rollenwissen speichern; Config bleibt schreibgeschützt.

## Übersicht: Was löscht welche Aktion?

| Aktion (Adminpanel) | Einsatzboard, Einheiten, GPS | Einsatztagebuch (ETB) und Geschäftsbuch | Konfiguration, Benutzer, Dateiablage, Postfächer |
|---|---|---|---|
| Archiv | bleibt (nur ZIP-Erstellung) | bleiben | bleiben |
| Board zurücksetzen | **endgültig gelöscht** | bleiben | bleiben |
| Initialsetup | **gelöscht** (vorher ZIP-Archiv) | **gelöscht** (vorher ZIP-Archiv) | bleiben |

## 10.12.2026

### Videohilfe: Zuständigkeit nach SKKM, Anfangsanimation, themengerechte Inhalte

- **Vorgabe:** Jedes Video beginnt mit einer kurzen Animation. Sie zeigt den betroffenen Stabsmitarbeiter am Computer. Alle Themenvideos (außer den Meldewegen) erklären zu Beginn, welche Stabsstelle laut SKKM für das Thema zuständig ist. Sätze wie „Das ist eine Simulation“ dürfen im Sprechertext nicht vorkommen. Erste Wörter dürfen nicht abgeschnitten sein. Schlussanimationen, die nicht zum Thema passen, entfallen. Fachlich gilt:
  - S3 führt das Einsatztagebuch und die Einsatzstellen.
  - S1 führt die Stärkenübersicht.
  - S2 führt das Lagebild und die Lagekarte.
  - S6 pflegt die allgemeinen Kontakte.
  - Jede Stabsstelle hat ein eigenes Postfach und kann die Dateiablage nutzen.
- **Umsetzung:** `person_scenes.INTRO` enthält Anfangsanimation und Zuständigkeitstext für alle 22 Videos. `final_candidate.LEAD_SILENCE` setzt 0,45 s Ruhe vor jeden Satz. Die Themenaufnahmen (`e2e/video-hilfe/pilot.spec.mjs`) wurden nach der Anwenderprüfung überarbeitet: Lagekarte, ETB durch S3, E-Mail mit Anhang, Ordner und Upload, Beispielkontakte, vollständiger Meldeweg in Film 15. Für die Aufnahmen hat S3 in der Testumgebung das Recht „Protokolle bearbeiten“. Die Standardrechte von ESAS bleiben unverändert.

### Videohilfe: ruhiges Lerntempo, ausführliche Erklärung, unveränderter Bildausschnitt

- **Vorgabe:** Alle 22 Hilfevideos (15 Themen und sieben Meldewege) ruhiger und ausführlicher erklären. Die Bildgröße muss während der gesamten Bedienung gleich bleiben. Keine wechselnden Zoomstufen, keine abgeschnittenen Formularränder; Untertitel dürfen keine Eingabefelder überdecken. Originaloberfläche, animierte Personenszenen, deutsche Sprecherstimme und fiktive Übungsdaten bleiben verbindlich.
- **Umsetzung im laufenden PR:** Einheitlicher Aufnahme-Viewport 1920 × 1080, Gerätefaktor 1, feste unverzerrte Bildfläche, bewusste Klick- und Lesepausen, ausführlichere fachliche Erklärungen sowie zeitlich nachvollziehbare Einzelbildaufnahmen. Neue MP4/VTT erst nach Neuaufnahme, Vertonung, Animationseinbau und Sichtprüfung ersetzen; bisherige Filme sind bis dahin Vorversionen.

## 09.12.2026

### Videohilfe für den operativen Anwenderbetrieb

- **Vorgabe:** Themenbezogene Hilfevideos in der aktuellen ESAS/EINFO-Oberfläche, deutsche Sprecherstimme und Untertitel, als eigenständige lokal abspielbare MP4-Dateien mit WebVTT-Untertiteln, außerhalb der Anwendung. Keine Integration in EINFO/ESAS (keine Änderung der Oberfläche oder PDF-Hilfen). Ausschließlich Anwenderbetrieb; kein Adminpanel, keine Installation, Konfiguration, Datensicherung oder Wiederherstellung.
- **Umsetzungsstand:** [Produktions- und Abnahmeplan](video-hilfe/README.md); Aufnahmen in separater isolierter Testumgebung; Ablage ausschließlich in docs/video-hilfe/videos. Veröffentlichung erst nach vollständiger fachlicher und medialer Abnahme.

### Meldezettel-Scan: Handschriftliche Ergänzung auf gedruckter Meldung

- Handschrift unter dem gedruckten Meldungstext im Feld Information/Auftrag auch beim erneuten Scan erkennen und separat zur Prüfung anbieten. Beim erneuten Scan vorhandenen Drucktext abgleichen; nur neue Handschrift im ursprünglichen Feld Information/Auftrag anhängen, nach Prüfung des Vorschlags; Korrektur oder manuelles Abtippen ausschließlich im Originalfeld, kein zusätzliches Eingabefeld. Rückmeldung 1 unverändert lassen. Normale Kernfeldsperre bleibt bestehen; Ausnahme nur bei geprüftem Scan-Bezug, identischer Meldungs-ID und unverändertem bisherigen Text. Beim Druck und in der Meldung leere Von-/Kanal-Felder dürfen direkt ergänzt werden. Übereinstimmende vollständig erkannte Feldwerte nicht nochmals vorschlagen; Abweichungen und unsichere Vorschläge weiterhin anzeigen. Empfänger und Erledigt-Häkchen erst nach Laden unter Bearbeitungssperre übernehmen, bestehende Empfänger bewahren; auch bei verzögertem Laden und Speichern müssen alle gesetzten Häkchen erhalten bleiben. Der Hinweis entspricht dem tatsächlichen Formularstand.
- Bei neuen Ausdrucken wird die Drucktextgrenze gespeichert. Ältere Ausdrucke mit eindeutig getrenntem Druckblock können weiterhin ausgewertet werden; bei Mehrdeutigkeit die ganze Seite prüfen.

### Meldezettel-Scan: Vorschläge beim Neuanlegen
- Vollständige, im Formular übernommene KI-Werte nicht als Vorschläge anzeigen, auch nicht bei anschließender manueller Korrektur. Teilvorschläge und Abweichungen bis zur expliziten Übernahme anzeigen; nach Klick auf Übernehmen ausblenden, auch bei erneutem KI-Ergebnis. Protokollnummer niemals als Handschrift-Vorschlag auswerten, anzeigen oder übernehmen (auch alte Scan-Eingänge); ZU bleibt separat. Nummernvergabe ausschließlich serverseitig.

### Meldezettel-Scan: Handschrifterkennung (09.12.2026, PR #989)

- Alle beschriebenen Felder lesen; leere, unleserliche, ungültige oder abgeschnittene Modellantworten nicht als Erfolg behandeln. Erneut mit empfindlicherer Kontrastaufbereitung versuchen; mehrzeilige Meldungstexte bei eindeutig erkennbaren Zeilengrenzen zusätzlich einzeln lesen.
- Teilvorschläge kennzeichnen, nicht automatisch vorbefüllen. Wiederanlauf nach Fehlern erhält erfolgreiche Vorschläge. Technische Diagnose je Versuch (Feld, Verfahren, Ergebnis, Dauer, Ausgabetokens) ohne Bilder/Meldungstexte. Manuelle Prüfung und Speichern durch Meldestelle bleiben verpflichtend.
- Abnahme mit identischem Scan und tatsächlichem Vision-Modell am KI-Server: Vollständigkeit und Richtigkeit aller Felder prüfen (lokale Mock-Tests ersetzen diese Abnahme nicht).

### Meldezettel-Scan: PDF-Dateien

- **Vorgabe:** Das Einlesen muss auch mit PDF funktionieren.
- **Umsetzung:** Upload im Scan-Eingang nimmt JPEG, PNG und PDF an; ein PDF wird am Server Seite für Seite mit
  300 dpi in Bilder umgewandelt (je Seite ein Eintrag). Der Netzwerkscanner liefert PDF, wenn er kein JPEG anbietet.
  Unterstützt werden auch Schwarz/Weiß-PDFs von Multifunktionsgeräten (CCITT, JBIG2; „hochkomprimiertes PDF“).

### Meldezettel-Scan: Vorrang auf der GPU

- **Vorgabe:** Läuft der Scan (Handschrift mit KI) auf dem NUC, hat das geladene Chat-Modell Nachrang und muss
  entladen werden. Wird das Chat-Modell wieder benötigt, ist das Scan-Modell zu entladen – aber erst, wenn die
  Scan-Aufträge abgearbeitet sind.
- **Umsetzung:** Vor jedem Feld entlädt der Scan alle anderen Modelle auf seinem Ollama-Server; nach dem letzten
  Zettel der Warteschlange entlädt er das Vision-Modell. Chatbot-Anfragen (Chat, Lageanalyse, Simulation) an
  denselben Ollama-Server warten, solange Scan-Aufträge laufen oder warten (höchstens 10 Minuten), und entladen danach
  ein noch geladenes Scan-Modell. Liegt der Scan auf einem anderen KI-Rechner, gibt es keine Wartezeit.

### „Ins ETB übernehmen“ übernimmt die Daten

- **Vorher:** Der Button öffnete einen leeren ETB-Eintrag mit Verweis auf die GZ; Information und Grund waren
  eigenständig zu erfassen, der Betreff wurde bewusst nicht kopiert.
- **Vorgabe:** Beim Button „Ins ETB übernehmen“ müssen die Daten übernommen werden.
- **Umsetzung:** Der neue ETB-Eintrag ist vorbefüllt – aus einer Meldung mit Richtung, Absender/Empfänger, Betreff
  und Information sowie Datum/Uhrzeit als Ereigniszeit, aus einer Einsatzstelle mit Typ, Titel, Adresse und Notiz.
  Der Verweis (GZ bzw. Einsatzstelle) bleibt; alle Angaben sind vor dem Speichern änderbar, nach dem Speichern wird
  nicht erneut vorbefüllt.

### Meldezettel-Scan: QR-Code rechts unten

- **Vorgabe:** Der QR-Code gedruckter Meldungen muss rechts unten stehen (Beispiel des Anwenders: in der
  Bestätigungszeile neben dem Winkel rechts unten).
- **Umsetzung:** QR-Code (10 mm) rechts in der Bestätigungszeile, mit Ruhezone zum Eckwinkel; das Blatt wird dadurch
  nicht höher. Der QR-Inhalt ist kompakt („MZ2/E/<Nr>/<Blatt>“, nur Großbuchstaben/Ziffern), damit der kleine Code
  mit 21×21 Modulen auskommt; ältere Inhalte werden weiterhin gelesen. Lage beim Einlesen: Ecke mit QR-Code =
  „rechts unten“. Scan-Layout-Version 3 – zuvor mit Passmarken gedruckte Meldungen neu drucken. Empfohlen sind
  300 dpi.

### Ausdruck: Bestätigungszeile ohne Vordruck, solange nicht bestätigt

- **Vorgabe:** Ist eine Meldung noch nicht bestätigt, darf in der Bestätigungszeile nur „Bestätigt durch:“ stehen –
  auch beim Druck aus der Meldestelle.
- **Umsetzung:** Unbestätigte Meldungen und das Leerformular drucken „Bestätigt durch:“ mit einer leeren Linie zum
  händischen Abzeichnen statt „Bestätigt durch: LtStb (Leiter Stab)“. Bestätigte, manuell abgezeichnete und direkt
  kommunizierte Meldungen zeigen wie bisher den jeweiligen Vermerk.

### KI-Situationsanalyse: Fragen-Chat als Dialog

- **Vorgabe:** Der Fragen-Chat ist als Dialog darzustellen – Frage, Antwort, Frage, Antwort und danach wieder die
  Eingabemöglichkeit für eine neue Frage. Im Chat sind die Schaltflächen „Hilfreich“/„Nicht hilfreich“ nicht
  notwendig. Bedienelemente des Panels dürfen nicht von den runden Schaltflächen am rechten Rand überdeckt werden.
- **Umsetzung:** Fragen stehen rechts, Antworten links in zeitlicher Reihenfolge; eine laufende Antwort erscheint im
  Dialog, das Eingabefeld steht immer darunter. Die Rückmelde-Schaltflächen gibt es nur noch bei den
  Handlungsvorschlägen. Das Panel endet rechts vor den runden Schaltflächen. Ergänzt die Vorgabe „Zusammenhängende
  KI-Gespräche“ (08.12.2026).

### Wetter-Gebiet über Gemeinden: Raster und Gemeindezuordnung

- **Vorgabe:** Gewählte Gemeinden (z. B. St. Urban) müssen in der Karte erscheinen; die Wetterdaten sollen bei einem
  Gebiet über Gemeinden nicht mehr das ganze umgebende Rechteck abdecken.
- **Umsetzung:** Das Wetter-Raster umfasst nur Rasterzellen über den gewählten Gemeinden plus eingestelltem Rand
  (0 km = genau die Gemeinden); ohne Gemeindegrenzen in PostGIS bleibt das Rechteck. Gemeindenamen werden unabhängig
  von der Schreibweise zugeordnet („Sankt Urban“ in der Gemeindeliste = „St. Urban“ bei GeoSphere).

### Meldezettel-Scan: Passmarken als Winkel auf den Rahmenecken

- **Vorgabe:** Die Passmarken sollen als Ecken im Formularrand dargestellt werden.
- **Umsetzung:** Statt der vier Quadrate trägt der Formularrahmen an seinen vier Ecken dicke Winkel (Schenkel 10 mm,
  Stärke 2 mm); Bezugspunkt ist die äußere Spitze. Der Rahmen hat beim Druck mit Passmarken eckige statt runde Ecken.
  Der QR-Code gedruckter Meldungen liegt im Kopfbereich links unter dem Titel, er bestimmt die Lage des Blatts
  („links oben“). Die Erkennung blendet dünne Linien aus und wertet nur die dicken Winkel aus; Blätter dürfen auch quer
  oder kopfüber eingelegt werden. Ausdrucke mit den bisherigen Quadraten (nur seit 08./09.12.2026) müssen neu gedruckt
  werden (Layout-Version 2). Löst die Platzierung der Marken im folgenden Eintrag ab.

### Meldezettel-Scan: Leerformular ohne QR-Code, Passmarken ohne Platzverlust

- **Vorgabe:** Der Druck des leeren Meldezettels darf keinen QR-Code enthalten. Die Passmarken sind so zu platzieren,
  dass kein Platz verloren geht.
- **Umsetzung (Platzierung abgelöst, siehe oben):** Passmarken liegen in ohnehin freien Flächen (Kopfbereich links unten und rechts oben,
  Bestätigungszeile links und rechts); das Informationsfeld behält seine 100 mm. Gedruckte Meldungen tragen den
  QR-Code im Kopfbereich unter der rechten oberen Marke. Beim Einlesen gilt ein Blatt mit Passmarken ohne QR-Code als
  Leerformular; dessen Lage wird über den fett gedruckten Titel bestimmt. Steht im QR-Bereich Tinte (Meldung mit
  unlesbarem QR-Code), wird das Blatt nicht als Leerformular gedeutet. Ältere Leerformulare mit QR-Code werden
  weiterhin gelesen, solange ihre Feldpositionen gespeichert sind.

## 08.12.2026

### Zusammenhängende KI-Gespräche

- **Vorgabe:** Folgefragen müssen sich auf frühere Fragen und Antworten im selben Chat beziehen können.
- **Umsetzung:** Die Lagefragen und das Chatbot-GUI übergeben abgeschlossene Gesprächsrunden an das Modell. Der Verlauf bleibt in der geöffneten Oberfläche, ist nicht rollen-, benutzer- oder arbeitsbereichsübergreifend und lässt sich mit „Neuer Chat“ zurücksetzen. Ein neuer operativer Arbeitsbereich bzw. eine neue Übung verwirft den bisherigen Verlauf; Pause und Fortsetzen derselben Übung behalten ihn. Aktuelle Quellen haben Vorrang; Fehlversuche werden nicht in den Modellverlauf übernommen.

### Datenbank-Update unabhängig von KI-Abhängigkeiten

- **Vorgabe:** Ein bestehendes ESAS-Deployment muss auch ohne KI im geschützten Datenbank-Installer ausführbar sein.
- **Umsetzung:** Embedding-Konfiguration und Datenbank-Umgebungsfilter sind getrennt. Der isolierte Installer wird in beiden Staging-Modi mit dem tatsächlichen Provisionierungs-Einstiegspunkt geprüft; bei Fehlern keine erzwungenen Dienstneustarts oder Altmigration.

### Handschriftliche Meldezettel einscannen

- **Vorgabe:** Handschriftlich ausgefüllte Meldezettel aus EINFO einscannen. Fall A: ausgefülltes Leerformular wird
  zu einem neuen Eintrag. Fall B: handschriftliche Ergänzungen auf einer gedruckten Meldung werden dieser Meldung
  zugeordnet. Scanner ist ein Netzwerkscanner, angebunden über eSCL/AirScan. Der Druck der Passmarken muss optional
  sein. Handschrift zusätzlich per KI (eigener PR).
- **Umsetzung (ohne KI):** Druck mit Passmarken und QR-Code getrennt für Leerformular und Meldungsausdrucke
  einschaltbar (Standard aus); die Feldpositionen werden beim Druck je Blatt gemessen. Scan-Eingang nur für die
  Meldestelle: Scan am Netzwerkscanner oder Bild hochladen, Ausrichtung über die Passmarken, Ankreuzfelder werden
  ausgewertet, beschriebene Felder als Ausschnitt angezeigt. Übernahme ausschließlich über das normale
  Protokollformular; danach Ablage in der Dateiablage („Meldezettel-Scans“). Bei gedruckten Meldungen nur
  Ergänzungen in beim Druck leeren Feldern sowie Handschrift unter dem Meldungstext (im ursprünglichen Feld). Config v36 (Modul `scanner`).
- **Umsetzung (mit KI):** neue KI-Aufgabe „Scan“ (Vision-Modell, Ollama-Server je Aufgabe wählbar). Ist „Handschrift
  mit KI“ eingeschaltet, werden die Ausschnitte im Hintergrund einzeln gelesen (ein Zettel nach dem anderen) und
  leere Felder als Vorschlag vorbefüllt; Übernahme weiterhin nur über „Speichern“.

### Ollama-Server je KI-Aufgabe

- **Vorgabe:** Im Adminpanel muss pro Thema (KI-Aufgabe) definiert werden können, auf welchem Rechner Ollama läuft.
- **Grund:** Chat und Lageanalyse laufen auch im Echtbetrieb; auf dem Stabsserver (8 GB VRAM) konkurrieren sie um die
  Grafikkarte. Künftige KI-Funktionen (z. B. Handschrifterkennung eingescannter Meldezettel) sollen auf einen zweiten
  KI-Rechner ausweichen können.
- **Umsetzung:** KI-Modell-Verwaltung → „Ollama-Server“: weitere Server (Bezeichnung, Adresse) anlegen, mit
  „Verbindung testen“ prüfen; je Aufgabe (Start, Operations, Chat, Situation-Question, Analysis, Summarization,
  Default) und für die Embeddings einen Server wählen. „Lokal“ (`LLM_BASE_URL`) bleibt Standard, bestehende
  Installationen ändern sich nicht. Ist ein Server nicht erreichbar, meldet die Aufgabe einen Fehler; es gibt
  keine automatische Umschaltung auf „Lokal“. Keine Anmeldung/Token gegenüber Ollama – Absicherung über Netz und
  Firewall (INSTALLATION.md, Abschnitt 7). Keine Schema-Migration (Erweiterung des Config-Moduls `llmTasks`).

## 07.12.2026

### Räumliche Begrenzung automatischer Pegelvorschläge

- **Vorgabe:** Pegeltrends und Grenzwertüberschreitungen nach räumlichem Geltungsbereich bewerten.
- **Umsetzung:** Je Regel Einsatzgebiet, Einsatzgebiet und relevante Zuflüsse (Standard), konfiguriertes
  Pegelgebiet oder Einzelpegel. Einsatzrechteck aus dem aktiven Stab, ersatzweise Wetterrechteck;
  Oberlieger nur mit gerichtetem PostGIS-Nachweis aus den verfügbaren geladenen Pegeln.
  Fehlen Geodaten, nur lokale Pegel; ohne Rechteck keine gebietsbezogenen automatischen Vorschläge.
  Bisherige Einzelpegel bleiben erhalten. Bestehende Regeln ohne Angabe des Geltungsbereichs
  verwenden bei „Alle Pegel“ den neuen Standard; keine Schema-Migration. Manuelle Übernahmen,
  Wetterauswertung, Karte und Pegelabruf bleiben unverändert.

### ETB-Regelwerk: verständliche Wetter- und Pegelregeln

- **Vorgabe:** Verwendete Schwellwerte und Maßeinheiten anzeigen, sinnvolle Hysterese vorbelegen,
  Änderungskriterien bei 0 als deaktiviert kennzeichnen, Pegel aus einer Liste auswählen, Standards wiederherstellen.
- **Umsetzung:** Vorschau aus derselben effektiven Wetter-/Pegelkonfiguration wie die Auswertung; zusätzliche
  Schwellwerte wirken auch bei aktivierten bestehenden Werten. Nicht verfügbare Pegel und fehlende Grenzwerte
  werden ausdrücklich angezeigt. Gespeicherte Pegel bleiben ausgewählt. Reset lädt Standardwerte lokal und
  erfordert eine Bestätigung und anschließendes Speichern. Config v35 ändert nur Installer-Standardwerte
  (Hysterese 5/3/5/5/5/5/0); explizit gespeicherte Regeln bleiben unverändert.

### Geschäftsbuch: Auszeichnung ohne doppelte Eingabe

- **Vorgabe:** „Ergeht an“ deckt die Weiterleitung ab; kein separates Eingabefeld für die Auszeichnung.
- **Umsetzung:** Geschäftsbuch-Anmerkungen bestehen aus den Empfängern („Weiterleitung“), den eindeutigen Verantwortlichen
  der Meldungsmaßnahmen („Bearbeitung“) und ggf. bisherigen manuellen Anmerkungen. Keine automatische Festlegung einer
  Federführung oder zusätzlichen Empfängerkategorie. Das bisherige Freitextfeld wird durch einen Hinweis und die
  Nur-Lese-Anzeige vorhandener Anmerkungen ersetzt. Speicherung und Historie der Altvermerke bleiben unverändert.

### ETB-Regelwerk: Einsatzstellen nach Kachelart unterscheiden

- **Vorgabe:** „Bei den Einsatzstellen muss nach Art der Einsatzstelle unterschieden werden können.“
- **Vorher:** Eine gemeinsame Regel je Ereignis (angelegt, Status, Einheiten) für alle Kacheln.
- **Umsetzung (PR #961):**
  - neue Regeln `section.*` (Abschnitt) und `area.*` (Freier Bereich) neben `incident.*` (Einsatz), jeweils
    `created`, `status`, `unit`;
  - bestehende Regelwerke werden beim Lesen ergänzt: Abschnitt und Freier Bereich übernehmen die bisherige
    Einsatz-Einstellung, es ändert sich also nichts, bis die Regeln angepasst werden;
  - ETB-Texte und Vorschläge nennen die Kachelart („Abschnitt erstellt – …“).

### Aufgaben sind immer bearbeitbar, auch nach Stabsende

- **Vorgabe:** „Aufgabe anlegen, bearbeiten usw. muss immer möglich sein.“
- **Anlass:** Nach „Einsatz beenden“ lehnte das Aufgabenboard neue Aufgaben mit „HTTP 409“ ab.
- **Vorher:** Aufgaben waren nach dem Stabsende wie ETB und Geschäftsbuch gesperrt (`EINFO_WORKSPACE_ENDED`).
- **Umsetzung (PR #961):**
  - Anlegen, Bearbeiten, Statuswechsel, Verschieben, Löschen und Aufgaben-Anhänge laufen im Lebenszyklus-Modus
    `board` (wie Einsatzboard) und damit bei laufendem Stab, im Normalbetrieb und nach Stabsende;
  - weiterhin gesperrt nach Stabsende: Einsatztagebuch, Geschäftsbuch, die Übernahme von Maßnahmen aus Meldungen in
    Aufgaben und die übrige Dateiablage;
  - Aufgabenänderungen nach Stabsende erscheinen nicht mehr im Einsatztagebuch, weil dieses abgeschlossen ist;
  - das Aufgabenboard zeigt abgelehnte Änderungen mit dem Fehlertext des Servers statt nur „HTTP 409“.
- **Ändert:** Eintrag vom 06.12.2026 „Einsatzboard und Lagekarte unabhängig vom Stab“ – dort für Aufgaben abgelöst.

### Versionsübersicht nur mit fachlichen Änderungen

- **Vorgabe:** „ESAS – Was ist neu seit Version 1.4“ enthält nur fachliche Änderungen (neue Funktionen, geänderte
  Bedienabläufe, behobene Fehler mit spürbarer Auswirkung). Technische Änderungen stehen in
  `docs/AENDERUNGEN_SEIT_V1_4.md`.
- **Umsetzung (PR #961):** Kapitel Datenbankarchitektur, Installation/Deployment und Stabilität/Sicherheit/Performance
  sowie alle als „Technisch“ markierten Punkte entfernt; Fehlerbehebungen fachlich formuliert.

### Bedienungsanleitungen, Hoverhelp und Versionsübersicht (PR #960)

- **Vorgabe:** Sämtliche Bedienungsanleitungen entsprechen dem aktuellen Softwarestand. Jedes Bedienelement des
  Adminpanels hat eine Hoverhelp, jedes Panel eine ausführliche Hilfe (Zweck, Funktionsweise, Voraussetzungen,
  Einrichtung, Auswirkungen, Betriebsabhängigkeiten, Empfehlungen, Fehlerbehebung, Sicherheit). Eine vollständige
  Versionsübersicht seit ESAS 1.4 liegt als Markdown, DOCX und PDF vor. Dokumentation wird künftig im selben PR
  wie die Funktion gepflegt.
- **Umsetzung:**
  - zentrale Hoverhelp `client/src/components/admin/AdminHelp.jsx`, Texte nur in `adminHelpControls.js` und
    `adminHelpPanels.js`; das Admin-Handbuch übernimmt die Panel-Hilfen daraus (`docs/build_admin_help.mjs`);
  - CI-Prüfungen `client/scripts/checkAdminHelp.mjs` (100 % Abdeckung) und `docs/checkDocsBuild.mjs`
    (generierte Dokumente aktuell, Hilfelinks gültig);
  - neue Anleitung `Hilfe_Protokolle.md` (Geschäftsbuch, Einsatztagebuch, Journale) samt i-Button;
  - Versionsübersicht `docs/versionsuebersicht/`; Änderungsanalyse `docs/AENDERUNGEN_SEIT_V1_4.md`;
  - Pflichten für künftige Änderungen in `AGENTS.md`.
- **Korrektur:** Vor einer Rücksicherung wird keine automatische Sicherheitssicherung erstellt (die
  Versionsübersicht vom 30.11.2026 sagte das Gegenteil).

### Relevanz der automatischen Mail-Auswertung

Eine Mail gelangt ins Geschäftsbuch und in die Wetterwarnungsprüfung, wenn
ihr Absender erlaubt ist und die Gewichte der zutreffenden Auswerteregeln
zusammen mindestens die konfigurierte Mindestpunktzahl ergeben. Die
Mindestpunktzahl ist standardmäßig 1. Bei leerer Regelliste genügt ein
erlaubter Absender. Regeln und Mindestpunktzahl werden in Config gespeichert.

Jeder Adminabschnitt erklärt seine Wirkung. Im eingeklappten Zustand zeigt
die Kopfzeile dieselbe Beschreibung als Tooltip.

## 06.12.2026

### Einsatzboard und Lagekarte unabhängig vom Stab
- **Vorgabe:** Einsatzboard und Lagekarte müssen unabhängig davon funktionieren,
  ob ein Stab hochgefahren ist oder nicht. Der Fetcher (Feuerwehr-Import) läuft
  immer. Es wird weiter in die Datenbank geschrieben, nur in Einsatztagebuch und
  Geschäftsbuch darf nach Stabsende nichts mehr kommen.
- **Anlass:** Am Testsystem schlug der Import nach „Stab beenden“ mit HTTP 409
  „Arbeitsbereich oder Startgeneration veraltet“ fehl.
- **Vorher:** Nach dem Stabsende war der gesamte Arbeitsbereich bis zum
  Initialsetup schreibgeschützt.
- **Umsetzung (PR #952):**
  - neuer Lebenszyklus-Modus `board` für Einsatzstellen, Einheiten, Ressourcen und GPS;
  - ETB, Geschäftsbuch, Aufgaben und Dateiablage bleiben nach dem Stabsende
    gesperrt und melden `EINFO_WORKSPACE_ENDED` (für Aufgaben **abgelöst** am 07.12.2026: Aufgaben bleiben
    bearbeitbar).

### Board zurücksetzen wie bei einer Neuinstallation
- **Vorgabe:** „Board zurücksetzen“ entfernt sämtliche Einsatzdaten und alles,
  was zum Einsatzboard gehört, endgültig aus der Datenbank (produktive Daten),
  also einen Zustand wie bei einer Neuinstallation.
- **Vorher:** Einsatzstellen wurden nur als archiviert markiert und blieben in
  der Datenbank.
- **Umsetzung (PR #952, Core-Schema v19, Funktion `purge_operational_board`):**
  - endgültig gelöscht werden Einsatzstellen samt Historie, Abschnitte,
    Zuordnungen, GPS-Positionen, Einheiten- und Gruppenstatus sowie das
    Board-Audit;
  - der Einsatznummernkreis beginnt wieder bei 1;
  - die Einheiten werden aus den Vorlagen neu angelegt;
  - ETB und Geschäftsbuch bleiben, ihre Verweise auf gelöschte Einsatzstellen
    werden gelöst.

### Initialsetup entfernt alle operativen Daten, nicht mehr
- **Vorgabe:** Das Initialsetup entfernt alle operativen Daten einschließlich
  Geschäftsbuch und ETB, aber nicht mehr. Konfiguration, Benutzer, Dateiablage
  und Postfächer bleiben.
- **Umsetzung:** entspricht dem bestehenden Verhalten. Die Funktion
  `reset_archived_operational_workspace` leert alle operativen Core-Tabellen nach
  einem geprüften ZIP-Archiv; Geschäftszahl und Einsatznummer beginnen wieder bei 1.
  Der Nachweis ist der Integrationstest `databaseArchitectureIntegration`.

### Sicherungen: eine Zeile je Sicherung, intern und extern löschen
- **Vorgabe:** In der Sicherungsliste steht eine Zeile je Sicherung. Sicherungen
  müssen intern (am Server) und extern (am Sicherungsziel) gelöscht werden können.
- **Umsetzung (PR #952):**
  - Tabelle im Adminpanel mit den Aktionen „Intern löschen“ und „Extern löschen“,
    jeweils mit Bestätigungsdialog;
  - gelöscht wird nicht, solange die Sicherung erstellt oder übertragen wird;
  - extern wird nur über die geprüfte SSH-Verbindung gelöscht, ausschließlich
    vom Server gebildete Dateinamen;
  - jedes Löschen wird im Audit (`delete`) protokolliert.

### Adminbereich einklappbar (teilweise abgelöst am 07.12.2026)
- **Vorgabe:** Fahrzeugstammdaten und alle anderen Teilbereiche des Adminpanels
  müssen ein- und ausgeklappt werden können.
- **Umsetzung (PR #952):**
  - ~~der Zustand bleibt je Browser gespeichert;~~ **abgelöst (PR #955):** beim Öffnen eines Bereichs sind
    alle Abschnitte eingeklappt, der Zustand wird nicht gespeichert;
  - „Alle aufklappen“ und „Alle einklappen“;
  - die Sprungnavigation öffnet das Ziel.

### Operative Sicherung wird nie verschoben, Journale werden mitgesichert
- **Vorgabe:** Die Sicherung der operativen Daten darf nicht verschoben werden.
  Zusätzlich werden das aktuelle Einsatztagebuch und das aktuelle Geschäftsbuch
  als Excel und CSV gesichert; die Journale werden auch extern übertragen.
- **Umsetzung:**
  - PR #950: Core-Sicherung samt Journalen, externe Übertragung als `journals.tar.gpg`;
  - PR #951: die Dateisicherung läuft im Stabsbetrieb ebenfalls.
- **Weiterhin verschoben bei aktivem Stab:** Config-, Geo- und
  Systempaket-Sicherungen.

### Anzeige-Bildschirme ohne Inaktivitäts-Abmeldung
- **Vorgabe:** Passive Anzeige-Bildschirme werden nicht nach Inaktivität
  abgemeldet.
- **Umsetzung (PR #950, Config v31):**
  - Rollen-Eigenschaft „Anzeige“, nur für Rollen ohne Schreibrecht;
  - Stabsrollen und Admin sind ausgeschlossen.

### fail2ban und Recovery-Schlüssel im Setup
- **Vorgabe:** Das Setup muss fail2ban einrichten.
- **Umsetzung (PR #951):**
  - Jails `sshd`, `nginx-botsearch`, `einfo-login`, `einfo-scan`, Sperre über `ufw`;
  - Option `--fail2ban-ignore` für Adressen, die nie gesperrt werden;
  - Option `--backup-recovery-key` für den verschlüsselten Bootstrap.

### API-Zeitpläne an den eigenen Server
- **Anlass:** Zeitgesteuerte API-Calls am Testsystem scheiterten mit
  ECONNREFUSED bzw. HTTP 401.
- **Umsetzung (PR #952):** Interne Loopback-Adressen (`/api/internal/…`) gehen
  immer an den eigenen Server, unabhängig vom eingetragenen Port.

### Live-Diktat mit Whisper
- **Vorgabe:** Beim Diktat mit Whisper soll der Text schon während des Sprechens
  sichtbar sein, nicht erst nach „Stopp“.
- **Umsetzung (PR #965):**
  - Aufnahme wird im Browser an Sprechpausen in Blöcke geteilt (16 kHz WAV, reine
    Stille wird nicht gesendet), Blöcke gehen der Reihe nach an Whisper;
  - bisher erkannter Text geht als Kontext (Header `X-Speech-Context`) in den
    Whisper-Prompt;
  - Adminpanel: „Live-Diktat“ (Standard an), „Pause bis Block“ (300–3000 ms,
    Standard 700), „Max. Blocklänge“ (5–30 s, Standard 15).


- 08.12.2026: Chatbot-Prozessstatus unabhängig von Ollama prüfen; abgebrochene Live-Diktat-Initialisierung darf keine Aufnahme starten. Scan-Vorprüfung und Wiederholung bei Modellfehlern dokumentieren.

- 08.12.2026: Einsatzarchiv enthält die für Core-/Config-Rücksicherung benötigte Dateisicherung (`files.tar.gz`). Admin-Hilfe und Archiv-Metadaten erklären Dateirücksicherung vor DB-Restore; ein Einsatzarchiv ersetzt kein Notfall-Vollpaket.


- 09.12.2026: CPU-intensive Meldezettel-/PDF-Auswertung darf laufende Anfragen anderer Stabsfunktionen nicht blockieren. Scan-Reihenfolge und Formularerkennung bleiben erhalten; parallele CPU-Arbeit wird begrenzt. Bei KI-Folgefragen haben die aktuelle Suchabsicht und die aktuell genannte Objektkategorie Vorrang; ältere Fragen ergänzen fehlenden Kontext.
  GEO-Folgefragen: Bei einer Anzahlfrage den zuletzt gewählten Radius und Bezugspunkt berücksichtigen; eine neu ausdrücklich genannte Suchgrenze ersetzt die ältere. Die Anzahl ist unabhängig von der Anzahl mitgelieferter Vorschauobjekte.

- 09.12.2026: Hilfe-Dokumentation und Versionsübersicht müssen Mehrfach-/Sammellöschung im Postfach, Gemeinde-Wetterraster, Scan-Ablage und aktuelle Scan-Vorschlagsregeln abbilden; Aufgaben bleiben nach Stabsende bearbeitbar.

- 09.12.2026: Die Schulung zur Meldestelle unterscheidet sieben eigenständige Filme (Eingang durch MS, Ausgang durch Stabsstelle, Ausgang durch MS, jeweils Papier/digital; direkt kommunizierter Postfachausgang). Von anderen Stabsstellen erstellte Meldungen werden als Ausgang und nicht als Intern geschult. Alle Filme enthalten mehrere bewegte Personenszenen. Der externe Empfänger, die Bestätigungspflicht bei gewöhnlichem Ausgang, Drucksperre, Einzeldruck durch berechtigte Nicht-MS-Rollen, manuelle Abzeichnungsbestätigung mit Archivoriginal, digitale Bestätigung und Ausnahme des direkt kommunizierten Postfachausgangs sind zu erläutern. Keine Änderung der Anwendungslogik.

- 09.12.2026: Alle Schulungsfilme, auch die 15 übrigen Einführungsthemen, erhalten mehrere kurze thematisch passende bewegte 2D-Szenen. In den sieben Meldewegfilmen sollen die schematischen Hinweistafeln möglichst vollständig durch tatsächliche ESAS-Bedienaufnahmen ersetzt werden. Die Aufnahme erfolgt ausschließlich in einer frischen isolierten SQL-Testinstanz mit fiktiven Daten; Mailversand nur an einen lokalen Test-SMTP-Sink.

- 09.12.2026: Bei der Videohilfe reproduzierter und ausdrücklich freigegebener Fehlerfix: Der Abschluss einer direkt kommunizierten Postfachmeldung darf das gesperrte gespeicherte An/Von-Feld nicht normalisieren. Die Originalmeldung und der Direktkommunikationsvermerk bleiben unverändert; Abschluss und Druck erfordern keine zusätzliche LtStb-Bestätigung.

- 09.12.2026: Die Schulung der gewöhnlichen Meldungsausgänge (Varianten 03–06) muss ausdrücklich die tatsächliche Übermittlung der freigegebenen Meldung über den gewählten Kanal an den externen Empfänger erklären. „Erledigt“ dokumentiert den Abschluss, löst jedoch keinen Nachrichtentransport aus. Alle 22 Filme sind einzeln und als ZIP-Download zusätzlich zum PR bereitzustellen.

- 10.12.2026: Hilfevideos chronologisch ohne doppelte Handlungsschritte oder unnötige Sprech- und Bildpausen schneiden. Bei der Erfassung im Meldeformular stets LtStb unter „Ergeht an“ markieren. Je nach Vereinbarung kann die Meldestelle weitere Sachgebiete vormerken oder der Leiter des Stabes legt diese fest; der Leiter kontrolliert und korrigiert die Zuordnung in beiden Fällen. Papieranimation erst nach tatsächlichem Druck, Rückgabe vor Abschluss. Direkten Postfachversand entsprechend der vorhandenen Softwarefunktion gesondert erklären. Kanban43.zip ist ausdrücklich keine Referenz; aktuelle Anwendung und Originalanimationsstil sind maßgeblich. Alle 22 Filme neu aufnehmen und vollständig audiovisuell abnehmen. Keine Änderung der Anwendungslogik.

- 10.12.2026: Hilfevideos kennzeichnen bei jedem Bedienabschnitt die tatsächlich angemeldete Stabsfunktion, einschließlich zeitgenauer Rollenwechsel. Sprechertexte erläutern ausführende Stelle, fachliche Verantwortung und Informationsübergabe; fachliche Zuständigkeiten nach SKKM/E-31 sind von konfigurierbaren ESAS-Rechten zu unterscheiden. Rollennachweise werden im Szenenprotokoll gespeichert; fehlende oder widersprüchliche Nachweise verhindern die Produktion.

- 10.12.2026: Sprechertext Meldeweg 03 (Stabsstelle – Ausgang Papier) nach Vorgabe des Anwenders: „Eine Stabsstelle erfasst ihre Meldung als Ausgang.“ und „Die Stabsstelle druckt die Meldung am Drucker aus.“ Die Dateinamen unter `docs/video-hilfe/videos` bleiben unverändert, da die Videoauswahl im Demomodus sie direkt verwendet.

- 10.12.2026: Papiermeldeweg Eingang: Die Meldestelle erfasst die Meldung in ESAS, druckt sie einmal (Drucken (1 Kopie)) und legt den Ausdruck dem Leiter des Stabes zur Kontrolle vor, bevor sie „Erledigt“ setzt. Ausgänge entstehen immer zuerst bei einer Stabsstelle (Papier oder elektronisch); die Meldestelle erfasst keinen Ausgang ohne vorherige Meldung einer Stabsstelle. Ein Einzeldruck (1 Kopie) sperrt die Inhaltsfelder für die Meldestelle nicht mehr: Handschriftliche Änderungen des LtStb am vorgelegten Ausdruck muss die Meldestelle noch einarbeiten können. Erst der Mehrkopien-Druck, Erledigt, eine Bestätigung oder direkte Kommunikation sperren. Meldeweg 05 (Ausgang Papier): Stabsstelle erfasst und druckt, LtStb zeichnet ab, der Mitarbeiter der Stabsstelle bringt den Ausdruck zur Meldestelle. Meldeweg 06 (Ausgang digital): Stabsstelle erfasst, LtStb bestätigt digital, die Meldestelle übermittelt und schließt ab. Papiermeldeweg Eingang (01): Der LtStb kontrolliert, ergänzt und bestätigt am Ausdruck, nicht in ESAS; der Mitarbeiter der Meldestelle bringt den Ausdruck zurück und pflegt die Änderungen in ESAS ein. Im Papiermeldeweg der Stabsstelle (03) kontrolliert der LtStb „Ergeht an“ zusätzlich in ESAS.

- 10.12.2026: Stabsstellen erfassen bei Ausgängen keinen Kanal und kein betroffenes Sachgebiet; das Sachgebiet ergänzt ausschließlich der LtStb, den Kanal die Meldestelle beim Vervollständigen (leeren Kanal bis „Erledigt“, auch nach Druck oder Bestätigung). Aus einer E-Mail erzeugte Protokolleinträge erhalten automatisch „ergeht an LtStb“ und den Kanal E-Mail. Papiermeldewege: Der LtStb kontrolliert, ergänzt und bestätigt am Ausdruck, nicht in ESAS (01, 03); die Meldestelle pflegt die Änderungen ein. Nach Erledigt teilt die Meldestelle die Ausdrucke aus (01, 02, 03, 06, 07).

- 10.12.2026: Erfasst eine Stabsstelle (S1–S6) selbst einen Eingang, ist – wie bei einer direkt aus ihrem Postfach versendeten E-Mail – keine Bestätigung durch den LtStb nötig; unten im Formular, am Ausdruck und im Protokoll steht derselbe Vermerk „Durch <Stabsstelle> direkt kommuniziert <Datum Zeit>“. Der Server setzt den Vermerk beim Anlegen (`directCommunication.via = "eingang"`), nie der Browser. Den Kanal ergänzt weiterhin die Meldestelle. Alle Telefonate und direkten Abklärungen (z. B. Funk) einer Stabsstelle (ausgenommen LtStb und MS) mit Stellen außerhalb des Stabes sind von der Stabsstelle als Meldungseingang in ESAS zu erfassen; der Hinweis steht im Meldeweg-Film „Stabsstelle-Ausgang-LtStb-mit-computer“.

- 10.12.2026: Die Meldeweg-Filme tragen sprechende Dateinamen nach Vorgabe des Anwenders: `Meldestelle-Eingang-LtStb-ohne-computer`, `Meldestelle-Eingang-LtStb-mit-computer`, `Stabsstelle-Ausgang-LtStb-ohne-computer`, `Stabsstelle-Ausgang-LtStb-mit-computer`, `Meldestelle-Ausgang-LtStb-ohne-computer`, `Meldestelle-Ausgang-LtStb-mit-computer`, `Stabsstelle-Ausgang-Direkt-Email-computer` (bisher 01 bis 07). Die Auswahl im Demomodus zeigt die Gruppe „Meldewege der Meldestelle“ vor „Einführung“ und ordnet die Filme nach dem Katalog, nicht alphabetisch.

- 10.12.2026: Die Videohilfe zeigt in den Themen 09 und 10 statt der im Testserver nicht verfügbaren Karten die vom Anwender bereitgestellten Bildschirmfotos (kleine Karte aus der Einsatzkachel, große Lagekarte).

### Stabsunabhängiger Demomodus (09.12.2026)

- Admin kann den Demomodus unabhängig vom Import-Demomodus aktivieren/deaktivieren. Standard aus. Kein eigener Datenbestand, keine automatische Stabsaktivierung, kein Reset.
- Geschäftsbuch/Meldestelle, Aufgaben, Szenariodaten, ETB und Vorschläge sind stabsunabhängig verfügbar; Rechte unverändert. Nach Deaktivierung gelten die regulären Sperren sofort.
- Dauerhaft sichtbarer Hinweis DEMOMODUS AKTIV; Umschaltung im Core atomar auditiert, zusätzlich technisches Config-Audit. ETB erzeugt keine rückwirkenden Einträge für inaktive Zeiträume vor Aktivierung.
- 10.12.2026: Ist der Demomodus aktiv, öffnet sich nach dem Anmelden ein modales Fenster zur Auswahl der vorhandenen Schulungsvideos (Quelle `docs/video-hilfe/videos` einschließlich `meldewege`), jeweils mit kleiner Vorschau. Wer kein Video sehen möchte, schließt das Fenster einfach. Einmal je Anmeldung und Browser-Tab, nicht auf der Statusseite.

### 10.12.2026 – Geografischer KI-Analysebereich (AP1)
- Der Hauptserver ermittelt für automatische KI-Lageanalysen und Handlungsvorschläge
  einen gemeinsamen Bereich: gültige Einsatz-BBox, ersatzweise konfiguriertes Wetterrechteck.
  Fehlen beide, werden keine Wetter- oder Pegelwerte übergeben.
- Der interne, authentifizierte Worker-Endpunkt berechnet Wetter- und Pegelzusammenfassungen
  nach räumlicher Filterung; keine ungefilterten Datei-Zusammenfassungen im LLM.
  Kartenansicht und reguläre Datenabrufe bleiben unabhängig. Fehlende Daten sind keine Entwarnung.
- Änderung des Analysebereichs macht alte Lageanalyse-Caches ungültig.

### 10.12.2026 – Wetterwarnungsstatus (AP2)
- Inhaltliche Revisionen (Warnart, Stufe, Gültigkeit, Gemeinden, Texte) erkennen;
  Abrufzeit und wechselnde Anbieter-ID lösen keine Wiederholung aus.
- Lese- und Tonstatus je Benutzer in Core speichern; Ton serverseitig einmalig beanspruchen.
- Gelesene Warnungen über »Wetter« ohne Hervorhebung abrufbar; die Warnfarben
  bleiben in der Liste erhalten.

### 10.12.2026 – KI-Datenbankberechtigungen (AP3)
- Core: Zugriff des Chatbots ausschließlich über freigegebene Hauptserver-Services, keine direkten SQL-Credentials.
- Config: lesend über freigegebene Views, kein Zugriff auf zugrunde liegende Tabellen oder Secrets.
- Geo: amtliche/importierte Daten lesend; bestätigte lokale Web-Adressen über eine feste parametrisierte und validierende Funktion. Die Hauptserver-Runtime behält ihre bestehenden Rechte für den manuellen Geo-Reimport.

### 10.12.2026 – KI-Chat: bestätigte operative Änderungen (Teilausbau AP4/AP7)
- Standardmäßig deaktivierte, rollen- und aktionsbezogene Freigabe im Adminpanel. Zusätzlich gelten die vorhandenen Anwendungsrechte und Master-Lock.
- Acht definierte Aktionen für Einsatzkacheln und Aufgaben; Modell erzeugt nur einen strukturierten Vorschlag, keine SQL-Abfrage.
- Vorschau und explizite Bestätigung; Benutzer-, Rollen-, Arbeitsbereichs- und Revisionsbindung, zehn Minuten Gültigkeit. Bestätigung und operative Änderung in derselben Core-Transaktion; unveränderlicher Audit-Beleg, Schutz gegen doppelte Ausführung.
- Meldestelle, ETB, Geo und KI-Gedächtnis bleiben für die nächsten Schritte offen.

### 10.12.2026 – KI-Gedächtnis (Teilausbau AP5/AP7/AP8)
- Menschlich bestätigte, nicht automatisch verifizierte Einträge mit Benutzer-, Rollen-, Einsatz- oder Systemgültigkeit; Korrektur/Vergessen, Ablaufdatum, Quellenangabe, Revision und Historie.
- Berechtigte, semantisch ausgewählte Einträge werden zukünftigen Chats bereitgestellt; gemeinsame Lageanalyse nur mit Einsatz- und Systemwissen.
- Adminpanel zur Suche, Filterung, Anlage, Korrektur, Verifizierung und zum Vergessen.
- Sicherung als Bestandteil der Core-DB, Einsatzrevisionen im bisherigen Audit-Archiv.
- Geo-Wissen, Gesprächsspeicherung und dauerhaftes Feedback-Lernen bleiben offen.

### 10.12.2026 – Lernen aus Rückmeldungen (AP6/AP7)
- Dauerhafte Bewertungen in Core v27, optionale Lernfreigabe in Config v40; nur vergleichbare Einsatztypen und bis zu 180 Tage alte Erfahrungen.
- Sicherheitsregeln haben Vorrang; keine automatische Verifizierung. Admin-Lernstatistiken, Suche und Entfernung.

### 10.12.2026 – Meldestellen- und ETB-Aktionen
- Wiederverwendung bestehender Intake- und ETB-Services innerhalb der Core-Aktionstransaktion; rollenabhängige Sperren für Folgeaufgaben; keine automatische Doppelbestätigung.
- Admin-Aktionshistorie mit abgeschlossenen Bestätigungen und Verwerfungen.

### 10.12.2026 – Geografisches KI-Gedächtnis
- Geo v3: lokale Ortsinformationen und unveränderliche Aktionsbelege; kontrollierte Schreibfunktionen und räumliche Filterung.
- Separate Geo-Verwaltung, lokale Korrekturen, Verifizierung, Ablauf, Historie. Vollständige manuelle Geo-Sicherung erforderlich.

### 10.12.2026 – Chatarchiv und rollenspezifisches Wissen
- Core v28: abgeschlossene Gesprächsbeiträge im eigenen Gedächtnisschema, Einsatzarchiv-Audit in derselben Transaktion; keine automatische Faktenübernahme.
- Gebündelte Abfrage relevanter Rolleninformationen; separat generierte rollenspezifische Vorschläge, gemeinsame kritische Hinweise bleiben erhalten.

### 10.12.2026 – Erweiterte Abnahme der KI-Funktionen
- Reale PostgreSQL-Dump-/Restore-Prüfung für dauerhaftes Wissen, Erfahrungsfeedback und lokale Geo-Informationen; auch reduzierter interner Core-Dump.
- Gleichzeitige 20 Warnsignal-Abfragen und 20 Bestätigungen desselben Aktionsvorschlags; genau eine Ausführung bzw. akustische Freigabe.
- Geografische KI-Pegel-Zusammenfassung ohne globale Messstellenzahlen in Fehlertexten; lokale Ortskandidaten zusätzlich aus der regulären POI-View.
- Erweiterte technische Berechtigungsmatrix und Sicherungsbeschreibung.

- KI-Modellbenchmark (in Arbeit, 11.12.2026): isolierte, noch nicht installierbare Auswertungsbibliothek für OCR, RAG, Laufzeit und Simulations-Pflichtkriterien. Keine Änderung des ESAS-Laufzeitverhaltens.

- 11.12.2026: Striktes Ausgabeformat der Simulation: getrennte Start-, Operations- und Experimental-Verträge; keine LLM-Aufgabenoperationen; ungültige Antworten werden vor Übernahme abgewiesen, begrenzt neu angefordert und geprüft. Geografische Kategorien berücksichtigen Mehrzahl und bekannte zusammengesetzte Begriffe ohne Ortsnamen-Kollision.

## 11.12.2026 – Bezirksgrenzen im Bestandsupdate (PR #1008)

Reguläre Updates sollen fehlende Bezirksgrenzen ergänzen, ohne vorhandene Geo-Daten oder bestätigte Adressen zu löschen oder eine Neuinstallation zu verlangen.

- 11.12.2026: Core v29 – allgemeine persistente Wartungsverriegelung als Grundlage für exklusive Wartungsarbeiten (noch nicht im HTTP-Lebenszyklus eingebunden); bedingte Freigabe und geprüfte Recovery-Schnittstelle. Simulationsstatusänderungen verwenden die bestehenden Board-Spalten-IDs.

- 11.12.2026: Benchmark-Ausführungsfehler mit unklarem Laufstatus kennzeichnen die gehaltene Core-Wartungsverriegelung auch im laufenden Prozess als wiederherstellungsbedürftig; keine automatische Freigabe.


### 11.12.2026 – Automatische GEO-Abfragen

- Statische Inventarabfragen nach kritischer Infrastruktur und bekannten POI-Kategorien mit explizitem Gebiet werden auch ohne Listenbefehl als GEO erkannt. Fragen nach aktuellen Beeinträchtigungen verbleiben bei der Einsatzlage. Explizite Moduswahl bleibt erhalten.
- Das Deployment meldet den Bezirksimport getrennt von der Schemaüberprüfung; bei Fehlern wird der Wiederholungsbefehl ausgegeben.


### 11.12.2026 – GEO-Kategorie und Gesprächskontext

- POI-Kategorien werden anhand vollständiger Wörter und Flexionsformen erkannt, nicht anhand von Teilstrings in Ortsnamen. Pflege- und Seniorenwohnheime werden als soziale Einrichtungen erkannt.
- Reine Gebietswechsel im Chat übernehmen die letzte Objektkategorie. Eindeutige abgekürzte Gemeindenamen werden aufgelöst, exakte Namen haben Vorrang.

- Strukturierte GEO-Abfragen werden direkt aus dem aktuellen PostGIS-Ergebnis beantwortet, ohne generative Nachbearbeitung. Fehler und nicht verifizierte Ergebnisse dürfen nicht in freie Antworten übergehen; Folgefragen nach weiteren Treffern übernehmen die letzte Abfragekategorie.

### 12.12.2026 – Hilfevideos: SKKM-Zuständigkeit, Tempo, Demomodus-Gliederung

* Anforderung: Themenvideos nennen am Anfang die laut SKKM-Richtlinie bzw. ÖBFV-Behelf E-31 zuständige(n) Stelle(n), mit Quelle im Katalog; 02–04 zeigen alle beteiligten Stabsstellen.
* Anforderung: gleichmäßiges Tempo – Bild höchstens ±10 % gestreckt, Sprechrate je Satz höchstens ±10 % vom Videomittel, keine Stille ≥ 2,5 s; automatische Prüfung in den Video-Workflows.
* Anforderung: Auswahlfenster im Demomodus mit drei Meldeweg-Reihen („mit Computer“, „ohne Computer“, „Direkte Kommunikation durch Stabsstelle“), danach Einführung; Vorschaubild aus der ersten Bedienszene.
* Verifikation „Eingang durch Stabsstelle“: Formular, Aufgabe, Scan, Spracheingabe und KI-Aktion setzen den Vermerk serverseitig; mehrere Rollen: erste Stabsstelle der Anmeldung, bei Beteiligung von MS/LtStb/EL kein Vermerk; Ausdruck zeigt den Vermerk statt der Unterschriftslinie (Test `server/test/staffIncomingPaths.test.mjs`).

### 12.12.2026 – Bidirektionale Integration von lagekarte.info (PR #1012)

* Entscheidung (Anwender, 12.12.2026): Geometrien in Core als validiertes GeoJSON (EPSG:4326) statt PostGIS-Typ,
  weil Core ohne Geo-Datenbank/PostGIS lauffähig bleiben muss (Abweichung von AP4 des Arbeitsauftrags).
* Entscheidung: Verknüpfung in Lagekarte-Dateien nur als zufällige Kennung `options.esasLink = {v:1, lid}`,
  im Adminpanel abschaltbar (Standard: ein); nie Kachel-ID, Benutzer- oder Kontaktdaten.
* Entscheidung: Verknüpfte Flächen werden in allen geöffneten Lagekarten angezeigt; unverknüpfte Zeichnungen bleiben
  wie bisher je Browser.
* Entscheidung: Eine Beschriftungsänderung in der Karte ändert die ESAS-Bezeichnung nur über den Standarddialog.
* Entscheidung: Übernehmbar sind Polygone/Rechtecke (Fläche) und Symbole (Punkt), nicht Kreise und Linien.
* Umsetzung: Verknüpfung und Verantwortlicher als Teil der bestehenden Kachel (`incidents.details`), damit
  Revision, Historie, Archiv und Sicherung ohne Sondertabellen gelten.
* Offen: Abnahme A11/A12 mit der unveränderten Original-Lagekarte auf einem unabhängigen Rechner (Anwender).


### 13.12.2026 – Abschluss Lagekarte ↔ Einsatzboard (#1012)

* Verknüpfte Flächen müssen auch nach einem Schnitt (Innenring oder getrennte Teilflächen) als eine Geometrie synchronisiert werden; kein Löschhinweis.
* Native Popup-Inhalte, Sperren, Gruppen und sonstige Objektinformationen bleiben bei ESAS-Änderungen erhalten. Gesperrte Objekte dürfen bestätigte ESAS-Änderungen übernehmen, bleiben aber lokal gesperrt.
* Schreibende Kontextmenüeinträge nur mit bestehendem Einsatzboard-Bearbeitungsrecht.
* Hilfevideos 03 und 09 werden bewusst erst in einem eigenen Auftrag nachgezogen; A11/A12 und Lasttest-Freigabe bleiben dem Anwender vorbehalten.

## 13.12.2026 – AP1 Arbeitsplatz S1 Personal (in Arbeit)

- Gemeinsame, rollenbezogene Arbeitsplatzdarstellung; Config-Modul `workplaces`, Config-Schema 41 (nur Anzeigeeinstellungen). Standard deaktiviert; keine neuen Rollen bzw. operativen Tabellen. Adminpanel: Aktivierung, Modulauswahl und Reihenfolge, bestehende Speicherleiste.
- Verbindlicher Bestands- und SKKM-Abgleich: [S1_bestand.md](arbeitsplaetze/S1_bestand.md). Maßgeblich SKKM S. 41 (Personallage, Kräfte, Reserve, Ablösen, Dienstplan), S. 43 (Einsatzplanung), S. 44 (Versorgung), S. 12–13 (Reserven); ÖBFV E-31 Abschnitt 6.5.
- Keine Anpassung der Hilfevideos/Handbuchbilder; keine Umsetzung AP2–AP9, keine Lasttests ohne Freigabe.

### AP1 S1 – Arbeitsplatz und SKKM-Abgleich (13.12.2026, in Prüfung)

- S1-Desktopansicht mit vorhandenen Einheiten, Aufgaben und Meldungen; Gesamtansicht und mobile Ansicht bleiben vorhanden. Layout rein in Config-DB.
- SKKM S. 41 / 12–13 / 43: bestehende Zuordnungsendpunkte gewährleisten getrennte Personalrechte für ausdrücklich benannte vorhandene freie Reserve-/Bereitstellungsbereiche; taktische Rechte werden nicht aus S1 abgeleitet. Bereitstellungsraum: SKKM nicht geregelt.
- SKKM S. 41 / 44: KI-Rollenbeschreibung und bekannte bisher gespeicherte Promptformulierungen korrigiert (S1 Unterbringung planen, S4 Unterkünfte/Verpflegung bereitstellen).
- Kräfteübersicht nutzt unverändert die direkten Board- und Abschnittsaggregationen; fehlende Stärke ist sichtbar. Keine neue operative Tabelle, Maske, Personendaten, Statuswerte oder eigene Verwaltung.
- Bestandslücken und Quellen: docs/arbeitsplaetze/S1_bestand.md. Keine Videomedien geändert.

- Erweiterter Auftrag: lokale Sicherungs-/Restore-Testfehler durch festplattenbasierten privaten Tempordner korrigiert, ohne Schutzregeln der produktiven Sicherung zu ändern. Echter GPG-Test bleibt in CI aktiv. Fullsetup: begrenzte HTTPS-Bereitschaftswiederholung nach nginx-Reload, keine Deaktivierung von TLS-Prüfungen oder HTTP-Fallback.


## 13.12.2026 – Rollenverwaltung: Anzeige-Rollen und verständliche Speicherfehler

* Fehlerbild: PUT /api/user/roles liefert HTTP 400, wenn eine Stabsrolle (z. B. S2) oder eine Rolle mit edit als Anzeige-Rolle markiert wird. Die Servervalidierung bleibt unverändert.
* Adminpanel verwendet dieselbe Rollenrichtlinie: Aktivieren von Anzeige ist für diese Rollen gesperrt; bei aktiver Anzeige kann edit nicht gewählt werden. Eigene Rollen mit view/none bleiben zulässig. Keine automatischen Änderungen an Rechten oder Rollen.
* Bei abgelehnter Speicherung erscheint die konkrete serverseitige Validierungsursache statt roles_write_failed; Entwurf bleibt zur Korrektur erhalten.

## AP3 – Arbeitsplatz S3 (Zwischenstand 13.12.2026)

- Modulkatalog für vorhandene Komponenten, rollenbezogene Auswahl und Rechtefilter. S1-Konfiguration bleibt gültig.
- SKKM S. 43: Einsatztagebuch bei S3 statt S2 in KI-Rollenbeschreibung; S3 plant auf Grundlage des EL-Entschlusses.
- SKKM S. 41: Personalrecht standardmäßig S1, explizite Erweiterung auf weitere nicht-passive Rollen möglich; keine Ausweitung taktischer Rechte.
- Abnahme und Dokumentationsbuild noch offen.

### 13.12.2026 – AP1/AP3 Korrektur (in Prüfung)
Arbeitsansichten über das rechte Menü statt doppelte Header-Navigation; Konfiguration unter Darstellung. Hauptmodule S1/S3 und Nebenmodule im eigenen Raster. Feuerwehrzentrierte Auswahl, SKKM-S2-Standardanzeige und Einsatzdauer aus vorhandener Zuordnungshistorie; vollständige GUI-/SQL-Abnahme ausständig.

- 13.12.2026 (AP1/AP3): S1-Panel „Kräfte nach Zuordnung“ statt „Kräfte nach Abschnitt / Kachel“; historische PDF-Zuordnungen zeigen keine aktuelle Einsatzzeit einer späteren Zuweisung.

- 13.12.2026 (AP1): Verständlicher Hinweis zu zugeordneter Mannschaft, manueller Kachelstärke und unbekannten Mannschaftsstärken; Berechnung unverändert.

- 13.12.2026 (AP1): Direkte Personalzuordnung auf Reserve-/Bereitstellungsraum-Kacheln im Panel „Kräfte nach Zuordnung“, keine zusätzlichen Zielkacheln in der Kräfteverwaltung bei vorhandenem Zuordnungspanel. Taktische Rechte unverändert.

- 13.12.2026 (AP1): Spaltentreue kompakte Kräfteverwaltung, halbe Arbeitsflächenbreite neben Zuordnungspanel, keine Aktionsspalte und kein Zuweisungs-Dropdown; Verfügbarkeit in Statusspalte, DnD und Lösen über Fahrzeug-X bleiben.

- 13.12.2026 (AP1): Verschiebbarer Spaltentrenner (2/3 links, 1/3 rechts); direkte Zuweisung und Verschiebung zwischen aktiven Abschnitten und freien Bereichen, keine Einsatzstellen. Ersatz-Ziele bei ausgeblendetem Zuordnungspanel; eindeutige Drag-IDs.

- 13.12.2026 (AP1): Übersichtliche Farbgestaltung der S1-Kräftetabelle; Spalte „Einheiten (Fzg.)“ ganz rechts mit prominentem Ziehbereich für Feuerwehr und einzelne Fahrzeuge.

- 13.12.2026 (AP1): Zusammenfassung farblich abgegrenzt; Einsatzzeit-Grenzwerte im Adminpanel unter Darstellung/Arbeitsansichten (Minuten, Gelb/Rot) in Config gespeichert, farbliche Darstellung der Dauer; Sortierung aller sieben Spalten in beide Richtungen.

- 13.12.2026: Freie Bereiche im Anlegedialog aus zwölf gängigen Bereichsarten auswählen oder frei benennen; Bezeichnung bleibt editierbar, bestehende Kachelarten unverändert.

- 13.12.2026 (AP1): Übrige freie Bereiche in der Kräfteverwaltung als „Sonstige“ bezeichnen; Kachelart und Zuordnungslogik unverändert.

- 13.12.2026: Alle Module aller Arbeitsansichten einzeln aktivierbar/deaktivierbar, auch Standard-Hauptmodule. Ohne berechtigtes Modul Rückfall auf Gesamtansicht; Rollenrechte unverändert.

- 13.12.2026: Kräfteübersicht ausschließlich im Modul Kräfteverwaltung anzeigen; keine fest eingebettete Übersicht im Einsatzboard einer Arbeitsansicht.

- 13.12.2026 (AP1): Gesamtmannschaft je Feuerwehr direkt in der S1-Gruppenzeile bearbeiten, ausschließlich ohne Kachelzuordnung; Zusatzmannschaft automatisch anpassen, unter Standard gleichmäßiger Abzug und Wiederherstellung ursprünglicher Stärken. Atomare Berechtigungs- und Zuordnungsprüfung.

- 13.12.2026 – ETB: Offene Vorschläge einzeln oder vollständig markieren und nach Bestätigung atomar gesammelt verwerfen; bestehende Einträge und Schreibrechte bleiben unverändert.

- 13.12.2026 – S1: Gesamtmannschaft auch beim Klick außerhalb des Eingabefelds zuverlässig speichern, einschließlich abgefangener Fokuswechsel; Eingabe und Fehlermeldung bei fehlgeschlagenem Speichern erhalten.

- 13.12.2026 – Arbeitsansichten: Persönliche Panelreihenfolge, Position links/rechts/gesamte Breite und verschiebbare Spaltentrennung für alle Arbeitsplätze; Standardlayout wiederherstellbar.

- 13.12.2026 – S1: Nach einem Speicherfehler kann die aktuelle Mannschaftsstärke geladen werden, ohne den eingegebenen Entwurf zu verwerfen.

- 13.12.2026 – Arbeitsansichten: Kompaktes Zahnrad im Kopfbereich neben Lagekarte; Layout speichern nur bei geöffneter Konfiguration.

- 13.12.2026 – S3: Im ETB-Panel offene Vorschläge mit aufklappbaren Details, Übernehmen und Verwerfen statt Kurzansicht vorhandener Einträge; bisherige Dialogschaltflächen bleiben erhalten.

- AP6: S6-Arbeitsansicht und unabhängiges Kachel-Kontaktrecht; vorhandenen PR entsprechend Anwenderwunsch weiterverwenden.

- S6: Kontaktübersicht inklusive fehlender Verantwortlicher/Kontaktmöglichkeit und getrenntem Status für nicht freigegebene Kontakte.

- S6: Kontaktübersicht berücksichtigt den Stab/BAWZ-Umschalter einschließlich sämtlicher Filterzähler.

- Arbeitsansichten: Abschnittsfilter und globale Suche nur bei sichtbarem Einsatzboard, PDF/Import/Lagekarte in der Kopfzeile nur in der Gesamtansicht.

- Arbeitsansichten: Nach der Anmeldung direkt zur aktivierten und berechtigten Arbeitsansicht der Stabsstelle wechseln. Bei verzögerter oder vorübergehend fehlgeschlagener Konfigurationsabfrage auf die bestätigte Rollenliste warten; bei mehreren Rollen deren zugewiesene Reihenfolge berücksichtigen. Breite Touch-Bildschirme wie Desktop behandeln.

- 14.12.2026 – Meldungen: Auch Stabsrollen mit Protokoll-Leserecht können gespeicherte Meldungen einzeln drucken; kein neues Schreibrecht (Codex #1032).

- 14.12.2026 – Checklistenpflege: Eine Tabellenzeile pro Eintrag mit gemeinsamen Spaltenüberschriften; alle vorhandenen Felder direkt bearbeitbar, bei schmaler Anzeige horizontal scrollen. Keine Änderungen an Auswahl, Speicherlogik, Import/Export oder Aufgabenausgabe.

- 14.12.2026 – Aufgabenboard: Aufgabenkacheln standardmäßig eingeklappt (Titel und Aktionsschaltflächen), bei Mouseover vorübergehend ausgeklappt; Pfeil ermöglicht dauerhaftes Ein-/Ausklappen. Kopfaktionen bleiben auf derselben Position, Mausvorschau während Drag & Drop ausgesetzt. Lokaler manueller Ansichtszustand bleibt beim Statuswechsel und bei Board-Aktualisierung erhalten; keine Änderung von Aufgaben, Berechtigungen oder Drag & Drop.

## 14.12.2026 – Kanal beim Eingang durch eine Stabsstelle
Telefonate und direkte Abklärungen (z. B. Funk) einer Stabsstelle (außer LtStb und MS) mit Stellen außerhalb des Stabes erfasst die Stabsstelle als Eingang
und trägt den **Kanal selbst** ein. Die Meldestelle ergänzt nur einen leer gebliebenen Kanal. Hilfe, Versionsübersicht und Film „Stabsstelle: Ausgang“ (mit Computer) entsprechend korrigiert.


### 12.12.2026 – optionaler KI-Modellbenchmark (PR #1007, in Arbeit)

- Das Zusatzmodul muss unabhängig installierbar und entfernbar sein; ohne Modul bleiben ESAS und vorhandene KI-Funktionen unabhängig lauffähig.
- Die Admin-Oberfläche zeigt den Abschnitt nur bei nachgewiesener Modulverfügbarkeit. Administratoren können eigene Testfälle und unveränderliche Revisionen verwalten, echte datenschutzgeprüfte Scans mit unabhängigem Solltext freigeben, gespeicherte Läufe einsehen und skalare Messwerte exportieren.
- Benchmark-Läufe müssen die operative Datenintegrität durch exklusiven Betrieb und bestätigte Rückrollung gewährleisten. Keine automatische Übernahme von Modellparametern. Die eigentliche Laufzeitausführung ist noch nicht freigegeben; 50 validierte Standard-OCR-Fälle, sichere Prozessanbindung und Zielsystemabnahme bleiben offen.

- Der optionale Prüfstands-Installer muss dieselben Deployment-/Datenbanksetup-Sperren verwenden, einen inaktiven Stab sowie Stillstand und getrennte Datenbankidentitäten bestätigen. Die Admin-Oberfläche bleibt ohne Modul ausgeblendet. Keine automatischen Dienststarts oder Modellläufe.

- Freigegebene OCR-Feldausschnitte müssen den produktiven Scan-Prompt, die Bildaufbereitung, Wiederholungen und Textbereinigung verwenden. Keine Ersatzprompts; unveränderte Modellidentität und ausschließliche Modellnutzung sind Voraussetzung. Der skalare Export enthält CER, WER, exakte Übereinstimmung, Falschbefüllung, Auslassung und Versuchszahl. Vollständige Meldezettel erfordern weiterhin die Anbindung der Blattaufbereitung.

- Ein unbestätigter Core-Rollback bzw. Anwendungsnachweis oder eine unbestätigte Modellbereinigung muss in Recovery verbleiben, auch wenn Modell-Cleanup technisch erfolgreich war. Vor und nach Modellaufrufen muss der konfigurierte Ollama-Server die exklusive Modellidentität bestätigen; nach Entladen muss der Modellspeicher leer sein. Keine HTTP-Weiterleitungen und kein abweichender OCR-Server.

- Start-, Operations- und Chat-Benchmark-Prompts nutzen die bestehenden Produktions-Promptbuilder und dieselbe Modellparameter-/JSON-Vertragskonstruktion. Die Vorlagen werden je Adapter-Instanz unveränderlich gelesen und ihr Digest dokumentiert; feste Benchmark-Seeds ändern keine Produktionsparameter. Fehlender autoritativer Fallkontext bzw. ein nicht angebundener Aufgabenpfad führt zur Ablehnung. Die fallweise Kontextversorgung und Laufzeitverdrahtung bleiben offen.

- Die OCR-Referenzverwaltung erlaubt bewusst bestätigte leere Solltexte zum Messen von Falschbefüllungen leerer Felder. Bildnachweis, Echtheit, Datenschutz und unabhängige Bestätigung bleiben obligatorisch.

- Scan-Bilder bleiben einmalig in der unveränderlichen Config-Fallrevision bzw. im freigegebenen Standardkorpus; im Core-Testplan werden nur Revisions-ID, Freigabe und Hashes gespeichert. Beim Laden sind Originalbytes und Solltext erneut gegen die geplante Version zu prüfen. Testpläne werden auf 10.000 Schritte begrenzt und doppelte Modellidentitäten bzw. unvollständige Langtestsequenzen vor Ausführung abgewiesen.

- 16.12.2026: Die Auswertungsbibliothek weist die Stichprobenzahl für Zeit-, Token- und Residenzmesswerte aus; ungemessene Werte sind unbekannt. Corpus-CER/WER werden anhand verfügbarer Fehlerzählungen und Referenzlängen gewichtet, einschließlich Falschbefüllung leerer Referenzen; ohne Nenner bleibt die Rate unbekannt. Retrieval-Auswertung nach K getrennt. Schema-Erholung (zuerst ungültig, abschließend gültig) ist nicht mit der Anzahl tatsächlich durchgeführter Reparaturen gleichzusetzen. Der Simulationsvergleich verlangt bestätigte Core-Anwendung und Rückrollung; unbekannte Nachweise sperren die Empfehlung. Keine Modellfreigabe durch diese Bibliotheksänderung.

- 16.12.2026: Zusammenfassungs-Benchmark verwendet dieselbe Board-/Protokoll-/Aufgaben-Aufbereitung und dieselben konfigurierten Promptvorlagen wie die produktive KI-Lagezusammenfassung. Für reproduzierbare Einsatzdauer wird der Fallzeitpunkt vorgegeben; kein Rückgriff auf aktuelle Einsatzdaten bei fehlendem Fallkontext. Die produktiven temperatur- und tokenbezogenen Zusammenfassungsparameter werden berücksichtigt, das Testmodell bleibt unabhängig gewählt. Vollständige Bereitstellung des isolierten Fallkontexts, produktiver Antwort-/Fallbackpfad und Laufzeitverdrahtung bleiben offen.
- 16.12.2026: OCR-Promptrevisionen sind feldabhängig. Profilvergleiche prüfen Katalog- und Promptrevision je Fall und Wiederholung gegen den Referenzplan bzw. die Baseline; gemischte, dabei übereinstimmende Revisionen sind zulässig, unbekannte oder abweichende Revisionen nicht.
- 16.12.2026: Die generische exklusive Wartungskoordination muss jede lokale Lease-Instanz unabhängig von einer beim Resume wiederverwendeten Lauf-ID eindeutig prüfen. Veraltete Prüfungen, Freigaben oder Recovery-Anforderungen dürfen keine spätere Lease beeinflussen. Überlappende Freigaben und Freigabe während noch laufender Markerprüfung werden abgewiesen. Die prozessübergreifende Laufzeitabsicherung bleibt separat nachzuweisen.

- 16.12.2026: Die expliziten Deploy-Aufrufe `--mit-benchmark` und `--ohne-benchmark` verwenden den eigenen Offline-Modulinstaller mit unveränderten Sperren; separat vom normalen Update, optional mit Dry-Run. Fullsetup unterstützt die ausdrücklichen Optionen vor Dienststart und verweigert widersprüchliche, Nachrüst- oder Recovery-Kombinationen sowie nicht gestoppte Dienste. Standardinstallation bleibt ohne Modul; vorhandener Modulstatus bleibt ohne Option unverändert. Keine Freigabe für Modellläufe.
- 16.12.2026: Für generative Situationsfragen verwendet der Benchmark dieselbe produktive Rollenbeschreibung, Vorlagenauflösung, RAG-Kontextbegrenzung und Handlungsregel wie die normale Lagefrage einschließlich der Gesprächshistorie. Ausschließlich ein explizit als generativ klassifizierter, autoritativer isolierter Fallkontext wird akzeptiert; direkte Geo-Datenbankabfragen dürfen nicht an ein Modell umgelenkt werden. Keine automatische Kontextversorgung, Web-/RAG-Suche oder Antwortübernahme durch den Benchmark.
- 16.12.2026: Die gemeinsame Analyse-Promptkonstruktion berücksichtigt die produktive globale bzw. einzelne rollenbezogene Analyse, die vorhandene Handlungsregel und die Wetter-/Pegelzusammenfassung. Benchmark verlangt expliziten isolierten und rollengerecht bereitgestellten Kontext einschließlich Ausschlüssen und RAG-Text; die produktive JSON-Ausgabe wird angefordert. Keine Analyse-Speicherung, kein Feedback und keine Übernahme vorgeschlagener Aufgaben durch diesen Adapter.
- 16.12.2026: Administrativer PDF-Ergebnisexport für gespeicherte nicht laufende Benchmarkläufe. Gruppierte nachvollziehbare Auswertung mit Laufstatus, Messabdeckung, Quantilen und Qualitätsnachweisen ohne Rohmaterial oder ungemessene Hardware-Spitzen. Maximal 10.000 Ergebnisse und 250 Vergleichsgruppen je PDF; vollständige Einzelwerte über vorhandene CSV/JSON-Exporte. Keine automatische Modellfreigabe.
- 17.12.2026: Die 48 synthetischen Geo-Retrieval-Fälle im Katalog `2026-12-17.1` verlangen die exakte Treffermenge. Recall und MRR allein sind kein Nachweis: Präzision im Top-K und fehlende, zusätzliche oder doppelte Treffer in der gesamten Liste werden separat gemessen. Ausdrückliche Fehlmengen zählen als Fehler; unbekannte oder widersprüchliche Nachweise erfüllen den Profilvergleich nicht. CSV/JSON und PDF enthalten skalare Kennzahlen und Abdeckung, keine Treffer-IDs; keine Änderung produktiver Modelle oder Freigabe zur Ausführung.
- 17.12.2026: Die 48 synthetischen Geo-Retrieval-Fälle im Katalog `2026-12-17.2` verwenden identische verfügbare BBOX-Daten für lokale und globale Anfragen. Die produktive Intent-/Kategorie-/Scope-Logik und echte GeoIndex-Kategoriesuche werden mit isoliertem synthetischem Korpus geprüft: 30 zuvor falsch geroutete Fälle korrigiert (explizit unbegrenzte geografische Bestandsabfrage und sechs unregelmäßige Kategorie-Pluralformen). Tatsächliche betriebliche Einschränkungen bleiben Statusfragen; negierte oder widersprüchliche räumliche Angaben schalten die BBOX nicht automatisch ab. Keine produktive Datenbankabfrage, Modellaufrufe oder Laufzeitfreigabe. PostGIS-/semantische Retrieval- und sichere Laufzeitintegration weiterhin offen.
- 17.12.2026: Die nicht freigegebene Core-Wartungsverriegelung erhält bereits in der neuen Core-v32-Migration eine gesonderte, je Erwerb erzeugte UUID. Bei Prüfung, normaler Freigabe und verifizierter Wiederherstellung muss die persistente Generation zusätzlich zur wiederverwendbaren Lauf-ID übereinstimmen. Eine fehlgeschlagene Aufnahme darf keine fremde Generation zur Wiederherstellung übernehmen; der atomare SQL-Delete muss beide Kennungen prüfen. Veraltete Prozesse bleiben bei einem Konflikt gesperrt. Das ist noch kein vollständiger Nachweis der Prozess- und Schreibzugriffsabschottung oder eine Ausführungsfreigabe.
- 19.12.2026: Die interne Core-Simulationsanwendungsprüfung muss die exakte persistente Lauf- und Erwerbskennung auf demselben SQL-Client wie ihre Rollback-Transaktion halten. Eine punktuelle Markerprüfung genügt nicht. Die restriktive, transaktionsgebundene PostgreSQL-Funktion hält die Markerzeile bis zum Transaktionsende; fehlende oder falsche Generation, unbestätigter Rollback und konkurrierende lokale Freigabe/Recovery führen nicht zu einem positiven Anwendungsnachweis. Keine zusätzlichen UPDATE-Rechte auf dem Marker, kein zweiter Core-Poolslot für strikte Prüfungen innerhalb der Transaktion. Vollständige Worker-/Schreibzugriffsabschottung und Ausführungsfreigabe bleiben offen.
- 19.12.2026: Die Ausführungszustände des optionalen Benchmarks (Start, atomarer Checkpoint mit Ergebnis, Abschluss/Pause/Abbruch/Fehler und Recovery-Kennzeichnung) verlangen das zur Lauf-ID passende Lease. Jede Änderung hält die exakte persistente Wartungsgeneration in derselben Core-Transaktion bis zum Commit. Ein veralteter Worker darf bei Wiederaufnahme derselben Lauf-ID weder Ergebnisse noch Status des neuen Workers verändern; fehlgeschlagene Recovery-Kennzeichnung ersetzt nicht den persistenten Wartungsmarker. Keine produktive Ausführungsfreigabe.
- 19.12.2026: Für generative Benchmark-Aufgaben sind explizite, taskbezogene Einzelfaktor-Parameterprofile auch für dieselbe Modell-/Server-/Digest-Identität ausführbar zu planen. Profil-Digest, identische Basiskennung und zulässige Änderung werden geprüft; Änderungen der wirksamen Basiskonfiguration seit der Planung werden abgelehnt. Die tatsächlichen Optionen einschließlich Thinking und Kontextbudget müssen dem ausgewählten Profil entsprechen; beim Wechsel wird das bisherige Modell nachweislich entladen, auch bei gleicher Modellidentität. Langzeittestsequenzen bleiben pro Profil getrennt. Scan-/Retrieval-Profile erfordern eigene Adapter und werden hier nicht als ausgeführt gewertet. Keine produktive Modelländerung oder Laufzeitfreigabe.
- 19.12.2026: Die interne Laufplanung des optionalen Benchmarks muss je gewählter Aufgabe die tatsächlich konfigurierte produktive Basis und ausdrücklich ausgewählte installierte Kandidaten aus autorisierten Serverkennungen ermitteln. Keine vom Request vorgegebenen Hashes, Adressen, Prompts oder Fremdprofile. Installierter Digest, Serverkennung/-fingerprint, Ollama-Version, Aufgaben-/Thinking-Fähigkeiten, Zeitlimit und wirksame Konfigurations-/Profilrevision werden geprüft; Remote-/Cloud-Modellkennungen und -Metadaten abgelehnt. Auswahl und Konfigurationsdrift vor tatsächlicher Inferenz erneut prüfen. Kein stilles Weglassen fehlender Standardkorpora oder inaktiver eigener Fallrevisionen; ein Langzeittest benötigt eine bereitgestellte zusammenhängende Sequenz. Planung speichert ausschließlich die optionale Core-Warteschlange, löst keine Inferenz und keine Wartungssperre aus; Manager serialisiert Planung und Laufstart. Fehlende Ausführungspfade, produktiver Worker, UI-Steuerung und stabsweite Abschottung bleiben bis zum Nachweis gesperrt.
- 19.12.2026: Die optionale Ausführung erhält einen erst beim autorisierten Testschritt gestarteten separaten Node-Kindprozess mit begrenzter Umgebungsweitergabe (keine DB-Konfiguration/-Kennwörter) und interner IPC-Schnittstelle. Core behält die autoritative Wartungsgeneration, serverseitige Konfiguration, Prompt-/Scanbereitstellung und Rollback-Prüfung; keine DB-Schnittstelle und keine Anwendungsmetadaten im Worker. IPC-Aufträge sind an Laufzeitauftrag, ausgewählten Server und genau einen Core-Anwendungsnachweis gebunden. Startbestätigung, kontrollierter Abbruch, Zeitlimits und bestätigtes Entladen samt Prozessende sind erforderlich. Bei Prozessverlust nach Auftragsversand oder unbestätigter Bereinigung kein Freigabenachweis; der Runner hält den persistenten Wartungsmarker zur Recovery. Fehlgeschlagener Start ohne Auftragsversand benötigt keine Modell-Recovery, sobald Prozessende bestätigt ist. Das ist eine logische Prozessgrenze, noch keine OS-/Netzwerk-Sandbox (gleiche Dienst-UID); produktiver Service-/Admin-Anschluss, Experimental-, RAG- und Langzeitausführung bleiben bis zu vollständiger Anbindung und Prüfung gesperrt.
- 19.12.2026 – AP1/AP4, PR #1007. Auch bei abgelehnter Modellentladung oder bei Verlust des Wartungsrechts muss der Elternprozess den Worker beenden und auf dessen bestätigtes Ende warten. Die fehlende Entladebestätigung bleibt bei erneuter Bereinigung ein Recovery-Grund. Kein erneuter Modellzugriff ohne gültige Sperre.
- 19.12.2026 – AP4/AP5. Fortschritt und Testfallanzeige des Managers verwenden die bestätigten Checkpoints. Die Restzeitprognose ergibt sich aus der mittleren Dauer seit Start bzw. Fortsetzung einschließlich Speichervorgang und der verbleibenden Anzahl. Vor der ersten Messung bleibt die Prognose offen. Während der Bereinigung wird kein weiterer Fall angezeigt. Der Worker erfasst lokale CPU-, RAM-, GPU- und VRAM-Systemstichproben ausschließlich für die lokale Loopback-Verbindung. Zeitliche Abdeckung und Herkunft der beobachteten Maxima müssen nachvollziehbar sein. Fehlende Sensoren und historische Lücken ergeben keine Nullmessungen. Die Ausführungsfreigabe bleibt offen.
- 19.12.2026 – AP5/AP7. Administratoren sollen bei gespeicherten Läufen je Aufgabe Modell, Profil und Versionsangaben mit der zugehörigen Basis vergleichen können. Nur passende Testfälle und Wiederholungen mit übereinstimmenden Revisionen sind vergleichbar. Teilstände, offene Fachbewertung und nicht bestandene Pflichtprüfungen müssen sichtbar bleiben. Die Vergleichstabelle darf keine Rohdaten offenlegen oder Einstellungen ändern.
- 19.12.2026 – AP1/AP3/AP8. Die exklusive Wartung muss auch operative Schreibzugriffe aus unabhängigen Core-Sitzungen ausschließen. Bei laufenden Schreibern oder aktivem bzw. unklarem Stabsstatus verweigert PostgreSQL die Aufnahme. Für eine Simulationsprobe gelten die genaue Lauf- und Erwerbskennung und eine zwingende Rückrollung in derselben Transaktion. Auch ein irrtümlicher Commit darf keine Probedaten speichern. Eine Rücksicherung mit fehlender oder deaktivierter Schreibsperre darf das bisherige Core-Ziel nicht ersetzen. Die Absicherung von Config und Geo sowie die administrative Wiederherstellung bleiben offen.
- 19.12.2026 – AP1/AP8. Bei koordinierter Wartung muss ESAS zuerst die Wiederherstellungskennung in Core festschreiben, anschließend Config und lokale Geo-Daten gegen Änderungen sperren und die Zulässigkeit des Starts erneut prüfen. Alle drei Datenbanken müssen dieselbe Erwerbskennung bestätigen. Bei abgewiesenem Start sind eigene Teilsperren zurückzunehmen. Bei nicht bestätigter Freigabe bleibt der Core-Marker für eine geprüfte Wiederherstellung erhalten. Chatbot und Geo-Import dürfen die Sperren nicht schalten. Der Server prüft beim Start mit aktiviertem Zusatzmodul auch die beiden weiteren Sperren.
- 19.12.2026 – AP1/AP8. Bei einem Abbruch des Core-Prozesses mitten in einer Schreibprobe muss der ursprüngliche Datenstand nach Ende der Datenbanksitzung erhalten bleiben. Die drei Sperren müssen die Beendigung des Prozesses überstehen. Fehlt der Core-Marker, darf die Neustartprüfung keine Freigabe melden, solange der Zustand von Config und Geo unklar ist. Verwaiste Teilsperren dürfen nicht automatisch entfernt werden.
- 19.12.2026 – AP1/AP8/AP9. Auch direkt gestartete Geo-Importe müssen während eines exklusiven Laufs ausgeschlossen bleiben. Vor Freigabe sind die geschützten Daten mit dem Stand bei Sperraufnahme zu vergleichen. Nach einem Prozessverlust darf nur eine überprüfte Wiederherstellung die passende Generation freigeben. Dienststillstand, Datenbanksitzungen einschließlich vorbereiteter Transaktionen, Modellbelegung und Checkpoints sind zu prüfen. Bei Unklarheit sind Freigabe und Deinstallation gesperrt.

## 21.12.2026 – KI-Modellbenchmark und Fachprüfung

Für Stabschat und Zusammenfassung entscheidet die fachliche Qualität. 0 bedeutet falsch (auch erfundene Fakten oder falsche Zuständigkeit nach SKKM), 1 teilweise richtig mit wesentlichen Lücken, 2 richtig mit kleinen Lücken und 3 richtig und vollständig. Ein höherer Mittelwert oder mehr Dreier genügt, wenn kein Fall mit mindestens 2 Referenzpunkten auf 0 fällt und der Kandidat jedes Zeitlimit einhält. Nur bei gleicher Qualität entscheidet der niedrigere Median. Fehler der Referenz sind zulässig. Kurztests und Fehlerwiederholungen bleiben ausgeschlossen. Menschen und Claude können bewerten. Die Profilübernahme bestätigt immer ein Administrator nach der Vorschau.

## 21.12.2026 – KI-Modellbenchmark: fester fiktiver Ausgangszustand (Arbeitsauftrag 3.3)

Hochwasserübung und ScenarioPack dürfen den Arbeitsbereich des Normalbetriebs nicht mehr als Ausgangslage verwenden.
Jeder Prüfschritt beginnt innerhalb der Rückroll-Transaktion in einem festen, versionierten fiktiven Arbeitsbereich
(Version `leer-2026-12-21.1`): keine Einsatzstellen, kein Protokoll, keine Aufgaben, keine angemeldeten Stabsstellen
(alle Stabsstellen werden simuliert), eigener Nummernkreis ab 1. Einsätze, Meldungen, Aufgaben und Anmeldungen des
echten Arbeitsbereichs gelangen weder in den Modellkontext noch in Rohantworten oder Prüfpakete und bleiben unverändert.
Der Stab muss weiterhin inaktiv sein. Version und Prüfsumme des Ausgangszustands werden je Ergebnis gespeichert und
exportiert. Ergebnisse mit abweichender Version oder Prüfsumme gelten im Vergleich und im Offline-Nachweis nicht als
vergleichbar. Das Prüfpaket ist damit auch für Hochwasserübung und ScenarioPack verfügbar; ohne Nachweis des
Ausgangszustands bleibt es gesperrt.

## 21.12.2026 – KI-Modellbenchmark: weitere Laufgruppen (Arbeitsauftrag 3.5)

- **Lageanalyse** (62 Fälle) und **Lagefragen** (42 Fälle) sind als Kurztest (10 Fälle) und mit allen Standardfällen
  ausführbar. Sie verwenden die produktiven Promptbuilder (globale Lageanalyse aller Stabsstellen, generative Lagefrage
  als LtStb) mit einem isolierten fiktiven Kontext: nur der Falltext, keine Wetter-, Pegel-, Wissens-, Verlaufs- oder
  Einsatzdaten.
- **Simulationsstart** (22 Fälle) und **einzelne Simulationsschritte** (82 Fälle, ohne die 21 ScenarioPack-Fälle) sind
  als Kurztest und vollständig ausführbar. Jeder Fall wird über die Core-Rückrollprobe im fiktiven Ausgangszustand
  angewendet. Die im Falltext genannten Zusätze (besetzte Stabsstellen, Einsatzstelle i1, offene Rückfrage Nr. 17) legt
  ESAS fiktiv in derselben Transaktion an; Version und Prüfsumme gelten je Fall.
- **Eigene Testfälle** der Textaufgaben (Stabschat, Zusammenfassung, Lageanalyse, Lagefragen) sind als Lauf „aktive
  eigene Fälle“ ausführbar. Der Lauf ist an die gespeicherten unveränderlichen Revisionen gebunden. Eigene Fälle können
  Echtdaten enthalten: kein Prüfpaket, keine Profilübernahme, Bewertung nur in der Fachprüfung. Eigene Fälle mit
  Testkontext sowie eigene Simulations-, Scan- und Wissensfälle bleiben nicht ausführbar.

## 21.12.2026 – KI-Modellbenchmark: auch nach beendetem Stab ausführbar

Der Benchmark verlangte bisher einen vorbereiteten Normalbetrieb (`planned`). Nach einem beendeten Stab bleibt der
Arbeitsbereich aber im Zustand `ended`, bis ein Initialsetup ausgeführt wird. Damit war der Benchmark auf jedem
System, auf dem schon ein Stab lief, nicht startbar (aufgefallen am Testsystem). Weil Simulationen seit 3.3 nur den
fiktiven Ausgangszustand verwenden, genügt jetzt: kein Stab aktiv und Demomodus aus. Normalbetrieb und Arbeitsbereich
eines beendeten Stabs sind beide zulässig (Ausführung, Profilübernahme und Vorprüfung). Die Vorprüfung meldet den
Whisper-Prozess der Spracherkennung nur noch als Hinweis, nicht als blockierenden Serverprozess.

## 21.12.2026 – Installation ohne manuelle Dienststeuerung und ohne halb aktualisierten Stand

`install.sh install|remove|enable` (bzw. `deploy.sh --mit-benchmark|--ohne-benchmark`) stoppen laufende ESAS-Dienste
selbst und starten sie nach Erfolg wieder; ein aktiver Stab blockiert weiterhin. `deploy.sh` bricht ein Code-Update als
root oder bei fremd besessenen Dateien vor jeder Änderung mit Anleitung ab (Anlass: Testsystem, abgebrochenes Update
nach früherem Aufruf mit `sudo`).

## 21.12.2026 – KI-Modellbenchmark: Bedienung nach der Installation ohne Konsole

Anforderung des Anwenders: Nach der Installation (`deploy.sh`, `sudo deploy.sh --mit-benchmark`) darf für den
Benchmark nichts mehr in der Konsole nötig sein. Entscheidungen (21.12.2026):

- **Ausführungsfreigabe im Adminpanel** („Ausführung freigeben“/„Ausführung sperren“). Absicherung: nur
  Administratoren, Freigeben zusätzlich nur mit entsperrtem Master-Key und Bestätigung; Sperren immer. Protokoll mit
  ESAS-Benutzer und Zeit. Die bisherige Vorgabe „Freigabe nur offline, kein HTTP-Weg“ entfällt; die Laufzeitrolle
  erhält dennoch kein direktes Schreibrecht, sondern nur eine protokollierende Datenbankfunktion.
- **Fetcher, Chatbot und Worker** stoppt der Laufstart selbst und startet sie danach wieder.
- **Geladene Ollama-Modelle** werden vor dem Lauf einmal je Server entladen, statt mit „Fremdes Modell“ abzubrechen.
- **Externe Schreiber**: Bestätigung im Startdialog statt `EINFO_EXTERNAL_WRITERS=0`.
- Die Vorprüfung bleibt ein optionaler Konsolenbefehl (nicht ins Adminpanel übernommen).


## 22.12.2026 – KI-Modellbenchmark: Messung mit echter Wissensbasis

Entscheidungen des Anwenders vom 22.12.2026:

- **Echtdaten der Wissensbasis dürfen verwendet werden.** Der Stabschat wird zusätzlich mit dem Wissensindex des Geräts
  gemessen. Gefundene Textstellen dürfen in Modellkontext, Rohantwort, Prüfpaket und in die Fachprüfung durch Claude.
  Die Freigabe gilt nur für die Wissensbasis. Übung, ScenarioPack und Simulation bleiben im fiktiven Ausgangszustand;
  Einsatzdaten, echte Meldezettel und Wissensbasis-Auszüge kommen nicht in Repository, Tests, CI-Artefakte oder Logs.
- **Adressdaten sind aus der Wissensbasis entfernt** (`chatbot/knowledge` enthält nur noch 33 Fachdateien). Adressen
  kommen ausschließlich aus der Geodatenbank. Die Dateien werden nicht wiederhergestellt.

Daraus folgt: Vergleiche gelten nur bei gleichem Stand der Wissensbasis (Fingerabdruck). Nach einer Indexierung ist ein
neuer Lauf nötig. Bewertungsgrundlage der 40 Stabschat-Fragen sind die Unterlagen in `chatbot/knowledge`; zu sieben
Fragen gibt es dort keine Fundstelle, sie werden nach allgemeiner Stabspraxis beurteilt.

## 22.12.2026 – Chat: keine Quellen ohne Fundstellen

Anlass: Im ersten Kurztest ohne Wissensbasis nannten 7 von 10 Antworten erfundene Quellen, weil die Vorlage Zitate und
Quellen auch dann verlangte, wenn die Suche nichts fand. Vorgabe: Quellen, Zitate, Paragraphen und Seitenzahlen nur,
wenn sie in den Fundstellen wörtlich vorkommen, sonst „keine Fundstelle in der Wissensbasis“. Das Update ändert nur die
unveränderte Standardvorlage; vom Anwender angepasste Vorlagen bleiben bestehen und das Adminpanel zeigt einen Hinweis.
Messvergleiche zwischen Vorlagenversionen sind reine Information, keine Grundlage einer Übernahme.

## 22.12.2026 – KI-Modellbenchmark: echte Meldezettel

Das Lesen von Handschrift wird mit echten, vom Anwender gelieferten Meldezetteln gemessen. Vorgaben: Import ganzer
Blätter im Adminpanel ohne Konsolenschritt, mindestens 50 geprüfte Feldreferenzen, leere Felder zählen mit. Echte Scans
kommen nie ins Repository, in Tests oder CI-Artefakte und verlassen ESAS auch nicht als Prüfpaket; die Tests verwenden
ausschließlich fiktive Blätter.

## 22.12.2026 – KI-Modellbenchmark: Laufliste und Löschen

Anforderung des Anwenders: Die Laufliste war unübersichtlich (nur Kennungen, englische Status, alle Aktionen in einer
Zeile), und alte Läufe sollen gelöscht werden können. Das ersetzt die frühere Vorgabe, kein Löschen anzubieten.
Vorgaben: Aufgabe, Modell, Zeitpunkt und deutscher Status je Zeile, seltene Aktionen unter „Mehr“, Läufe aus älteren
Katalogen ausgeblendet. Gelöscht wird einzeln, nach Rückfrage, nur durch Administratoren mit entsperrtem Master-Key und
mit Protokolleintrag. Laufende Läufe sind geschützt. Die Anwendung erhält weiterhin kein allgemeines Löschrecht auf die
Modultabellen. Gründe für fehlgeschlagene Läufe und abgelehnte Downloads stehen lesbar im Adminpanel.

## 22.12.2026 – Stabschat: Befunde aus der Messung mit Wissensbasis

Anlass: Lauf mit 40 Fragen und Wissensbasis, Mittelwert 1,2 von 3 (ohne Wissensbasis 0,3). Vorgaben:

- „Nächste/r/s …“ ist nur mit Ortsbezug eine Ortssuche (Einrichtung, Gemeinde, Adresse oder ausdrückliches Ortswort).
  Alle übrigen Fragen durchsuchen die Wissensbasis.
- Ob Fundstellen vorliegen, entscheidet ESAS und nicht das Modell. Das ersetzt die Vorgabe vom selben Tag, wonach das
  Modell „keine Fundstelle in der Wissensbasis“ schreibt. Angepasste Vorlagen bleiben unverändert.
- Rollendateien der Wissensbasis und Chat-Systemvorlage verwenden einheitlich „LtStb“; die Rollendateien schreiben die Funktion bei der ersten Nennung aus.
- Bei PRs laufen nur die Playwright-Suiten, die von den geänderten Dateien betroffen sind; bei reinen Chatbot-,
  Wissensbasis- oder Dokumentationsänderungen keine. Ein neuer Push bricht ältere Läufe desselben PR ab. Nächtliche und manuelle Läufe bleiben vollständig.

## 22.12.2026 – KI-Modellbenchmark: Fehlergrund und Lesbarkeit

- **Vorgabe:** Fehlgeschlagene Läufe nennen im Adminpanel den echten Grund samt Handlungshinweis, auch nach einem Neustart und ohne Konsole. Das Benchmark-Panel soll lesbar sein.
- **Grund:** Das Panel zeigte nur „Übung nicht abgeschlossen“, der Grund wurde weder gespeichert noch protokolliert. Am Testsystem scheiterten mehrere Läufe schon beim Start und blieben ohne Hinweis auf „geplant“.
- **Umsetzung:** Fester Fehlerkatalog mit Code, Text und Hinweis. Unbekannte Fehler erscheinen nur als „Unbekannter Fehler“ mit Zeitpunkt, weil Fehlertexte Modellantworten enthalten können. Auch ein abgelehnter Start wird beim geplanten Lauf vermerkt. Das Panel zeigt die Modellauswahl als Tabelle und die Läufe vor dem Testkatalog; Katalog, Import und eigener Testfall sind aufklappbar.

## 22.12.2026 – KI-Modellbenchmark: mehrere Läufe löschen

- **Vorgabe:** In den Listen der Läufe müssen mehrere Einträge auswählbar und gemeinsam löschbar sein.
- **Grund:** Nach fehlgeschlagenen Starts bleiben mehrere geplante Läufe übrig; einzeln über „Mehr“ ist das umständlich.
- **Ergänzung:** Nur eine Zeile pro Lauf. Geplante Läufe standen bisher doppelt, in der Steuerung und in der Laufliste.
- **Umsetzung:** Auswahlkästchen, „Alle auswählen“ und „Auswahl löschen“ in der Laufliste. „Starten“ und „Fortsetzen“ stehen dort in der Zeile des Laufs, die eigene Liste geplanter Läufe entfällt. Der vollständige Fehlergrund steht unter „Mehr“. Schutzregeln und Protokollierung gelten je Lauf unverändert. Ausgeblendete Läufe werden nie mitgelöscht.

## 22.12.2026 – KI-Modellbenchmark: Testfall zu S3 umformuliert

- **Vorgabe:** Der Stabschat-Fall `chat-fachfrage-3` lautet jetzt „Welches Sachgebiet plant den Einsatz und arbeitet die Aufträge aus?“ statt „Welche Stelle koordiniert Einsatzkräfte und taktische Maßnahmen?“.
- **Grund:** Die alte Frage war mehrdeutig, fachlich passte auch der Einsatzleiter. Kein Modell nannte S3.
- **Umsetzung:** Wortlaut nach der Richtlinie „Führen im Katastropheneinsatz“, S. 43. Referenz S3 und Bewertungskriterium bleiben. Neue Katalogversion `2026-12-22.2`: Läufe mit dem früheren Katalog bleiben lesbar, sind aber nicht mit neuen vergleichbar und müssen neu geplant werden.

## 22.12.2026 – Stabschat: Fachbegriffe in der Wissenssuche, zwei Testfälle

- **Vorgabe:** Die Wissenssuche verbindet Alltagsbegriffe fest mit den Fachbegriffen der Unterlagen: Meldung und Meldezettel mit Meldeaufnahmeformular, Leiter des Stabes und LtStb mit Leiter der Stabsarbeit, Fragen nach Sachgebiet oder Stelle samt Tätigkeit mit „Aufgaben des Sachgebietes N“. Keine Umformulierung durch ein Sprachmodell, Pflege nur im Repository. Embedding-Modell, Trefferzahl, Schwelle und Zeichenlimit bleiben.
- **Grund:** In den Vergleichsläufen fehlten bei den Fällen 3 und 7 die maßgeblichen Abschnitte der Richtlinie. Die Modelle konnten nicht richtig antworten.
- **Umsetzung:** Versioniertes Glossar, das nur im Stabschat und nur auf die Stichwortsuche wirkt. Es liefert höchstens einen zusätzlichen Abschnitt je Begriff und nur dann, wenn dieser auch zum übrigen Inhalt der Frage passt. Ein Test gegen den ausgelieferten Index prüft alle 40 Stabschat- und 50 Geo-Suchfälle.
- **Testfälle:** `chat-fachfrage-7` lautet „Welche Angaben gehören auf eine Meldung bzw. ein Meldeaufnahmeformular?“. Die Sollwerte der Fälle 3 und 7 folgen der Richtlinie „Führen im Katastropheneinsatz“, S. 43–44 und S. 56–57; „Ort des Sachverhalts“ entfällt. Neue Katalogversion `2026-12-22.3`; frühere Ergebnisse bleiben unverändert lesbar, sind aber nicht mit neuen vergleichbar.

## 22.12.2026 – Stabschat: Fragen zu S1–S6 und zur Versorgung (Nachtrag)

- **Vorgabe:** Die Wissenssuche erkennt auch die Abkürzungen S1–S6, „Rolle“ und „Stabsfunktion“. Verpflegung, Treibstoff und Nachschub gelten beim Vergleich als Versorgung. Ein genanntes Sachgebiet führt nur zu dessen Kapitel.
- **Grund:** Bei `chat-s1` und `chat-s4` fehlten die maßgeblichen Kapitel 4.5.2 und 4.5.5. Beide Sollwerte enthielten Angaben, die nicht in den Unterlagen stehen.
- **Umsetzung:** Glossar und Trefferregel erweitert; Fragen wie „Was meldet S2 an S3?“ lösen keine Kapitelzuordnung aus. Sollwerte nach Richtlinie S. 41 und S. 44 sowie E-31 Kap. 6.5, neue Katalogversion `2026-12-22.4`. Frühere Läufe sind nicht mit neuen vergleichbar.

## 22.12.2026 – Geo-Chat: eigener Bezirk, Tippfehler, verständliche Fehler

- **Vorgabe:** „Im Bezirk“ ohne Namen meint den eigenen Bezirk. Bei Tippfehlern in Bezirks- und Gemeindenamen fragt ESAS nach, statt eine Liste auszugeben. Bekannte Geo-Fehler werden im Wortlaut angezeigt.
- **Grund:** „Liste die gesamte kritische Infrastruktur im Bezirk auf“ suchte den Bezirk „auf“. Tippfehler und fehlende Grenzen erschienen nur als „Geo-Datenbankabfrage fehlgeschlagen“. Eine Liste für den falschen Bezirk wäre im Stab eine falsche Lageinformation.
- **Umsetzung:** Bezirksnamen gelten nur, wenn sie in der Geo-Datenbank stehen. Neue Einstellung „Eigener Bezirk“ im Adminpanel unter „KI-Kontextparameter“, Standard leer; die Antwort nennt den eigenen Bezirk ausdrücklich. Bis zu drei Namensvorschläge. „In jedem Bezirk“ oder „im benachbarten Bezirk“ gelten nicht als eigener Bezirk, ESAS fragt nach.
- **Offen:** Gruppierung und Bezeichnungen der Geo-Liste, Umfang der Kategorie Wasserversorgung, Erkennung von Infrastrukturfragen ohne Ortsangabe.

## 23.12.2026 – KI-Einstellungen exportieren und importieren

- **Vorgabe:** Sämtliche Einstellungen des Bereichs „KI & Chatbot“ müssen im Adminpanel exportiert und importiert werden können.
- **Grund:** Einstellungen mussten bisher auf jeder Anlage einzeln eingetragen werden. Einen Stand nur der KI-Einstellungen konnte man nicht sichern.
- **Umsetzung:** Neuer Abschnitt „Export und Import“ mit einer gemeinsamen JSON-Datei. Vor dem Import zeigt ESAS die Unterschiede, übernommen werden nur ausgewählte Abschnitte, alle gemeinsam oder keiner. Ollama-Server und KI-Aktionen sind nicht vorausgewählt, weil sie von Anlage und Rollen abhängen. Szenariopakete und Szenariovorlagen werden ergänzt, nie gelöscht. Enthalten sind auch die Geo-Schlüsselwörter und die Kategorien kritischer Infrastruktur, die bisher nur in der Datenbank standen. Ältere Dateien ohne diesen Bereich bleiben gültig.
- **Nicht enthalten:** API-Schlüssel, Wissensbasis, KI-Gedächtnis, Rückmeldungen, gelernte Filtergewichte und Benchmarkdaten.

## 23.12.2026 – KI mit Einsatzdaten und Geodaten

- **Vorgabe:** Der Lage-Chat soll Fragen zur laufenden Lage richtig beantworten und Geodaten mit Einsatzstellen verbinden. Lageanalyse und Benchmark sollen mit denselben Daten arbeiten.
- **Grund:** Der Chat bekam höchstens fünf Einsatzstellen, zehn Meldungen und keine Aufgaben. Einige Zahlen waren falsch, und nach einem neuen Einsatz konnten alte Angaben erscheinen. Falsche oder veraltete Angaben sind im Stab gefährlicher als keine.
- **Festlegungen:**
  1. Die KI sieht nur, was der Fragende in ESAS selbst lesen darf.
  2. Kontakte, E-Mails, Dateiablage und Zeichnungen der Lagekarte bleiben draußen.
  3. Der Lage-Chat verwendet die „LLM-Zusammenfassung“ nicht mehr. In der Lageanalyse bleibt sie wählbar, wird aber nicht empfohlen.
  4. Der Chat-Modus „Allgemein“ antwortet ohne Einsatzdaten.
  5. Simulation, ScenarioPack und die Chatbot-Seite auf Port 3100 bekommen weiterhin die bisherige Zusammenfassung. Neue Objektarten und die genauere Erkennung von Ortswörtern gelten auch dort, weil beide dieselbe Geo-Suche verwenden.
- **Umsetzung:** Was ESAS sicher zählen oder auflisten kann, beantwortet es ohne Modell. Alles andere geht mit gezählten Zahlen und passenden Einträgen an das Modell. Aufgaben anderer Stellen stehen in der gemeinsamen Lageanalyse nur als Anzahl. Entfernungen haben immer einen genannten Bezugspunkt, bei unklarem Ort fragt ESAS nach.
- **Nicht umgesetzt:** SQL-Abfragen durch das Modell, Werkzeugaufrufe, Embeddings über Einsatzdaten, Fahrzeiten und Straßenentfernungen.
- **Offen:** Messung am NUC mit den neuen Benchmark-Gruppen und fachliche Abnahme durch den Anwender.

## 25.12.2026 – Hilfevideos: SKKM als Grundregel, keine doppelten Texte, bessere Sprache

- **Vorgabe:** Alle Hilfevideos fachlich prüfen, sprachlich verbessern und keine Beschreibung doppelt verwenden. SKKM ist die Grundregel. In ESAS führt jede Rolle ihre eigenen Tätigkeiten aus. Die Animation richtet sich nach dem korrigierten Text, nicht umgekehrt.
- **Festlegungen:**
  1. Maßgeblich ist die SKKM-Richtlinie in der 2. Auflage (Fassung 20.08.2026), ergänzend die ÖBFV Info E-31. Reine ESAS-Festlegungen sind im Katalog als solche bezeichnet.
  2. Im Film bedient die Rolle, die laut SKKM zuständig ist und in ESAS das Recht dazu hat.
  3. Alle Sprechertexte stehen in `e2e/video-hilfe/sprechertexte.json`. Ein Test verhindert gleiche und fast gleiche Sätze, Animationstitel und Katalogbeschreibungen.
  4. Der direkte E-Mail-Versand durch eine Stabsstelle wird nur unter der Voraussetzung gezeigt, dass der Leiter des Stabes ihn so festgelegt hat.
- **Umsetzung:** 22 Filme neu getextet, aufgenommen und vertont; Einzelheiten in `docs/video-hilfe/AENDERUNGEN.md`.
- **Nicht umgesetzt:** keine Änderung an ESAS selbst.

## 25.12.2026 – Hilfevideos: Stabsübung auch mit Leiter ohne Computer, Ton ohne Rauschen

- **Vorgabe:** Zwischen den Szenen darf kein Rauschen zu hören sein. Die Stabsübung soll auch zeigen, wie es läuft, wenn der Leiter des Stabes keinen Computer hat.
- **Umsetzung:** Alle Filme neu vertont, die Produktion prüft Rauschen und den Abstand von Ton und Untertiteln. Neuer Film `16-stabsuebung-ohne-computer`, auswählbar im Demomodus unter „Einführung“.
- **Nicht umgesetzt:** keine Änderung an Meldungen, Aufgaben oder Rechten.

## 25.12.2026 – Meldungsausgänge: Bestätigung durch den Leiter vor der Weiterleitung

- **Vorgabe:** Bei Meldungsausgängen bestätigt der Leiter des Stabes immer, bevor die Meldestelle weiterleitet. Ausnahme ist nur die direkte Kommunikation durch ein Sachgebiet selbst.
- **Umsetzung in den Hilfevideos:** Reihenfolge und Texte der Ausgangsfilme berichtigt, Test ergänzt.
- **Stand in ESAS (nicht geändert):** Druck und „Erledigt“ sind ohne Bestätigung gesperrt; arbeitet der Leiter ohne Computer, bestätigt die Meldestelle beim Abschluss, dass das Original abgezeichnet ist.
- **Nachtrag 26.12.2026:** Der Anwender hat beanstandet, dass im Film weiterhin vor der Prüfung telefoniert wird. In den beiden Filmen „Ausgang ohne Computer“ kam die Rückfrage von ESAS („bereits durch LtStb manuell abgezeichnet“) erst nach dem Anruf. Jetzt klickt die Meldestelle zuerst auf „Erledigt“, bestätigt die Abzeichnung und telefoniert danach. ESAS bietet diese Bestätigung nur zusammen mit „Erledigt“ an, die Meldung gilt dort also schon vor dem Anruf als erledigt.

## 26.12.2026 – S1 besetzt Bereitstellungsraum und Reserve, S6 trägt die Kontaktdaten ein

- **Vorgabe:** Kräfte ordnet dem Bereitstellungsraum oder der Reserve S1 zu. Vorher muss S1 sicherstellen, dass sie dort eingetroffen sind. Die Kontaktdaten in den Kacheln trägt S6 ein.
- **Umsetzung in den Hilfevideos:** Filme 03, 04 und 14 berichtigt, Test ergänzt. Film 04 zeigt die Eintreffmeldung an S1 vor der Zuordnung.
- **Stand in ESAS (nicht geändert):** S1 und S6 haben die nötigen Rechte. Rollen mit Schreibrecht am Einsatzboard können beides ebenfalls; ein Merkmal „eingetroffen“ gibt es nicht.

## 26.12.2026 – Hilfevideos: neue Sprecherstimme

- **Vorgabe:** Besserer Sprecher mit richtiger Betonung. Der Anwender hat aus fünf Hörproben Probe B gewählt.
- **Umsetzung:** Alle 23 Hilfevideos mit Supertonic 3, Sprecher 5 neu vertont (lokal, ohne Internetdienst, nur in der Videoproduktion). Auf dem Einsatzrechner läuft dafür nichts zusätzlich.

## 26.12.2026 – Hilfevideos: ruhiger Unterrichtstakt

- **Vorgabe:** Bild und Sprache langsamer, der Sprecher spricht wie ein Lehrer.
- **Umsetzung:** Sprechtempo rund ein Fünftel langsamer, längere Pausen zwischen Sätzen und Szenen, Handlungen erst nach Beginn der Erklärung. Alle 23 Filme neu aufgenommen, sie werden dadurch gut ein Drittel länger.
- **Anleitung:** `docs/hilfe/Hilfe.md` nennt jetzt 16 Themen in der Gruppe Einführung, darunter die Stabsübung ohne Computer beim Leiter des Stabes.

## 27.12.2026 – Abschnitte und freie Bereiche als Fläche in der ESAS-Karte

- **Vorgabe:** Freie Bereiche und Abschnitte lassen sich in der Lagekarte als Flächen darstellen. Erstellen und Anzeigen muss auch in ESAS möglich sein.
- **Umsetzung:** Die ESAS-Karte zeigt alle Flächen offener Kacheln. Bei Abschnitten und freien Bereichen lassen sie sich zeichnen, bearbeiten und entfernen. Gespeichert wird dieselbe Verknüpfung wie bei der Lagekarte, es gibt keine zweite Datenhaltung.
- **Festlegungen:**
  1. „Fläche entfernen“ in ESAS nimmt die Fläche auch aus den Lagekarten. „Verknüpfung aufheben“ lässt die Zeichnung dort wie bisher stehen.
  2. Eine Fläche in Kachelfarbe folgt einer Farbänderung der Kachel. Eine in der Lagekarte eigens gewählte Farbe bleibt.
  3. Rechte wie bisher: Bearbeiten mit Einsatzboard-Schreibrecht, Anzeigen für alle mit Leserecht. Auch nach „Einsatz beenden“ möglich.
- **Nicht umgesetzt:** Zeichnen schon im Dialog „Einsatzkachel anlegen“ (zuerst Kachel anlegen, dann zeichnen) und Neuzeichnen von Flächen für Einsatzstellen. Deren Flächen aus der Lagekarte werden angezeigt und lassen sich bearbeiten.

## 27.12.2026 – Meldungen verwerfen

- **Vorgabe:** LtStb und Meldestelle (wenn der LtStb auf Papier entscheidet) dürfen Meldungen verwerfen. Sie werden nicht gelöscht, sondern vollständig gesperrt und besonders gekennzeichnet.
- **Umsetzung:** Schaltfläche „Verwerfen“ im Meldungsformular mit optionalem Grund. Die Meldestelle bestätigt dabei die Entscheidung am Ausdruck. Danach lehnt der Server jede Änderung ab.
- **Festlegungen:**
  1. S3 verwirft wie bei der Bestätigung nur, wenn weder LtStb noch LtStbStv angemeldet ist.
  2. Verwerfen geht bis „Erledigt“ und ist endgültig.
  3. Hat der LtStb in ESAS bestätigt, kann die Meldestelle nicht mit einer Papierentscheidung verwerfen.
  4. Wartende E-Mails zu einer verworfenen Meldung werden nicht versendet. Die Simulation beantwortet sie nicht, die Lageanalyse lässt sie aus.
  5. Bestehende Aufgaben bleiben, weil sie schon begonnen sein können. Für Aufträge und Lagemeldungen entsteht „Verworfen durch …“ als Quelle fürs Einsatztagebuch, behandelt nach der Regel für geänderte Meldungen.

## 27.12.2026 – Demomodus: Videoauswahl nur einmal nach der Anmeldung

- **Vorgabe:** Die Videos dürfen nur einmal nach dem Login angezeigt werden. Ersetzt die Regel „einmal je Anmeldung und Browser-Tab“ vom 10.12.2026.
- **Umsetzung:** Die Auswahl erscheint einmal in dem Tab, in dem die Anmeldung erfolgt ist. Neuladen und andere Tabs oder Fenster zeigen sie nicht mehr. Die Statusseite zeigt sie jetzt auch im produktiven Einstieg nicht.
- **Festlegung:** Wird der Demomodus erst nach der Anmeldung aktiviert, erscheint die Auswahl bei der nächsten Anmeldung, nicht mitten in der Arbeit.

## 28.12.2026 – Simulationsvorlagen, Ladefehler und Start der Lagefragen-Läufe

- **Vorgabe:** Simulationsvorlagen korrigieren und Ladefehler im Benchmark einmal wiederholen. Geplante Läufe müssen sich einzeln starten lassen.
- **Anlass:** Im Benchmark lehnte ESAS 74 von 80 Simulationsantworten aller Modelle ab. Die Lageanalyse brach nach 2 von 40 Schritten mit `MODEL_LOAD_FAILED` ab. „Lagefragen · mit Einsatzdaten“ und „· mit Wissensbasis“ hatten keinen Start-Knopf.
- **Umsetzung Simulation:** Die Vorlagen nennen nur zulässige Absender und Felder und enthalten keine kopierbaren Beispielwerte. Zusätzlich gibt das Ausgabeformat dem Modell die zulässigen Kürzel vor. Besetzte Rollen fehlen dort als Absender. Das gilt auch im Übungsbetrieb.
- **Umsetzung Ladefehler:** Modell entladen, auf den Server warten, Fall genau einmal wiederholen.
- **Festlegung:** Fahrzeuge ordnet die KI neuen Einsatzstellen weiterhin nicht zu. ESAS hat diese Angabe bisher verworfen, die Vorlage verlangt sie nicht mehr.

## 28.12.2026 – KI-Vorlagen aktuell halten, Benchmark-Start läuft selbst durch

- **Vorgabe:** PR für die geänderten Vorlagen. Der Start des Benchmarks muss selbst dafür sorgen, dass ein Lauf durchläuft, zum Beispiel mit einem Neustart des Dienstes.
- **Anlass:** Sechs Prompt-Vorlagen standen auf dem Testsystem noch auf dem Stand vom 4.12.2026. Ein Lauf wurde mit `OPEN_REQUESTS` abgelehnt.
- **Umsetzung Vorlagen:** Das Update ersetzt ausgelieferte alte Fassungen. Selbst angepasste Vorlagen bleiben unverändert.
- **Umsetzung Start:** ESAS wartet auf laufende Vorgänge und versucht den Start selbst erneut. Hängt ein Vorgang, startet ESAS sich neu und setzt die Läufe fort. Abgebrochene Downloads und Videoübertragungen zählen nicht mehr als offene Anfrage. Das betraf auch die Rücksicherung.
- **Festlegungen:**
  1. Je Lauf höchstens ein automatischer Neustart, nie während einer Sicherung, eines Scans oder bei aktivem Stab.
  2. Der Master-Key musste beim Start entsperrt sein. Nur für die dadurch fortgesetzten Läufe ist das nach dem Neustart nicht erneut nötig, sonst bleibt er gesperrt.
  3. Eine automatische Abmeldung beendet gestartete Läufe nicht mehr. Entzogene Administratorrechte, ein gesperrter Benutzer, eine aufgehobene Ausführungsfreigabe oder ein aktiver Stab beenden sie vor dem nächsten Lauf.

## 28.12.2026 – Simulation nach Drehbuch

- **Bisher:** Das Sprachmodell erfand Einsatzstellen, Meldungen und den Verlauf.
- **Neu:** Einsatzstellen, Meldungen, Fristen und Vorräte stehen im Drehbuch der Szenariovorlage. Der Server entscheidet anhand der Meldungen des Stabes, ob sich die Lage zuspitzt oder entspannt.
  1. Die Übung läuft nur, wenn mindestens eine Stabsstelle angemeldet ist. Sonst steht die Übungszeit. Meldestelle und Admin allein genügen nicht.
  2. Ist keine zuständige Stabsstelle angemeldet, erteilt ESAS den Auftrag zur halben Frist. Er wirkt nach der Bestätigung durch den LtStb und bei angemeldeter Meldestelle nach „Erledigt“. Ohne LtStb bestätigt ESAS selbst. Ändert der LtStb den Text, gilt der geänderte Text. Nur besetzte Stellen können etwas versäumen.
  3. Anfragen und Anforderungen beantwortet der Server mit den Angaben des Drehbuchs. Fehlen Ort oder Menge, fragt die Stelle nach. Das gilt auch, wenn eine Zahl keinem Material eindeutig zuzuordnen ist („Sandsäcke für 3 Häuser“).
  4. Das Sprachmodell formuliert keine Meldungen und entscheidet nicht über die Lage. Es beurteilt nur Texte, zu denen kein Stichwort passt.
  5. Nach dem Schließen des letzten Browsers steht die Übung nach zwei Minuten. Reine Anzeige-Rollen zählen nicht als angemeldet.
  6. Unbesetzte Stellen: ESAS führt die Aufgabe zur Maßnahme (Neu, In Bearbeitung, Erledigt), teilt ohne S3 die nächstgelegene freie Einheit zu und wechselt ohne S2 den Status der Einsatzstellen. Eine Einsatzstelle bleibt bis zum Schluss „In Bearbeitung“.
  7. Den LtStb vertritt ESAS beim Bestätigen ausgehender Meldungen. Meldungen, die gerade jemand bearbeitet, lässt der Schritt aus. Erfasst die Meldestelle einen Ausgang vom Papier, gilt die Stelle im Absenderfeld als Verfasser, sonst der LtStb.
- **Szenarien:** Fristen, Mengen und Texte von „Hochwasser Bezirk Feldkirchen“ sind freigegeben. Bei Grundübung, Sturm und Winter sowie bei allen Koordinaten und Erledigungszeiten steht die fachliche Prüfung aus.
- **Ablösung:** Die bisherige Simulation ist entfernt. Vorlagen ohne Drehbuch lassen sich nicht mehr starten. Ersetzt die Festlegung vom 28.12.2026, dass Fahrzeuge neuen Einsatzstellen nicht zugeordnet werden.
- **Benchmark:** Die Fälle für Simulationsstart, einzelne Simulationsschritte und Hochwasserübung sind gestrichen. Gespeicherte Läufe bleiben lesbar.

## 28.12.2026 – Hilfevideos: Stimme mit besserer Betonung, ohne Einatmen

- **Vorgabe:** Bessere Betonung (gewählt: Hörprobe 3, Qwen3-TTS, Mann), keine Einatemgeräusche, weniger langsam (gewählt: Fassung A).
- **Umsetzung:** Alle 23 Hilfevideos neu vertont. Sprechtempo 4,7 Silben je Sekunde, 0,65 s Pause nach einem Satz. Ersetzt Stimme und Tempo vom 26.12.2026. Auf dem Einsatzrechner läuft dafür nichts zusätzlich.

## 28.12.2026 – KI-Modellbenchmark: Messplan importieren

- **Vorgabe:** Ein fertiges Testset muss sich im Adminpanel importieren und danach ausführen lassen.
- **Umsetzung:** Neuer Bereich „Messplan importieren“ im Modellbenchmark. Eine JSON-Datei enthält Etappen mit Läufen, Vergleichsmodellen und den erwarteten Einstellungen.
- **Festlegungen:**
  1. Der Import plant nur. Gestartet wird wie bisher in der Laufliste.
  2. Weichen Einstellungen ab oder fehlen Modelle, wird nichts geplant und nichts geändert. Modellwerte passt der Import nie an.
  3. Embedding-Modell und Wissensindex stellt der Import nach Rückfrage um. Das gilt auch für die Wissenssuche im Betrieb.
  4. Solange ein Lauf mit Wissensbasis geplant oder pausiert ist, wird kein neuer Index aufgebaut.

## 29.12.2026 – KI-Modellbenchmark: Endlose Wiederholung beendet den Lauf nicht mehr

- **Anlass:** Zwei Läufe brachen mit „Modell konnte nicht geladen werden“ ab, obwohl Modell und Grafikkarte fehlerfrei arbeiteten.
- **Festlegung:** Bricht Ollama eine Antwort wegen endloser Wiederholung ab, ist das ein Ergebnis des Modells. Die Antwort zählt als nicht abgeschlossen, der Lauf geht weiter.

## 29.12.2026 – KI-Texte nach der Messserie

- **Anlass:** Modelle übernahmen Beispiele und Hilfswerte aus den Texten von ESAS als Tatsachen.
- **Festlegungen:**
  1. Vorlagen enthalten keine Beispielnummern, die wie echte Einsatzdaten aussehen.
  2. Fachfragen beantwortet der Lage-Chat auch ohne angelegten Einsatz.
  3. Entfernungen und Suchbereich werden dem Modell beschriftet übergeben, Ähnlichkeitswerte gar nicht.
  4. Der LtStb ist Leiter der Stabsarbeit und Stellvertreter des Einsatzleiters. Entscheidungen über den Einsatz trifft der Einsatzleiter.
  5. Lageanalyse: Erledigte Maßnahmen als erledigt nennen und nicht erneut vorschlagen. Fehlt das Ergebnis, nur dieses abfragen.
  6. Lageanalyse: Offenes bleibt offen, Annahmen sind gekennzeichnet, Mengen und Fristen nur aus den Daten.
  7. Lageanalyse: Vorschläge nur für Stabsstellen mit Bedarf, höchstens 3 je Rolle, jede Maßnahme nur einmal.
  8. Zusammenfassung: Trend und Ausblick nur, wenn die Daten sie stützen.

## 30.12.2026 – KI-Texte nach den Kontrollläufen

- **Anlass:** Die neuen Texte brachten bessere Antworten, es blieben aber einzelne Fehler.
- **Festlegungen:**
  1. Lageanalyse: Für Bahnanlagen ist die ÖBB zuständig, für Trinkwasser der Wasserversorger, für das öffentliche Stromnetz der Netzbetreiber.
  2. Lageanalyse: Gemeldete Menschen in Not und Rettungswege haben Vorrang und erhalten einen Vorschlag, außer die Maßnahme ist erledigt.
  3. Lageanalyse: Jeder Vorschlag wird vor der Ausgabe mit erledigten Maßnahmen und bestehenden Aufgaben verglichen.
  4. Lage-Chat: „Dazu gibt es in ESAS keinen Eintrag“ nur, wenn weder Einsatzstellen noch Meldungen oder Aufgaben passen.
