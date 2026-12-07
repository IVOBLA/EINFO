# AP4 – Operativer Core: Entwicklungsverlauf

**Aktueller Stand (Core v18, Config v31, Geo v1):** Der reguläre
Serverstart verwendet ausschließlich die SQL-Core-Runtime. Alte operative
JSON-/CSV-Daten werden nicht importiert und sind keine Fehler-Fallbacks.
Auch die isolierten funktionalen Browser- und Lasttest-Fixtures verwenden reguläres SQL. Der ETB-Dienst und seine Quellen benötigen ausschließlich den Core-Transaktionskontext, einschließlich unveränderlicher Startgrenze. WMS, WMS-Lite, Chatbot und Fetcher nutzen SQL-Snapshots bzw. autorisierte Domänenoperationen. Noch keine Produktionsfreigabe.

Die folgenden Abschnitte dokumentieren den historischen Entwicklungsverlauf
(anfangs ausschließlich isolierte SQL-Fachdienste).

## Umgesetzte Grundlagen

- `operationalScenarios.mjs`: transaktionaler Start/Ende mit genau einer
  aktuellen Startgeneration, Audit und Nummernkreisen. Start und Ende
  sperren die Singleton-Zeile exklusiv; operative Transaktionen teilen
  die Sperre und prüfen die aktuelle Generation. GZ/Einsatznummer werden
  mit dem Fachdatensatz in derselben Transaktion vergeben. Sperrreihenfolge:
  Szenariozustand vor Nummernkreis vor weiteren Fachdatensätzen.
- `operationalPayloads.mjs`: private, unveränderliche Datei-Versionen
  mit SHA-256, Größenprüfung, referenzierter fachlicher Identität,
  Wiederholschutz, exklusiver Veröffentlichung und SQL-Sichtbarkeit erst
  nach Commit. Unklare Commits behalten verwaiste Bytes; noch keine GC.
  Backuppins erfassen veröffentlichte Versionen in einem SQL-Statement,
  ersetzen aber noch keinen konsistenten DB-/Dateipaket-Snapshot.
- `core-002.sql`: additive Core-Schemaversion 2 (Config/Geo unverändert);
  Schemaidentität, Sicherung, Restore und Runtime verifizieren die
  jeweils exakte unterstützte Version. Keine Änderungen an ETB-Daten.
- `operationalProtocol.mjs`: Speicherung normalisierter Meldungen mit
  GZ, Maßnahmen, Empfängern und tatsächlichen Zustandsabbildern je
  Revision. Wiederholte Erstellung mit derselben Request-ID vergibt
  keine zweite GZ; abweichender Inhalt/Benutzer wird abgewiesen.
  Bearbeitungen mit veralteter Revision werden abgewiesen, jede neue
  Revision erzeugt einen eigenen unveränderlichen Historieneintrag mit
  derselben GZ. Noch keine Einbindung in HTTP-, Mail-, Druck- oder
  Aufgabenpfade. Ein explizit vorbereiteter Normalbetriebs-Arbeitsbereich
  (Status planned, keine ETB-Startgeneration) erlaubt Core-Fachschreibvorgänge,
  aber keine ETB-Writes. Nach einem neuen Stabsstart sind alte Schreibaufträge
  gesperrt. Keine automatische Erzeugung eines fiktiven Einsatzes; AP6 muss
  die Vorbereitung und Archivierung mit Initialsetup verbinden.
- `operationalIncidents.mjs`: atomare Vergabe der Einsatznummer, wiederholbare
  Anlage per UUID, Koordinatenvalidierung, Spaltenwechsel und Wiedereröffnung,
  optimistische Revision und vollständige Änderungshistorie. Sortierter,
  szenariobezogener Abruf; keine Berechtigungskontrolle auf HTTP-Ebene oder
  Synchronisierung von Abschnitten/Einheiten in diesem Entwicklungsstand.
- `operationalTasks.mjs`: rollen- und szenariogebundene Aufgaben mit
  Mehrfach-Meldungsbezügen, FK-gesteuertem Schutz gegen Fremdszenarien,
  Wiederholschutz, Revision, Statusänderung, Frist und logisch gelöschten
  Aufgaben samt Historie. Erledigung aktualisiert verknüpfte Maßnahmen der
  zuständigen Rolle und ihre Meldungshistorie im selben Commit. Andere
  Rollen bleiben unverändert. ETB-Automatik, Sortierung und bestehende
  HTTP-Autorisierung sind noch anzubinden.
- `operationalUnits.mjs`: szenariogebundene operative Einheitendaten,
  atomare Einzel-/Sammelzuweisung mit erwarteter Quellkarte, automatischer
  Spaltenwechsel, Freigabe bei Abschluss der Karte und Historie. Nur
  `unit_assignments` ist die Quelle der Zuordnung; keine Doppelhaltung.
  Abschnittskarten, freie Bereiche, szenariogebundene Zuordnungen und
  aktive direkte/aggregierte Ressourcen sind im SQL-Modell abgebildet.
  Die Rückstufung eines Abschnitts löst Kindzuordnungen atomar mit
  Historie. Aktive Abschnitte zählen nur aktive Kinder; direkte
  Mannschaftsstärken bleiben getrennt für die Spaltensummen.
  Abgeschlossene Karten speichern den direkten Personalstand beim Abschluss;
  abgeschlossene Abschnitte deduplizieren historische Einheiten über ihre
  abgeschlossenen Kindkarten. Verfügbarkeit, Klone, Gruppenregeln,
  Abschnittsfarben werden aus dem Elternabschnitt abgeleitet und nicht
  redundant in Kindkarten gespeichert. Archivierung und Positionsverlauf
  bleiben noch anzubinden.
- Kontakte: Bei nachgewiesener fehlender DB-Verbindung/Identität liefert
  die API HTTP 503 mit stabilem Fehlercode, nicht irreführend eine
  leere Liste. Kein Rückfall auf die alte Datenbank.
- Reale PostgreSQL-/PostGIS-Integration einschließlich des echten
  Kontakt-Dienstes mit Runtime-Rolle (leerer Start, Einfügen, Abruf,
  Rollenfilter, Kanal, Feldoptionen, Löschen), konkurrierender Stabsstarts,
  paralleler Sequenzvergabe, Rollback, Ende-Warteschranke, konkurrierender
  Uploadrevisionen und Cross-Szenario-Fremdschlüssel.

## AP5 – produktive Config-Module (UI-Theme, Einsatztypen, Wetterkatalog)

Die Theme-API liest den installierten Config-Default und ggf. die
gespeicherte Revision aus `module_settings`. Admin-PUT protokolliert die
Revision und den Akteur in derselben Transaktion und aktualisiert nur
Config, ohne JSON-Fallback und ohne Dateiimporte. DB-Ausfall führt zu
HTTP 503; Installer-Defaults bleiben unverändert. Kein Zugriff des
Chatbot-Kontos auf die Modul-Einstellungen. Die bestehende Admin- und
Login-Berechtigung bleibt unverändert.

Die Einsatztypen werden in der bestehenden Reihenfolge ausschließlich aus
`incident_types` gelesen. Neue Typen werden aus berechtigten manuellen
Einsatzanlage-Vorgängen gelernt, transaktional und ohne Duplikate bei
gleichzeitiger Anlage. Der technische Audit-Eintrag wird mit dem Typ
bestätigt. Eine Config-Störung darf die operative Einsatzanlage nicht
blockieren; das Lernen meldet den Fehler im technischen Log, die
Typen-API liefert dagegen keine fingierte leere Liste.
Wetterklassifikation und SVG-Karte nutzen den installierten
`weatherCategories`-Katalog der Config-Datenbank (keine Laufzeitdatei).
Bei fehlendem Katalog wird keine falsche Klassifikation vorgenommen;
die bereits bestätigte Einsatzanlage bleibt gültig.
Gruppenstandorte für die Umkreissuche und Alarmierungsstatus werden
aus `group_locations` gelesen. Die WMS-Lite-Variante hatte die Datei
ohne Einfluss auf die Positionierung gelesen; dieser Zugriff entfällt.
Fehlende Config-Verbindung in der Umkreissuche führt zu HTTP 503.
Config-Schema v2 installiert zusätzlich die neutrale Startansicht der
Lagekarte. Der Admin speichert deren Einstellung inklusive Revision
und Audit im Config-Modul; die alte `lagekarte.json` wird nicht
gelesen. Die Vorschau nutzt bis zum Board-Cutover weiterhin dessen
bisherigen Reader.

## Noch offene produktive Umschaltung

1. Szenario-Kontrakt vollständig abbilden, sämtliche Stabsstatus-Leser
   einschließlich Deployment, Backups, ETB und Simulation umstellen.
2. Meldestelle/Geschäftsbuch und Historie/Empfänger/Druckstände, mit
   Lifecycle und ETB zusammenhängend transaktional schreiben.
3. Einsatzboard, Abschnitte, Einheiten, Mannschaften, Positionen,
   Aufgaben samt Historie und sämtlichen Exporten umstellen.
4. Dateipfade für alle operativen Dateitypen samt Zugriffskontrolle und
   Sicherung/Restore koordinieren; erst dann Rechte freigeben und
   alte Fachdateipfade entfernen.
5. AP5–7 (Config, Initialsetup/Archiv, Repository-Bereinigung).

### AP5 / AP7 – Druckanzahl, Auto-Import und Auto-Druck

- Druckanzahl (auch im eigentlichen Mehrkopiendruck), beide automatischen
  Druckvarianten und Auto-Import lesen Config-Module statt Laufzeit-JSON.
  Die bisherigen HTTP-Formate und Druckregeln bleiben erhalten. Ein
  fehlendes Modul oder eine SQL-Störung wird nicht durch Dateidaten ersetzt.
- Gemeinsamer transaktionaler Settings-Store mit pro Modul serialisierten
  Änderungen, Revision und Audit. Numerische authentifizierte IDs werden
  als kanonische Zeichenkette protokolliert; interne Timer verwenden
  explizite Systemakteure. Die installierte Auto-Import-Vorgabe ist aus;
  auch beim Prozessstart wird der Import nicht automatisch aktiviert.
- Die Installer-Seeds liegen getrennt von `server/data` in
  `server/db/seeds`. Die bereits abgelösten sechs Config-JSON-Dateien
  werden nicht mehr im Laufzeitdatenverzeichnis ausgeliefert. Noch von
  Übergangsmodulen verwendete Laufzeitvorlagen bleiben dort bis zum
  vollständigen Cutover. Das Installer-Staging enthält keine Laufzeitdaten.
- Config-Schemaversion 3 enthält die neutrale Druckanzahlvorgabe
  (automatisch, alternativ drei Blätter) und eine deaktivierte
  Auto-Import-Vorgabe. Keine Altdatenübernahme.

Die operative Druckhistorie, Zeilen-Cursor und die eigentlichen Importdaten
bleiben bis AP4 in der jeweiligen bisherigen Datenhoheit. Die vollständige
AP4–7-Abnahme ist dadurch noch nicht erreicht.

### AP4 – Ressourcenstatus und Positionshistorie (SQL-Domäne)

Core-Schema v3 ergänzt szenariobezogene Verfügbarkeit je Einheit und Gruppe,
Gruppen-Alarmierungsstatus sowie getrennte, unveränderliche GPS- und
Override-Positionsereignisse. Verfügbarkeit läuft anhand des Zeitpunkts ab,
ohne einen Hintergrund-Schreibvorgang zu benötigen. GPS hat Vorrang vor
manuellen Positionen; ein explizites Clear-Ereignis entfernt nur den
betreffenden effektiven Kanal, nicht die Historie. Verspätet eintreffende
GPS-Punkte überschreiben keinen jüngeren Stand; Wiederholungen sind
idempotent, abweichende Wiederholungen werden abgewiesen. Fachliche
Änderungen und Audit liegen in einer Core-Transaktion; keine neuen
Runtime-Rechte und noch keine Umstellung der HTTP-/Fetcher-Pfade.

AP5: PDF- und Zeilendruck-Initialisierung wiederholt bei Config-Ausfall
kontrolliert den DB-Abruf. Ein neuer Startauftrag entwertet eine alte
asynchrone Initialisierung bzw. deren Wiederholungs-Timer.

### AP6 – Initialsetup im SQL-Domänenmodell

Core-Schema v4 führt dauerhafte Initialsetup-Belege ein. Der SQL-Reset
sperrt die aktuelle Szenario-ID/Generation, lehnt einen aktiven Stab
und gültige Dateisicherungs-Pins ab und sichert **alle** operativen Tabellen,
einschließlich der Historien, ETB mit Vorschlägen, Positionsdaten und aller
veröffentlichten Dateiversionen. Das private ZIP enthält JSONL-Tabellen,
ein Manifest mit Datenbankidentität und Zeilenzahlen sowie nach SHA-256
und Größe geprüfte Payloads. Veröffentlichung erfolgt exklusiv nach
vollständig abgeschlossenem ZIP, Dateisync und Prüfsumme.

Erst danach werden die operativen Tabellen transaktional geleert;
die feste Spaltenstruktur bleibt erhalten, ein neuer inaktiver
Normalbetriebs-Arbeitsbereich erhält die Nummernkreise ab 1. Config und
Geo werden nicht angesprochen. Ein dauerhafter Reset-Beleg erlaubt
wiederholte identische Anfragen nach Prüfung des Archivs. Bei einem
Abbruch vor Commit bleiben alle SQL-Daten bestehen; ein bereits
erstelltes Archiv bleibt erhalten. Physische Payload-Dateien werden
noch nicht bereinigt (kein ungesicherter GC).

Reale PostgreSQL-Integration prüft aktive-Stab-/Backup-Pin-Sperre,
beschädigte Payloads, Rollback nach Archivveröffentlichung, ZIP-Inhalt,
leere operative Tabellen und Request-Wiederholung. **Noch nicht**
mit der Admin-/Stabsstart-Route verbinden, solange deren übrige
Schreiber dateiautoritativ sind. Die spätere API-Anbindung muss auch
Archiv-Download, Schutz vor unzulässigen Pfaden, bestehende Dateidienste
und vollständige Schreibkoordination umstellen.

### Lebenszyklus nach Stabsende und Board-Reset (Vorgabe 06.12.2026)

Siehe [Änderungsprotokoll](ANFORDERUNGEN_AENDERUNGEN.md). Schreibzugriffe
prüfen den Arbeitsbereich in einem von drei Modi (`operationalScenarios.withScope`):

| Modus | erlaubt bei | verwendet für |
|---|---|---|
| `active` | laufendem Stab | Einsatztagebuch |
| `operational` | laufendem Stab oder Normalbetrieb (`planned`) | Geschäftsbuch, Übernahme von Maßnahmen in Aufgaben, Sperren, Dateiablage |
| `board` | zusätzlich beendetem Stab (`ended`, gleiche Generation) | Einsatzstellen, Einheiten, Ressourcen/GPS, Fetcher/Import, Aufgaben samt Anhängen (Vorgabe 07.12.2026) |

`domain.atomic` sperrt außen im Modus `board`. Innere Zugriffe auf Journale,
Protokollsperren und Payloads (außer Aufgaben-Anhängen) lehnen einen beendeten
Stab mit `EINFO_WORKSPACE_ENDED` ab. Aufgaben selbst laufen im Modus `board`
und bleiben nach dem Stabsende bearbeitbar; das ETB übernimmt sie dann nicht mehr. So gelangen nach dem Stabsende keine Einträge in ETB
oder Geschäftsbuch, während das Einsatzboard weiterläuft.

Core v19 ergänzt die SECURITY-DEFINER-Funktion
`purge_operational_board(scenario_id, generation)`. Die Laufzeitrolle hat kein
DELETE auf Board-Tabellen; nur diese Funktion löscht und gibt die Zeilenzahlen
zurück.

- **Gelöscht:** `incidents`, `incident_history`, `incident_sections`,
  `incident_assignments`, `unit_assignments`, `vehicle_positions`,
  `group_status`, `unit_status` und Board-Einträge in `operational_audit`.
- **Zurückgesetzt:** `next_incident` beginnt wieder bei 1.
- **Gelöst:** Verweise aus `protocol_entries`, `tasks` und
  `attachment_references` werden auf NULL gesetzt; diese Zeilen bleiben bestehen.

Die Route `POST /api/reset` (nur Admin) legt danach die Einheiten aus den
Config-Vorlagen neu an. Das Initialsetup bleibt unverändert und leert weiterhin
alle operativen Tabellen inklusive ETB und Geschäftsbuch.

### AP5 – Asset-Proxy

Config-Schema 4 enthält den inaktiven Netzwerk-Default `assetProxy`.
Admin-Änderungen erhalten dieselbe atomare Revision und Auditspur wie
Druck-/Import-Module; der Proxy liest ausschließlich Config und antwortet
bei Ausfall mit HTTP 503. Der Asset-Cache bleibt als Payload auf dem
Dateisystem; eine frühere `assetproxy.json` wird nicht eingelesen.

### AP5 – Mail- und HTTP-Zeitpläne

Administrative Änderungen und Timer lesen die Config-Module `mailSchedule`
und `apiSchedule` und schreiben unter der modulspezifischen Transaktionssperre.
Ein Timer-Ergebnis darf nur den unveränderten Eintrag aktualisieren; parallel
bearbeitete oder gelöschte Einträge bleiben erhalten. Bei fehlender Config
wird kein Zeitplan geladen und kein neuer externer Auftrag begonnen.
Die alten JSON-Dateien verbleiben ausschließlich als inaktive Installationsseeds.
Eine garantierte Exactly-once-Zustellung an externe HTTP-/SMTP-Systeme
ist damit nicht gegeben; dafür wäre ein zusätzliches Zustellprotokoll nötig.

### AP5 – Rollenrichtlinien

Config-Schema 5 speichert auch explizit verweigerte Rechte (`none`).
Beide Admin-Rollenendpunkte sowie die Board-, Aufgaben-, Protokoll- und
Journal-Berechtigungsprüfungen verwenden die normalisierten Tabellen
`roles` und `role_app_permissions`. Ein Update samt technischer Auditspur
ist atomar; fehlende Admin-Zeilen bewahren die bestehende Admin-Regel.
Das Frontend lädt keine statische Rollen-Datei mehr. Die identischen drei
bisherigen Repository-Dateien entfallen zugunsten des Installationsseeds.
Benutzerkonten, Authentifizierungszustand und Schlüssel liegen noch im
bisherigen verschlüsselten Benutzer-Vault und sind separat umzuschalten.

### AP5 – Geo-Konsolenoptionen

Config-Schema 6 enthält `postgisOptions` einschließlich der gemeinsamen
Logging- und Timeout-Optionen. Nur die fest allowlisteten Werte werden
gespeichert. Der Chatbot erhält eine eigene lesbare View, keinen Zugriff
auf `module_settings` oder sonstige Konfiguration. Bei Config-Ausfall
wird Geo-Verfügbarkeit nicht positiv gemeldet; Query-Logging schreibt
keine Daten ohne bestätigte Logging-Optionen. Die DB-Connection bleibt
installereigen und unveränderlich.

### AP7 – Bereinigung der Dateivorlagen

Weitere doppelte Installations-/Laufzeitvorlagen für bereits umgestellte
Module (Einsatztypen, Standortkatalog, Autoimport) sind entfernt.
Der bisherige dateibasierte Reset überspringt solche Vorlagen auch dann,
wenn ein altes `initial/`-Verzeichnis sie noch enthält. Nur die
Datenbank-Installationsseeds bleiben versioniert; bestehende Zielsysteme
werden nicht bereinigt oder verändert.

### AP4 – Protokollprojektionen und Drucknachweis

Core-Schema 5 referenziert die tatsächlich gedruckte Meldungsrevision in der
unveränderlichen Historie. Wiederholung gleicher Drucknachweis-ID ist
idempotent; abweichende Ergebnisse werden als Konflikt abgewiesen.
Die SQL-Dienste liefern alle aktuellen Meldungen nach Geschäftszahl und die
chronologische Meldungshistorie aus konsistenten Statements. Archiv/Reset
berücksichtigt den neuen Fremdschlüssel. Die Core-Services akzeptieren
authentifizierte numerische Benutzer-IDs und speichern sie als Text.
Diese Projektionen/Nachweise sind noch nicht an die bisherigen
Druck-/HTTP-/CSV-Pfade angeschlossen; es erfolgt kein paralleler Schreibpfad.

### AP5 – Simulation-Worker

Das Config-Modul `worker` ist die einzige Autorität für Intervall und
Aktivierung. Der Prozess ohne DB-Zugang liest ausschließlich die
Loopback-GET-Schnittstelle mit bereits vorhandenem internem Servicetoken.
Deaktivierung und Config-Ausfall verhindern neue Verarbeitungsschritte;
ein separater Polling-Timer ermöglicht die Wiederaufnahme ohne Prozessneustart.
Das Szenariointervall kann das konfigurierte Basisintervall weiterhin
überschreiben. Keine zusätzlichen Datenbankzugangsdaten für Worker.

### AP5 – Situationsanalyse und Filterregeln

Config-Schema 7 stellt die KI-Analyseoptionen und Regeldefinitionen für beide
bisherigen Server-Admin-Endpunkte sowie den Chatbot bereit. Der Chatbot
liest nur eine auf die beiden Module begrenzte View; keine Schreibrechte.
Partielle Änderungen erhalten die übrigen Einstellungen, und die
Filterregeln werden nicht durch eine leere/unfilternde Vorgabe bei DB-Ausfall
ersetzt. Automatische Analysen starten nach Wiederkehr von Config erneut.
Operative KI-Ergebnisse, gelernte Vorschläge und Analysehistorie sind
weiterhin getrennt abzubilden.


### AP5 – Wetterkonfiguration (Config v16)

Gebiet, Anbieter, Abrufparameter, Stationsquellen, Schwellenwerte und KI-Regeln
liegen in Config. Der Installer installiert den Standard ausschließlich aus
`server/db/seeds/weather.defaults.json`; sparsame Overrides werden
transaktional mit Revision und Audit gespeichert. Der Open-Meteo-Schlüssel
wird separat authentifiziert verschlüsselt, ist im Admin-Panel nur schreibbar
und wird beim Zurücksetzen entfernt (verschlüsselter Leerwert). Bei fehlender
Config wird kein neuer Wetterabruf begonnen. Der Chatbot prüft nur eine
lesbare Projektion der aktuellen KI-Freigabe, auch bei altem Telemetriecache.
Wettercache und KI-Zusammenfassung bleiben vorläufig Telemetrie-Payloads;
die Einsatzstellenprojektion wartet weiterhin auf den operativen Core-Cutover.
Keine Übernahme einer vorhandenen Wetter-Konfigurationsdatei.


### AP5 – Admin-Bedienbarkeit und Szenariovorlagen (Config v17)

Jede fachlich änderbare Konfiguration muss im Adminpanel bearbeitet werden
können, einschließlich Prüfung, Rollenschutz, zuverlässigem Speichern und
Fehleranzeige. Installer-/Owner-Zugangsdaten bleiben geschützt.

Szenariovorlagen werden aus den fünf ausgelieferten Installationsseeds
erzeugt. Der Chatbot liest eine begrenzte SQL-View und hat keine Schreibrechte;
die vorhandenen Übungs- und Simulationslesepfade verwenden diese View.
Das EINFO-Adminpanel (KI & Chatbot → Szenariovorlagen) erlaubt Anlage,
Änderung und Löschung mit Revision und technischem Audit.
Die alte Laufzeit-Dateiverwaltung entfällt.

Pegel: vollständiger Admin-Editor für sämtliche Einstellungen zusätzlich
zur Quellenauswahl. Wetter: Definition zusätzlicher GeoJSON-Stationsquellen
einschließlich Feldzuordnung sowie deren Löschung im Adminpanel; neue
Quellen werden sofort für die Anbieterauswahl verfügbar.
