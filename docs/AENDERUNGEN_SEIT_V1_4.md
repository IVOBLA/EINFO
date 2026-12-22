# Änderungsanalyse seit ESAS Version 1.4 (AP1)

Stichtag 07.12.2026. Ausgewertet wurden alle in `main` gemergten Pull Requests #788–#959 (Stand Commit 6e942aa)
sowie der offene Dokumentations-PR #960. Vergleichsbasis ist der Stand des Übungslaufs mit ESAS v1.4
(17.–20.11.2026, vor #788). Versionskennungen: ESASV1.5/1.6 (01.12.), ESASV1.7 (#929), ESASV1.8 (#939),
danach Folgestand. Datenbankschema aktuell Core v24 · Config v38 · Geo v2.

Die Versionsübersicht für Anwender steht in
`docs/versionsuebersicht/ESAS_Was_ist_neu_seit_Version_1_4.md`. Sie enthält nur fachliche Änderungen;
rein technische Bereiche (Datenbankarchitektur, Installation/Deployment, Stabilität/Sicherheit/Performance, Tests)
sind nur hier aufgeführt (Vorgabe Anwender 07.12.2026).

## Ergänzung 21.12.2026 – Alarmzeit aus dem Einsatz-Feed

- *Behoben:* Die Alarmzeit importierter Einsätze war um 1 h (Sommerzeit 2 h) zu spät. Der Feed liefert Ortszeit ohne Zonenangabe; `parseAT` (`server/utils/fetcherInput.mjs`) las sie in der Zeitzone des Server-Prozesses, auf dem NUC also als UTC. Die Zeit gilt jetzt unabhängig von `TZ` immer als Europe/Vienna, auch an den Umstellungstagen; das betrifft ebenso das Feld `updated`. Einsatz-Info und Kartenpopup zeigen die Alarmzeit fest in Europe/Vienna an. Bereits gespeicherte Einsätze werden nicht nachträglich korrigiert.

## Ergänzung 19.12.2026 – KI-Modelle, Denkmodus und Wissensindex (#1042)

Keine Migration; neues Feld `think` je Aufgabe im bestehenden Config-Modul `llmTasks` (fehlt = aus).

- Denkmodus: Jede Ollama-Anfrage enthält `think` ausdrücklich. `true` nur bei Einstellung im Adminpanel und wenn `/api/show` die Fähigkeit `thinking` meldet. Hilfsanfragen (Websuche-Entscheidung, Adressnamen, JSON-Reparatur, Änderungsvorschläge, NLU) laufen immer ohne. Denktext ohne Antwort ergibt eine eigene Fehlermeldung ohne Wiederholung.
- Hilfsanfragen verwenden `num_ctx`, `num_batch` und `num_gpu` der zugehörigen Aufgabe; abweichende Werte lösten ein Neuladen des Modells aus.
- KI-Profil `gpu`: ein Modell für alle Textaufgaben mit gleichen Ladeoptionen (`server/utils/llmProfiles.mjs`), Ollama ab 0.40.21, `OLLAMA_KEEP_ALIVE=-1`, `OLLAMA_KV_CACHE_TYPE=q8_0`. `setup_kanban_models.sh` findet sein Verzeichnis selbst (bisher fest `/home/bfkdo/kanban`).
- Embeddings: `bge-m3` durch den Installer, Endpunkt `/api/embed` (kürzt zu lange Texte; `/api/embeddings` lehnt sie in aktuellen Ollama-Versionen ab). `LLM_EMBED_MODEL` hat Vorrang vor `CHATBOT_PROFILE`; bisher überschrieb das Standardprofil den Wert. Liefert Ollama für einen Text keinen gültigen Vektor (NaN oder lauter Nullen, bei `bge-m3` bekannt: ollama/ollama#13572, #15582), wird er in Teilen eingebettet und gemittelt.
- *Behoben:* Der Index-Neuaufbau brach mit „Invalid string length“ ab und hinterließ ein unbrauchbares Dateipaar, seit die Adressdateien in `chatbot/knowledge/Adressen/` liegen (rund 47.000 von 50.000 Abschnitten, die meisten Adressen doppelt). Geo-Datensätze kommen nur noch in den Index, wenn eine Aufgabe `geoSource` `rag` oder `both` verwendet. Adminpanel und Installer (`server/scripts/buildKnowledgeIndex.mjs`) lesen die Einstellung aus der Config-Datenbank, `npm run build-index` behält den Stand des bisherigen Index bei. Wortgleiche Dokumentabschnitte zählen einmal. Ergebnis: rund 2.500 Abschnitte statt 1.207 im ausgelieferten Index.
- Index am Gerät in `chatbot/data/knowledge_index/` statt in den versionierten Dateien, mit Angabe des Embedding-Modells (`server/utils/knowledgeIndex.mjs`). Passt es nicht zur Einstellung, ist die Vektorsuche aus, und das Adminpanel weist darauf hin. Ein fehlgeschlagener Aufbau lässt den bisherigen Index stehen; bestätigte Antworten werden übernommen.
- Wechsel des Embedding-Modells: Gut bewertete Chat-Antworten (`server/data/llm_feedback/`) werden neu eingebettet; bis das gelingt, bleiben sie aus Suche und Speicherung heraus. Ältere Erinnerungen der Simulation (`chatbot/data/memory_store.jsonl`) werden nicht mehr verwendet, weil ihre Vektoren nicht vergleichbar sind.
- *Behoben:* Das Timeout der Aufgabe gilt auch über 300 s. Bisher brach `fetch` jede Anfrage ohne Streaming nach 300 s ab (`UND_ERR_HEADERS_TIMEOUT`); betroffen waren Start und Operations der Simulation, der Simulations-Worker beim Warten auf den Schritt und der Scan (`server/utils/longWaitDispatcher.mjs`).

Auf dem Referenz-NUC noch nicht gemessen.

## Ergänzung 14.12.2026 – Katastrophenkategorien

Config v43: eigener Katalog `public.disaster_categories`, Adminpflege, Leseschnittstelle und getrennte Validierung für Stabsbeginn und Checklistenvorlagen. Migration 42→43 erhält alle Einsatzboard-Typen, Vorlagen und historischen Szenarien. CSV-Export mit neuer Kopfzeile, alter Import kompatibel.

## Ergänzung 14.12.2026 – Checklisten

Config v42 (Core v31, Geo v3): leere Tabelle `public.checklist_items`, Runtime- und Sequenzrechte, Prüfung im Restore-Pfad. Keine neue Datenbank oder Hintergrunddienste. Historische NULL-Einsatzarten bleiben bei unverändert mitgesendetem Anzeigewert „Unbekannt“ unverändert. Die Abnahme verwendet die echte Config-Migration 41→42 und Core-Transaktionen sowie die isolierte GUI-Spec 21 (`functional-checklists`). Die Filmauswahl im Demomodus wird erst am endgültigen Login-Ziel angeboten; Filmdateien bleiben unverändert.

## Zuordnung der Änderungen

| Bereich (Kapitel) | Pull Requests | Betroffene Anleitung |
|---|---|---|
| Einsatzboard | #855, #858–#860, #926–#930, #932, #952 | Hilfe.md |
| Fahrzeuge, Feuerwehren, Mannschaften | #828 (Alarmierung), #856, #857, #926, #932 | Hilfe.md, Hilfe_Admin.md (Stammdaten) |
| Aufgabenboard | #802, #809, #893, #918, #933, #952 | Hilfe_Aufgabenboard.md |
| Meldestelle und Protokoll | #794, #796–#802, #845, #911, #913, #931, #967 (Meldezettel-Scan) | Hilfe_Meldestelle.md, Hilfe_Admin.md, INSTALLATION.md |
| Geschäftsbuch und Einsatztagebuch | #913–#924, #933, #950, #956 | Hilfe_Protokolle.md (neu), Hilfe_Meldestelle.md |
| Lagekarte | #789, #790, #851–#854, #856, #858, #886, #934 | Hilfe.md |
| Wetter und Pegel | #872–#875, #880–#885, #956 | Hilfe.md, Hilfe_Aufgabenboard.md, Hilfe_Admin.md, WETTER.md, PEGEL.md, ETB-WETTER-PEGEL.md |
| E-Mail und Mail-Auswertung | #830–#833, #843, #844, #882, #894, #895 | Hilfe_Postfach.md, Hilfe_Admin.md |
| Dateiablage | #830, #835–#842, #868, #894, #923–#925 | Hilfe_Dateiablage.md |
| Kontakte | #845–#847, #892, #893, #906 | Hilfe_Kontakte.md |
| Spracheingabe und Text | #813, #815, #824–#829, #871, #965 | Hilfe_Meldestelle.md, Hilfe_Admin.md |
| Adminpanel | #834, #911, #952, #955, #960 | Hilfe_Admin.md |
| Datenbankarchitektur | #900–#910, #940–#947 | INSTALLATION.md, ap4-operational-core.md, postgresql-full-restore.md |
| Sicherung und Archivierung | #799, #867, #898, #950–#952, #955 | Hilfe_Admin.md, INSTALLATION.md |
| Externe Sicherung | #957, #958 | Hilfe_Admin.md, INSTALLATION.md |
| Rücksicherung, Notfall | #901, #909, #910, #937–#939, #958, #959 | Hilfe_Admin.md, INSTALLATION.md, notfallwiederherstellung.md, postgresql-full-restore.md |
| Initialsetup | #791, #855, #898, #952 | Hilfe_Admin.md, Hilfe_Meldestelle.md |
| Installation und Deployment | #795, #817–#823, #827, #838, #887, #922, #935, #936, #941, #947–#951, #957 | INSTALLATION.md |
| Stabilität, Sicherheit, Performance | #788, #828 (Anmeldung), #861–#866, #870, #892–#899, #903–#908, #912, #936 | INSTALLATION.md (Fehlerdiagnose) |
| KI und Chatbot | #788, #792, #793, #816, #966 (Ollama-Server je Aufgabe), #968 (Handschrift mit KI), #1042 (Modelle, Denkmodus, Wissensindex) | Hilfe_Admin.md, Hilfe_Meldestelle.md, INSTALLATION.md |
| Tests (rein technisch, keine Bedienänderung) | #803–#808, #810–#812, #814, #908, #912, #917, #948, #953, #954 | e2e/README.md |
| Werkzeuge außerhalb ESAS | #848–#850 (domain-gateway) | tools/domain-gateway.md |

## Veraltete Aussagen, die korrigiert wurden

| Fundstelle (vorher) | Veraltete Aussage | Korrektur |
|---|---|---|
| Versionsübersicht 30.11.2026, Kap. 8 | „Vor der Rücksicherung wird automatisch eine Sicherheitssicherung angelegt.“ | Es wird **keine** automatische Sicherung erstellt (`backupService.js`: „No automatic pre-restore backup“). |
| Hilfe.md | Schaltfläche „Log (CSV)“ im Kopfbereich | Entfallen; Journale unter „Protokolle“. |
| Hilfe_Admin.md | „Admin hat immer edit“ | Fachrechte der Rolle Admin sind einstellbar (#911). |
| Hilfe_Admin.md | Initialsetup setzt auf `data/initial/` zurück, Board wird archiviert | SQL-Arbeitsbereich: geprüftes Archiv, danach Reset der operativen Core-Daten. |
| Hilfe_Admin.md | Board-Reset archiviert das Board | Board-Reset löscht endgültig (Core v19, #952). |
| ANFORDERUNGEN_AENDERUNGEN.md | Aufklappzustand bleibt je Browser gespeichert | Abgelöst durch #955: beim Öffnen immer eingeklappt. |
| INSTALLATION.md | Speicherplatz für „Sicherheitssicherung“ bei Rücksicherung | Hinweis entfernt. |
| client/public | Hilfe_alt.pdf, Hilfe_gesamt.pdf, EINFO_Admin_Hilfe_v2.pdf, LinuxInstall.pdf | Entfernt (nicht mehr verlinkt, inhaltlich überholt). |
| Repository-Wurzel | Benutzerhandbuch.docx (Stand 2025, ohne Postfach, Dateiablage, PostgreSQL) | Entfernt; ersetzt durch die Hilfen unter docs/hilfe. |
| scripts/generate_help_pdfs.py | Alternativer Generator, überschreibt die Hilfe-PDFs mit fest codierten Altinhalten | Entfernt; einziger Weg ist `docs/build_hilfe.mjs`. |
| Protokolle-Schirm | Kein i-Button | Hilfelink auf Hilfe_Protokolle.pdf ergänzt. |

## Nicht als fertig dokumentiert

Folgende Punkte sind im Code teilweise vorhanden, aber nicht abgenommen; sie werden in den Anleitungen nicht als
freigegebene Funktion beschrieben (Quelle: `EINFO3_Offene_Punkte_Gesamt.md`, PR-Beschreibungen #949–#959):

* Last- und Langzeitabnahme, fachliche Gesamtabnahme EINFO3.
* Öffentliche HTTPS-Abnahme, reale DDNS-Kommunikation, reale Geo-Importe der übrigen sieben Bundesländer.
* Disaster Recovery: Neustart des gesamten Ersatzservers und Ausfall während des Datenbanktauschs.
* KI, Simulation und experimentelle Szenariopakete (zurückgestellt).


- 09.12.2026: Meldezettel-Scan: separater Ausschnitt unter Information/Auftrag aus gemessener Drucktextgrenze, bei älteren Layouts optische Trennung eines zusammenhängenden Druckblocks; Drucktext abgleichen, KI-Vorschlag im ursprünglichen Feld Information/Auftrag anhängen und direkt dort korrigieren oder ohne KI abtippen; Server validiert Scan-ID, Scope, Meldungs-ID und unveränderten bisherigen Inhalt. Übereinstimmende Vorschläge bei erneutem Scan und beim Neuanlegen ausblenden (Datum/Uhrzeit normalisiert vergleichen); beim Neuanlegen abgearbeitete und explizit übernommene Vorschläge bleiben bei Korrekturen und KI-Nachladen ausgeblendet. Protokollnummer aus der Auswertung und Vorschlagsanzeige ausgeschlossen, auch bei älteren Scan-Eingängen; ZU bleibt unverändert. Leere erkannte Von-/Kanal-Felder direkt ergänzbar. Scan-Ankreuzfelder nach Laden unter Bearbeitungssperre in den Formular-State übernehmen; veraltete Ladeantworten verwerfen, Zusammenfassung vom Formular-State ableiten und kontrollierte Häkchen aus dem State speichern.
- 09.12.2026: Scan-KI (#989): Alternative Kontrastaufbereitung, zeilenweiser Rückfall bei unvollständigem Meldungstext, Validierung von Datum/Uhrzeit und Tokenabbruch, Fehler statt stiller Leerantwort; Wiederanlauf nur fehlender/fehlerhafter Felder. Strukturierte datensparsame Scan-KI-Diagnose im technischen Log.
- 09.12.2026: Meldezettel-Scan PDF: neue Abhängigkeit `pdfjs-dist` (Server, inkl. vorkompiliertem `@napi-rs/canvas`; Node ≥ 22.13) – `services/scan/pdfPages.mjs` rendert PDF-Seiten mit 300 dpi im Serverprozess (WASM-Decoder für JBIG2 über `wasmUrl`, sonst werden Schwarz/Weiß-Teile still ignoriert). Upload-Route nimmt `application/pdf` an (Antwort zusätzlich `items`), eSCL fällt auf `application/pdf` zurück. KI-Aufbereitung `prepareImageForAi`: Zuschnitt auf den beschriebenen Bereich (Rahmen/Linien ausgeblendet), Kontrast relativ zur örtlichen Papierhelligkeit, Mindesthöhe 96 px. `paperLevel`/`inkMask` nach `imageOps.mjs` verschoben (gemeinsam für Erkennung und KI).
- 09.12.2026: GPU-Vorrang Scan: scanAi entlädt vor jedem Feld andere Modelle (`/api/ps` + `keep_alive: 0`) und nach leerer Warteschlange das Vision-Modell; neuer interner Endpunkt `GET /api/internal/scan-ai-status` (Loopback + Service-Token); Chatbot `scan_gpu_priority.js` wartet in `doLLMCall` bei laufendem Scan auf demselben Ollama-Server (max. 10 min, Abfrage alle 2 s) und entlädt danach das Scan-Modell.
- 09.12.2026: Meldezettel-Scan: Winkelsuche im ganzen Bild (Formtyp je Winkel, Auswahl der vier Winkel über Viereck, Seitenverhältnis und Abstand; Dicken-Filter stufenweise 50/35/25 % der Winkelstärke; Nachmessen der Spitze in voller Auflösung) – Fotos mit Hintergrund. Tinte relativ zur örtlichen Papierhelligkeit (Kacheln), Ankreuzfelder über Suche des gedruckten Kästchens (±60 %). Scan-KI: think=false für Modelle mit Fähigkeit „thinking“, Ausschnitte für die KI ≤ 1024 px.
- 09.12.2026: Meldezettel-Scan: QR-Code (10 mm, ECC L, Alphanumerik-Inhalt „MZ2/…“, Version 1) rechts unten in der Bestätigungszeile; Suche ±25 mm je Ecke, bei Fehlschlag 2×-Vergrößerung + Otsu; Scan-Layout-Version 3.

- 09.12.2026: Wetter-Gebiet über Gemeinden: Raster per PostGIS auf die gewählten Gemeinden + Rand zugeschnitten (Rasterzellen, die das gepufferte Gebiet berühren); Gemeindenamen-Abgleich OSM ↔ GeoSphere über normalisierten Schlüssel (Sankt/St.); Rand ist Teil des Geo-Schlüssels (Neuaufbau bei Änderung); Messwerte bei geändertem Raster verworfen.

- 09.12.2026: Meldezettel-Scan: Passmarken als Winkel auf den Rahmenecken (Erkennung über Dicken-Filter, Bezugspunkt äußere Winkelspitze), QR-Code links im Kopfbereich, Scan-Layout-Version 2.

- 08.12.2026: Chatbot-Health-Check von Modellabfragen getrennt; Live-Diktat-Abbruch während Initialisierung abgesichert; Scan-Fehlerhilfe ergänzt.

- 08.12.2026: Deployment-Regression `ERR_MODULE_NOT_FOUND` im geschützten Datenbank-Installer behoben: KI-Embedding-Auflösung aus dem DB-Umgebungsmodul ausgelagert; tatsächlichen Staging-Einstiegspunkt und Restore-Worker ohne KI-Modul getestet.


- 08.12.2026: Gesprächskontext in beiden Chat-Oberflächen und API-Pfaden ergänzt; begrenzte User-/Assistant-Nachrichten, kontextbezogene Folgesuche und expliziter Neustart.

- 08.12.2026: KI-Gesprächskontext bei Benutzer-/Arbeitsbereichs- und Übungswechsel getrennt, Browser-Request begrenzt, Ollama-Streaming nur mit Abschlussereignis als erfolgreich gewertet; Textantworten bei nicht gestreamten Lagefragen ohne JSON-Reparatur.

- 09.12.2026: Performance und offene KI-Review: PDF-Rendern, Bildanalyse und Vorschau des Meldezettel-Scans in einen begrenzten Worker ausgelagert; aktueller GEO-Intent und aktuelle POI-Kategorie haben bei Folgefragen Vorrang. Isolierter Vergleich mit PostgreSQL 17/PostGIS 3.5, 500 Einsatzkarten, rund 500 Meldungen, 20 angemeldeten Clients, 45 Schreiboperationen/Minute als Sollrate und parallel einem synthetischen vierseitigen PDF: p95 aller HTTP-Anfragen 1.881 → 101 ms, p99 2.836 → 134 ms, keine HTTP-Fehler. Scan selbst 3,39 → 4,16 s. Ohne Scan p95 104 → 106 ms. Kurze lokale Messfenster (15–18 s), keine Messung am Stabsserver, keine KI-/Sicherungslast; PDF-Seiten ohne Passmarken ergeben erwartete fachliche Erkennungsfehler. Ein separater gültiger Meldezettel wurde erfolgreich per Worker erkannt.
  Ergänzende Prüfungen: lokaler Chromium mit 504 Karten (BAWZ-Ansicht) bis sichtbare Kartendaten 1.113 ms kalt / 633 ms mit Browsercache; 518 Meldungen bis sichtbare Meldung 408 / 267 ms. Je ein Messlauf, externe Dienste blockiert, kein Dauerlastnachweis. Die initialen JS-Ressourcen haben rund 2,99 MB entpackt bzw. 850 KB übertragen. Backup-/Systempakettests auf regulärem Dateisystem statt RAM-Testverzeichnis wiederholt: 64 von 65 bestanden, GPG-Agent in der Testumgebung nicht verfügbar. Drucklayout-Test vergleicht nun identische Meldungsinhalte mit/ohne Passmarken und QR-Code, statt Meldung mit Leerformular.
  GEO-Review: Explizite Gebäude-/Adressbezüge werden auch ohne wiederholtes Zählwort berücksichtigt; Radius und Mittelpunkt bleiben beim Wechsel von Liste zu Anzahl erhalten. POI-Anzahl wird in PostGIS vor der Vorschau-Begrenzung ermittelt, statt lediglich die höchstens fünf bzw. 500 ausgegebenen Zeilen zu zählen.
  Ergänzender Mischlastlauf am isolierten System (60 s, 30 Clients, 60 Schreiboperationen, drei vierseitige PDF-Uploads und tatsächlicher Core-Sicherungsauftrag): 2.176 HTTP-Anfragen, 0 Fehler, p95 143 ms, p99 267 ms. Core-Sicherung abgeschlossen, 385.991 Byte Dump, rund 1,8 s vom Start bis zur Statusmeldung. Alle drei Uploads HTTP 200, vier erwartete Testseiten je Upload; p95 Einsatzboard 209 ms, Meldungsübersicht 147 ms, Protokoll-Schreiben 80 ms. Kein Live-System/Dauerlastnachweis. Infrastruktur-GEO-Anzahlfragen behalten außerdem die gesamte konfigurierte Kategoriegruppe in PostGIS und JSONL; Vorschau-Limits beschränken nicht den Zählwert.

- 09.12.2026: Anwenderhilfen aktualisiert: Mehrfach- und Sammellöschung im Postfach, Gemeinde-Wetterraster, Meldezettel-Scan-Ablage, Scan-Vorschlagsregeln in Admin-Hilfe sowie Klarstellung der Aufgabenbearbeitung nach Stabsende und der fehlenden KI-Einsatzfreigabe.

- Core v24: Benutzerbezogene Wetterwarnungsrevisionen mit Lese- und Tonstatus; persistente, atomare Tonfreigabe.
- KI: Wetter-/Pegel-Kontext serverseitig anhand einer gemeinsamen BBox neu aggregiert.

- Config v38: KI liest Geo-Schlüsselwörter über eine begrenzte View. Geo v2: lokale Adressen über feste, validierte SQL-Funktion; importierte Geodaten bleiben nur lesbar.

### 10.12.2026 – KI-Aktionsgrundlage
Core v25: eindeutige Vorschlags-/Bestätigungsindizes im bestehenden operativen Audit (damit in Archiv und Datenbanksicherung enthalten). Config v39: Modul aiActions mit standardmäßig deaktivierter Freigabe, vom Hauptserver verwaltet. Der Chatbot erhält keine Core-Verbindung und keine Config-Schreibrechte.

### 10.12.2026 – KI-Gedächtnis
Core v26: Schema ai_memory mit knowledge und append-only history. Der Hauptserver prüft die Sichtbarkeit und Zugriffsvoraussetzungen; kein direkter Core-Zugang für den Chatbot. Die semantische Auswahl nutzt vorhandene RAG-Embeddings. Das gemeinsame Wissen wird revisionsabhängig in den Analyse-Cache-Key aufgenommen. Die bestehenden Core-Dumps enthalten beide Tabellen; die Backup-Rolle erhält ausschließlich lesende Rechte. Einsatzbezogene Revisionen werden im operativen Audit archiviert, beim Löschen des Szenarios werden die zugehörigen aktuellen Einträge entfernt. Dauerhaftes Benutzer-, Rollen- und Systemwissen bleibt erhalten.

### 10.12.2026 – Lernen aus Rückmeldungen
Core v27 speichert Bewertungen und Korrekturen dauerhaft im KI-Gedächtnis. Config v40 ermöglicht die standardmäßig deaktivierte Wiederverwendung vergleichbarer Erfahrungen. Die Verwaltung zeigt Lernstatistiken und erlaubt das Entfernen ungeeigneter Rückmeldungen.

### 10.12.2026 – KI-Aktionen für Meldestelle und Einsatztagebuch
Meldungen und ETB-Einträge können bei entsprechender Freigabe vorbereitet und ausdrücklich bestätigt werden. Die Aktionshistorie im Adminpanel zeigt abgeschlossene Vorschläge.

### 10.12.2026 – Geografisches KI-Gedächtnis
Geo v3 speichert bestätigte lokale Ortsinformationen getrennt von Importdaten, mit kontrollierten Funktionen, räumlicher Filterung und nachvollziehbarer Änderungshistorie. Verwaltung und Chat-Aktionen ermöglichen Speicherung, Korrektur und Vergessen.

### 10.12.2026 – Einsatzbezogene Chatarchivierung und Rollenwissen
Core v28 archiviert abgeschlossene KI-Gesprächsbeiträge mit Einsatz-, Benutzer- und Rollenbezug. Rollenwissen und Erfahrungen werden in separaten rollenspezifischen Modellaufrufen berücksichtigt.


## 11.12.2026 – PR #1006 (in Prüfung)

PostGIS-POI-Listen und Zählungen liefern echte Gesamtzahlen, paginierte strukturierte Antworten und explizite Bezirksfilter. Bezirksgrenzen werden beim Geo-Import aus administrativen Grenzen übernommen. Fehlende Grenzen dürfen nicht durch die Einsatz-BBOX ersetzt werden. Rollenwissen wird über den vorhandenen Vorschlags- und Bestätigungsdienst gespeichert.

## 12.12.2026 – PR #1012 Lagekarte ↔ Einsatzboard (in Prüfung)

- Core v29 (`core-029.sql`): eindeutiger Index auf `incidents.details->'mapLink'->>'lid'`. Verknüpfung
  (`details.mapLink`: lid, GeoJSON EPSG:4326, Hash, Stil, Geometrierevision) und Verantwortlicher
  (`details.responsible`: Momentaufnahme plus stabile Kontakt-ID aus Config) liegen in der bestehenden Kachel;
  Revision, Historie (`map-link`, `map-geometry`, `map-unlink`, `responsible`), Archiv, Sicherung, Board-Reset und
  Initialsetup gelten unverändert. Keine PostGIS-Extension in Core (Core bleibt ohne Geo lauffähig). Update per
  regulärer Migration, keine Datenübernahme nötig; bestehende Kacheln und Kartendaten bleiben unverändert. Ältere
  Stände starten nicht gegen Core 29 – Rollback nur mit Rücksicherung der vor dem Update erstellten Core-Sicherung.
- Neue Routen `GET/POST /api/lagekarte/links`, `PATCH/DELETE /api/lagekarte/links/:lid`; `POST /api/cards` mit
  `mapLink`/`responsible`; Kontaktsichtbarkeit je Leser in einer Config-Abfrage (keine N+1), Maskierung in allen
  Kachelantworten. Geometrieprüfung ohne neue Abhängigkeit, Eckpunktbudget vor der Selbstschnittprüfung.
- Lagekarte-Sicherung: Strukturprüfung des nativen Formats, atomares Schreiben, `lagekarte_vorher.<ext>`.
- Lagekarte-Adapter `server/public/esas/lagekarte-esas-link.js` (Asset-Proxy-Injektion, keine Änderung an
  `main.js`); Rückkanal Board-Dialog per `localStorage`-Übergabe und `BroadcastChannel`; Echtzeit per Socket.IO.
- Tests: Unit, PostgreSQL-Integration über `server.js` (CI-Job postgres-restore), Playwright
  `15-lagekarte-verknuepfung.spec.mjs` gegen die gecachte Lagekarte offline, Werkzeug
  `e2e/tools/lagekarte-native-roundtrip.mjs`.


### 13.12.2026 – Ergänzende Abnahme zu PR #1012

- Geoman-Schnittgeometrie statt alter Koordinaten verwenden; Innenringe/Mehrfachflächen in der Karte erhalten.
- Bestehende native Objekte für synchronisierte Beschriftung/Geometrie in-place ändern, damit Popup, Sperre und sonstige Optionen erhalten bleiben.
- Benutzergruppen, ihre Mitglieder und Sichtbarkeit beim ergänzenden Original-Import bzw. Schnitt erhalten; native URL-Intervallimporte bleiben einmalig mit stabiler Gruppen-ID registriert. Auto-Export und Abgleich koordinieren den Originaldialog.
- Lesemodell ergänzt um bestehendes Einsatzboard-Bearbeitungsrecht; Schreibrechte weiterhin über unveränderte Serverprüfung.
- Ergänzende HTTP-, PostgreSQL-Restore- und Browser-Regressionstests für A07/A15/A17/A18; Original-Lagekarte A11/A12 bleibt unabhängig zu prüfen.
- Hilfevideos 03 und 09 unverändert; späterer eigener Auftrag.

### Arbeitsplatzgrundlage (Config v41, AP1 in Arbeit)
Nur Darstellungseinstellungen in vorhandenen Config-Modultabellen; standardmäßig deaktiviert. Keine Änderung der Core- oder Geo-Schemata.

### 13.12.2026 – AP1 S1 (in Prüfung)

Config v41: Anzeige-Konfiguration der Arbeitsplätze im bestehenden Config-Modul; keine operative Migration. Gemeinsames Layout, vorhandene Stores und APIs, getrennte S1-Personalrechte und gemeinsame Board-Aggregation. Minimaler Fehlerfix GEO-Intent: Krankenhäuser werden nicht mehr als Ressourcensuche nach „Kran“ erkannt.

- Core v31 (`core-031.sql`, PR #1028): Gründe für die Nicht-Verfügbarkeit von Gruppen und Einheiten einschließlich serverseitiger Pflichtfeldprüfung; Schema-Update erforderlich.

- Core v30 (`core-030.sql`): optionale ursprüngliche Fahrzeug-Mannschaftsstärke zur Wiederherstellung nach operativer S1-Reduktion; Schema-Update erforderlich.

- 13.12.2026 – Arbeitsansichten: Persönliche Panelreihenfolge, Position links/rechts/gesamte Breite und verschiebbare Spaltentrennung für alle Arbeitsplätze; Standardlayout wiederherstellbar.

- 13.12.2026 – S1: Nach einem Speicherfehler kann die aktuelle Mannschaftsstärke geladen werden, ohne den eingegebenen Entwurf zu verwerfen.

- 13.12.2026 – Arbeitsansichten: Kompaktes Zahnrad im Kopfbereich neben Lagekarte; Layout speichern nur bei geöffneter Konfiguration.

- 13.12.2026 – S3: Im ETB-Panel offene Vorschläge mit aufklappbaren Details, Übernehmen und Verwerfen statt Kurzansicht vorhandener Einträge; bisherige Dialogschaltflächen bleiben erhalten.

### 12.12.2026 – optionaler KI-Modellbenchmark (PR #1007, in Prüfung)

- Abgleich mit main (16.12.2026): Die generische Wartungsverriegelung wird als Core v32 (`core-032.sql`) nach den bereits freigegebenen Migrationen zur Lagekarte, Mannschaftsstärke und Nicht-Verfügbarkeit installiert. Keine bestehende Migrationsnummer wird überschrieben.

Getrennte Modul-Tabellen in Core/Config ohne Änderung der regulären Schemaversionen, explizite eingeschränkte Runtime-Grants, bestätigter Rollback-only-Simulationsprüfpfad, Testfallkatalog und optionale Admin-API mit revisionssicherer Fallverwaltung und Rohdaten-freien CSV/JSON-Exporten. Admin-Navigation nur bei erreichbarem Modul. Laufzeit-, Installer- und Zielsystemabnahme sind offen.

- Separater SQL-/Admin-Dropin-Lifecycle über geschützten Bootstrap und PostgreSQL-Peer-Authentifizierung; fremde Core-/Config-Sitzungen blockieren die Änderung. Normaler Fullsetup bleibt unverändert.

- Produktionsnaher OCR-Adapter für verifizierte Feldausschnitte: reale Bildaufbereitung, Prompt-Fingerprint, Modell-Digest-Prüfung, Wiederholungen und Textbereinigung; CER/WER und weitere skalare OCR-Metriken im Export. Noch nicht in die Laufzeitsteuerung verdrahtet; vollständige Meldezettel und echte Referenzfälle bleiben offen.

- Benchmark-Sicherheitsprüfung: fehlende Core-Rollback-Bestätigung hält die persistente Wartungssperre; Ollama-Exklusivität und tatsächliche Entladung werden anhand des Speicherstatus verifiziert, HTTP-Weiterleitungen und abweichende OCR-Server werden abgelehnt.

- Gemeinsame Produktionskonstruktion von Modelloptionen und Simulationsvertrag sowie optionaler Promptadapter für Start, Operations und Chat: versionierte Vorlagensicht, fester Seed, vorhandene Chat-Historienaufbereitung. Kein generischer Ersatzprompt, keine Änderung der produktiven Konfiguration; Kontextversorgung und vollständige Laufzeit bleiben offen.

- Ergebnisvergleich und Export: Wiederholungsnummer und Ollama-Version bleiben erhalten; eigene Fallrevisionen werden pro Testfall abgeglichen, nicht pauschal pro Modellgruppe. Abweichende oder fehlende Revisionen verhindern den Vergleich. Aggregierte Auswertungen trennen unterschiedliche Ollama-Versionen.

- Testplan speichert freigegebene Scan-Referenzen ohne Bildkopien pro Modell/Wiederholung; Auflösung der exakten Config-Revision mit erneuter Hashprüfung. Lineare Schnelltest-Auswahl, eindeutige Modellidentitäten und 10.000-Schritte-Limit.

- 16.12.2026: Benchmark-Auswertung und Export erweitern die Reproduzierbarkeit: Stichprobenumfang, getrennte gemessene Zeit-/Token-Quantile, beobachtete Residenzwerte (keine Hardware-Spitzen), gewichtete OCR-Zählungen und RAG-Metriken pro K. Unbekannte Werte bleiben unbekannt. Gemeinsames Simulations-K.-o.-Kriterium mit Rückrollnachweis; keine automatische Parameterübernahme.

- 16.12.2026: Gemeinsame, zeitparametrisierte Zusammenfassungs-Aufbereitung und Promptbuilder in Produktion und Benchmark. Benchmark verlangt expliziten isolierten Snapshot plus Fallzeitpunkt, verwendet wirksame Sampling-/Tokenparameter der Zusammenfassungs-Konfiguration und ändert kein produktives Modell. Die produktive Zusammenfassung verwendet weiterhin ihre normalen Datenleser, Nachbearbeitung und Fallbacks.
- Codex-Finding (16.12.2026): Profilvergleich akzeptiert konsistente feldspezifische OCR-Promptrevisionen und prüft Revisionen fallweise gegenüber Testmatrix und Baseline.
- Wartungssperre: lokale Lease-Instanzen sind auch bei derselben Lauf-ID voneinander isoliert; parallele Freigaben und noch laufende Markerprüfungen blockieren eine weitere Freigabe. Regressionen für Resume, überlappende Freigabe und verspätete Bestätigung nach Recovery.

- 16.12.2026: Benchmark-Installationsoptionen im separaten Offline-Deploy und im Fullsetup (vor Dienststart) delegieren an den bestehenden geprüften Modul-Lifecycle. Kein rekursives Sperren, keine Änderung der bisherigen Standardoptionen. Argument-, Dry-Run-, Reihenfolge- und Fehlerfortpflanzungstests; reale ausgelagerte Fullsetup-/Lifecycle-Abnahme in CI ausständig.
- 16.12.2026: Gemeinsamer produktiver Promptbuilder für generative Situationsfragen und Benchmark; Rollen- und Handlungsregeln bleiben unverändert, deterministische Geo-Antworten bleiben außerhalb des Modellpfads. Isolierter Fallkontext, Kontextlimit, Gesprächsverlauf und Ablehnung nicht angebundener Antwortpfade getestet. Kontextversorgung und tatsächliche Retrieval-/Antwortpfade bleiben offen.
- 16.12.2026: Analyse-Promptbuilder und evidenzgebundene Lagedaten-Zusammenstellung gemeinsam mit der produktiven Lageanalyse genutzt. Getrennte globale/rollenisolierte Promptvarianten und JSON-Output getestet; tatsächliche autoritative Kontextbereitstellung, Nachbearbeitung, Fachbewertung und Laufzeitsteuerung bleiben offen.
- 16.12.2026: PDF-Ergebnisbericht serverseitig über vorhandenes PDFKit, optionales Admin-API und Download im Benchmarkpanel. Gemeinsame aggregierte Messwerte, Simulationsnachweise und unbekannte Werte ohne Rohprompts, Antworten oder Scans; Admin-/Status-/Größenprüfung, vollständige Einzelwerte per CSV/JSON. Hoverhelp, API- und Versionsdokumentation ergänzt.
- 17.12.2026: Die 48 synthetischen Geo-Retrieval-Fälle im Katalog `2026-12-17.1` verlangen die exakte Treffermenge. Recall und MRR allein sind kein Nachweis: Präzision im Top-K und fehlende, zusätzliche oder doppelte Treffer in der gesamten Liste werden separat gemessen. Ausdrückliche Fehlmengen zählen als Fehler; unbekannte oder widersprüchliche Nachweise erfüllen den Profilvergleich nicht. CSV/JSON und PDF enthalten skalare Kennzahlen und Abdeckung, keine Treffer-IDs; keine Änderung produktiver Modelle oder Freigabe zur Ausführung.
- 17.12.2026: Die 48 synthetischen Geo-Retrieval-Fälle im Katalog `2026-12-17.2` verwenden identische verfügbare BBOX-Daten für lokale und globale Anfragen. Die produktive Intent-/Kategorie-/Scope-Logik und echte GeoIndex-Kategoriesuche werden mit isoliertem synthetischem Korpus geprüft: 30 zuvor falsch geroutete Fälle korrigiert (explizit unbegrenzte geografische Bestandsabfrage und sechs unregelmäßige Kategorie-Pluralformen). Tatsächliche betriebliche Einschränkungen bleiben Statusfragen; negierte oder widersprüchliche räumliche Angaben schalten die BBOX nicht automatisch ab. Keine produktive Datenbankabfrage, Modellaufrufe oder Laufzeitfreigabe. PostGIS-/semantische Retrieval- und sichere Laufzeitintegration weiterhin offen.
- 17.12.2026: AP1 – Core-v32-Wartungsmarker mit eigener UUID je Erwerb, zusätzlich zur Lauf-ID. Prüfung und bedingtes SQL-Delete sind generationsgebunden; eine fehlgeschlagene Aufnahme darf keinen fremden Marker übernehmen. Regressionen mit zwei unabhängigen lokalen Sperrinstanzen und einem gemeinsamen Marker (einschließlich Wiederaufnahme, Recovery und atomarem Freigabekonflikt); reale PostgreSQL-Prüfung mit zwei unabhängig verifizierten Runtime-Pools in der regulären isolierten CI ergänzt. Core v32 ist noch nicht freigegeben, main bleibt unverändert. Vollständige prozessübergreifende Abschottung und Zielsystemfreigabe weiterhin offen.
- 19.12.2026: AP1/AP3 – der interne Simulations-Rollbackpfad bindet die persistente Wartungsgeneration an genau dieselbe SQL-Transaktion und hält die Markerzeile mit FOR KEY SHARE. Core-v32 ist noch ungemergt; die eng begrenzte SECURITY-DEFINER-Funktion hat festen Suchpfad, kein Public-Execute und keine erweiterten Marker-UPDATE-Rechte. Lokale Freigabe/Recovery blockiert bis bestätigtem Transaktionsende, verworfene oder fremde Generation führt zu Recovery. Reale PostgreSQL-Regression in der isolierten regulären CI prüft falsche Generation, zeitlich begrenzten konkurrierenden Delete, unveränderte operative Daten nach Rollback und Single-Connection-Pool. Keine produktive Ausführungsfreigabe.
- 19.12.2026: AP1/AP4 – Benchmark-Repository und Runner binden sämtliche Ausführungsstatus- und Checkpoint-Änderungen an das zur Lauf-ID passende, transaktionsgebundene Lease. Bei verlorenem Lease ist kein Status- oder Ergebnisschreibzugriff zulässig; die Wartungsverriegelung bleibt gegenüber unklarer Bereinigung autoritativ. Die echte PostgreSQL-Regression prüft Wiederaufnahme mit anderer Generation und unabhängigen Runtime-Pools sowie blockierten Marker-Delete nach Mutation, aber vor Commit. Kein neuer Datenbankzugriff außerhalb der bestehenden Repository-Transaktionen, keine Ausführungsfreigabe.
- 19.12.2026: AP4/AP6 – die bisher separat erzeugten Einzelfaktorprofile werden jetzt als explizite, aufgabenbezogene Varianten in den Testplan, die produktive Promptkonstruktion und den tatsächlichen Modellaufruf übernommen. Identischer Modell-Digest bei unterschiedlichen, prüfbaren Profilen ist zulässig; doppelte Varianten, gemischte implizite/explizite Baselines und abweichende Basiskennungen werden abgelehnt. Basis-Fingerprint, Einzelfaktorgrenze, feste Seed-/Stop-/Batchparameter und effektiver Ausführungs-Fingerprint geprüft. Kontextbudget für Chat-Historie entspricht der geplanten Variante; vor Wechsel wird das bisherige Modell auch bei gleichem Digest nachweislich entladen. Separat abgearbeitete Langzeittestsequenzen je Profil. Nur generative Aufgabenpfade, kein fiktiver OCR-/Retrieval-Parametervergleich, keine produktive Parameterübernahme oder Ausführungsfreigabe.
- 19.12.2026: AP1/AP4/AP6 – interner konfigurationsgebundener Laufplaner und Manager-Planungsfunktion. Basismodell aus normalisierter ESAS-Task-Konfiguration (inklusive Zusammenfassungs-Overrides), ausgewählte installierte Kandidaten anhand gebündeltem Inventar und Modellfähigkeiten, explizite taskbezogene Profilvarianten, feste Modell-/Server-/Ollama-/Konfigurationsidentität und Zeitlimit. Wiederprüfung nach Modellbeschreibungen sowie vor Inferenz; Cloud-Tags, direkte Ollama-Cloud-Adresse und Remote-Alias-Metadaten abgewiesen. Vollständigkeit des gewählten Standardkatalogs, exakte aktive Custom-Revisionen, verifizierte Scanreferenzen und getrennte Langzeitfolgen, 10.000-Schritte-/32-MiB-Grenzen. Kein Modell-Download, keine ungefragte Konfigurationsänderung, keine Modellbelegung bei Planung. Die echte PostgreSQL-Regression führt Planung, Queue, Manager, Lease, sequenzielle Checkpoints und Freigabe mit einem ausdrücklich gemockten Modell durch; kein realer Modellqualitätsnachweis. Ausführungs-API/Worker, Netzwerk-/Prozessabschottung, vollständige Kontextversorgung sowie OCR-/RAG-/Langzeit-Abnahme weiterhin offen.
- 19.12.2026: AP1/AP4 – bedarfsgestarteter Node-Benchmark-Worker hinter internem IPC, getrennt von autoritativer Core-Wartungslease, Datenbanktransaktion und Kontextbereitstellung. Keine Weitergabe von DB-Zugangsdaten über die Worker-Umgebung; Core-Anwendungsmetadaten verbleiben im Elternprozess. Start-Handshake, auftragsgebundene RPCs, Zeitlimit/Abbruch, nachgewiesene Modell-Entladung und bestätigtes Worker-Prozessende. Acht Regressionen mit realem Kindprozess bzw. Startfehler, lokalem gemocktem Ollama-HTTP und Core-Probe: Wiederverwendung des warmen Modells, kontrollierter Abbruch, Prozessverlust, Startfehler, ungültige Ausführungspfade, Rollback-Nachweis. PostgreSQL-Integrationsfixture erweitert auf tatsächliche Planung, Manager, Kindprozess, HTTP-Testserver, zehn Checkpoints und Entladung/Freigabe (CI-Nachweis offen). Keine echte Modellqualitätsmessung, keine Betriebssystem-Sandbox, noch kein produktiver Service-Anschluss oder Ausführungsfreigabe.
- 19.12.2026 – AP1/AP4. Codex-Hinweis zur Worker-Bereinigung behoben. Auch bei HTTP 500 während des Entladens und verlorener Wartungsberechtigung wird der Kindprozess beendet. Ein fehlgeschlagener Bereinigungsnachweis bleibt beim zweiten Aufruf erhalten. Zwei Regressionen mit echten Kindprozessen prüfen das Prozessende und die fortbestehende Recovery-Sperre.
- 19.12.2026 – AP4/AP5/AP7. Manager meldet aktuellen Fall, Aufgabe, Modell und Server, Gesamtumfang sowie gemessene Schritte und Restzeit seit dem letzten Start. Die Prognose umfasst die Testschritte einschließlich Checkpoint, ohne Abschlussbereinigung. Lokaler Worker erfasst Linux-Systemauslastung mit /proc/stat und /proc/meminfo sowie optionale NVIDIA-Stichproben mit zeitlich begrenztem nvidia-smi. Maxima des Gesamtsystems und Stichprobenzahl pro Messgröße in JSON/CSV sowie gruppiert im PDF. Die Modellresidenz bleibt getrennt. Unveränderte produktive Modellkonfiguration. NVIDIA-Auswertung anhand von Testdaten geprüft, Referenzhardware und vollständige Ausführung noch ausständig.
- 19.12.2026 – AP5/AP7. Lesende Vergleichsansicht und Admin-API für gespeicherte Läufe, gruppiert je Aufgabe, Server, Modell und Profil. Serverseitiger Abgleich mit Plan und Basis, getrennte Formatquoten, Fachprüfung, Pflichtfälle, Laufzeiten und Systemwerte. Begrenzte Abfrage ohne Rohantworten oder Folgekontexte, keine automatische Übernahme. Adminpanel-Hilfe, Inventar, technische API-Dokumentation und Versionsübersicht aktualisiert. PostgreSQL-Integrationsprüfung um Vergleich und Datenprojektion ergänzt.
- 19.12.2026 – AP1/AP3/AP8. Core v32 sperrt die 44 bestehenden operativen Tabellen in public und ai_memory bei exklusiver Wartung über Anweisungstrigger. Die gemeinsame Sperrzeile in einfo_meta bleibt auch ohne Wartungsmarker vorhanden. Laufende Schreibtransaktionen halten eine geteilte Sperre bis zum Transaktionsende. Die Aufnahme benötigt eine exklusive Zeilensperre und prüft anschließend den Stabsstatus erneut. Die Core-Rolle darf die Sperrzeile nicht direkt ändern. Nur die gesondert zugelassene Prüftransaktion darf während der Wartung operative Änderungen erproben. Ein aufgeschobener Constraint-Trigger erzwingt deren Rückrollung. Die Prüfung vor dem Datenbanktausch kontrolliert die Sperren und weist offene Wartung zurück. Keine Aktivierung des Benchmarkbetriebs.
- 19.12.2026 – AP1/AP8. Config v44 und Geo v4 ergänzen die allgemeine Wartungssperre für 26 Config-Tabellen und drei lokale Geo-Tabellen. Der reguläre Geo-Import prüft vor dem Start Identität und Wartungsstatus. Eine bestehende Sitzung der Importrolle verhindert die koordinierte Aufnahme. Die jeweils zuständige Serverrolle erhält einen eingeschränkten Funktionsaufruf. Chatbot und Importrolle erhalten kein Umschaltrecht. Core speichert den Marker vor dem ersten Teilschritt und entfernt ihn erst nach bestätigter Freigabe beider anderen Datenbanken. Eine unterbrochene Freigabe lässt sich nach unabhängiger Integritätsprüfung mit der ursprünglichen Erwerbskennung abschließen. Die Prüfungen vor dem Restore-Tausch umfassen alle drei Datenbanken. Die Wartung ändert keine Importtabellen. Die Abschottung unabhängig gestarteter externer Prozesse, insbesondere direkter Schreibzugriffe auf importierte Referenzschichten, und die administrative Wiederherstellung sind noch offen. Keine Freigabe für den Produktivbetrieb.
- 19.12.2026 – AP1/AP8. Die interne Wiederanlaufprüfung prüft bei fehlendem Core-Marker auch die zugehörigen Config- und Geo-Sperren. Der PostgreSQL-Integrationstest beendet einen separaten Core-Prüfprozess per SIGKILL während einer noch offenen Änderung am Stabsstatus-Zeitstempel. Er prüft das Ende der Datenbanksitzung, die Rücknahme der Änderung und den fortbestehenden Schreibschutz aller drei Datenbanken. Die Freigabe erfolgt mit einer auf diesen Test beschränkten Integritätsprüfung. Die administrative Wiederherstellung im Betrieb bleibt offen.
- 19.12.2026 – AP1/AP8/AP9. Core v33, Config v45 und Geo v6 vergleichen bei Wartungsende die geordneten Zeilenprüfsummen von 73 geschützten Tabellen. Geo v5 sperrt zusätzlich neue Verbindungen der Importrolle und gibt nur ein zuvor vorhandenes Verbindungsrecht zurück. Die Offline-Befehle inspect und recover prüfen den Wartungsvorgang im gestoppten System. Unterbrochene Modellläufe erfordern eine leere Modellbelegung auf allen im Plan nachgewiesenen Servern. Vorgehen und Grenzen stehen in modules/ki-benchmark/RECOVERY.md. Die Ubuntu-Prüfung umfasst die Wiederherstellung vor dem ersten Modellschritt. Beim Playwright-Übungslauf bleiben Aktionsspur und Fehlerbilder erhalten, die wiederholte Aufzeichnung von DOM und Bildschirm entfällt in CI. Die Ausführung im Produktivsystem bleibt gesperrt.
- 19.12.2026 – AP6/AP7/AP8. Die Referenz im optionalen Benchmark übernimmt die Vorgaben zum Denkmodus aus #1042 pro Aufgabe und Modell. ESAS und Benchmark berechnen dieselben Stoppzeichen. Das Zeitlimit der Aufgabe gilt auch bei langen Modellantworten. Die Admin-Hilfe erklärt die Offline-Prüfung und den kontrollierten Wiederanlauf nach einem Abbruch.
- 19.12.2026 – AP1/AP4/AP8. Das gemeinsame Wartungstor erfasst Netzwerkscans, Uploads, die KI-Warteschlange und den abschließenden Entladeversuch unabhängig von der HTTP-Antwort. Die PostgreSQL-Integrationsprüfung kontrolliert den explizit deaktivierten Denkmodus am simulierten Modellserver.
- 19.12.2026 – AP1/AP7/AP8/AP9. Optionale Modulerkennung in der vorhandenen Admin-Antwort. Die Deaktivierung sperrt Katalog, Bearbeitung, Vergleich und Export. Config serialisiert den Wechsel mit Schreibzugriffen auf eigene Fälle. Das separate Ausführungsrecht bleibt schreibgeschützt. Der Ubuntu-Test prüft Wechsel, Datenerhalt und Wegfall der Erkennung nach Entfernung.
- 21.12.2026 – AP7/AP9 (#1007, 3.1). Offline-Freigabeweg `install.sh enable|disable` für die Benchmark-Ausführung. `enable` mit denselben Vorbedingungen wie `install` (Deployment-Sperre, gestoppte Dienste, inaktiver Stab, keine fremden Sitzungen, keine offene Wartung); `disable` immer möglich. Config-Modulrevision 2 (`config-002.sql`, Entfernung `config-remove-002.sql`) mit append-only Tabelle `ki_benchmark_execution_log` (Zeitpunkt, Systembenutzer, Rechner, vorher/nachher); nicht prüfsummiert, Laufzeitrolle nur `SELECT`. `inspect`, `GET /api/admin/ki-benchmark` und Adminpanel zeigen Status und letzte Änderung lesend. Unit-, PostgreSQL- und Ubuntu-Fullsetup-Test ergänzt.
- 21.12.2026 – AP3/AP4/AP5 (#1007, 3.3). Die Core-Rückrollprobe des Benchmarks legt in jeder Transaktion einen festen fiktiven Arbeitsbereich (`modules/ki-benchmark/fictionalBase.mjs`, Version `leer-2026-12-21.1`) mit eigenem Nummernkreis an und richtet `scenario_state` nur innerhalb der zurückgerollten Transaktion darauf aus; der echte Arbeitsbereich wird abgelehnt. Online-Rollen kommen aus der Basisdefinition, nicht aus den Sitzungen. Die Probe weist einen leeren Ausgangszustand nach und liefert Version und Digest; Core (nicht der Worker) speichert `baseVersion`/`baseDigest` je Ergebnis. Langzeitkontext, Vergleich (`baseMismatches`), JSON/CSV-Export, Offline-Nachweis und Prüfpaket prüfen bzw. enthalten den Ausgangszustand.
- 21.12.2026 – AP3/AP4/AP7 (#1007, 3.5). Laufgruppen `analysis` und `situation-question` (quick/full) über `textProvider` mit isoliertem fiktivem Kontext; `start` und `operations` (ohne ScenarioPack) über `standardSimulation.mjs` mit Core-Rückrollprobe, fiktivem Ausgangszustand und deterministischer Fallvorgabe (Rollen, Einsatzstelle i1, Rückfrage Nr. 17) je Fall; Auswertung gegen den Core-Validierungskontext. Modus `custom` für aktive eigene Textfälle mit Revisionsprüfung beim Laden; Prüfpaket und Übernahmeempfehlung für eigene Fälle ausgeschlossen. Laufliste und Modellabfrage um die neuen Aufgaben erweitert.
- 21.12.2026 – AP1/AP8/AP9 (#1007, 3.7). `install.sh preflight`: lesende Vorprüfung für das Messfenster ohne Sperren- oder Dienständerung. Root liest nur Hauptprozess-ID und Umgebungswerte des laufenden Servers; die übrigen Prüfungen laufen gestaget als postgres (systemctl show, pgrep, Ollama `/api/version|ps|tags`, nvidia-smi, statfs, SQL-SELECT). JSON-Bericht, Rückgabewert 0/2/1. `NUC.md` beschreibt den Ablauf nach dem Merge einschließlich Reihenfolge Stopp → `enable` → Start, `EINFO_EXTERNAL_WRITERS=0` und Entladen der Modelle.
- 21.12.2026 – AP9 (#1007, 3.9). Upgrade-Test Geo v3 → v6 auf bestehendem Bestand mit Importrolle: Ortsdaten bleiben erhalten, die neue Wartungssperre entzieht der Importrolle die Verbindung und stellt sie wieder her.
- 21.12.2026 – AP7/AP8 (#1007, 3.10). Ursache der sporadischen ECONNRESET im Playwright-Langlauf: Node schließt ruhende Keep-Alive-Verbindungen nach 5 s, ein direkt verbundener Client kann sie im selben Moment wiederverwenden. `keepAliveTimeout` 65 s, `headersTimeout` 66 s (`server/utils/httpServerTimeouts.mjs`). nginx nutzt zum Upstream kein Keep-Alive, der Betrieb über nginx ist nicht betroffen. INSTALLATION.md: Ausführung nur im Wartungsfenster, Funktionsumfang und `preflight`.
- 21.12.2026 – KI-Benchmark: Arbeitsbereichsprüfung (`exerciseRuntime.workspace`, Profilübernahme in `repository.mjs`, `preflight`) akzeptiert neben `planned` auch `ended`; Bedingung ist `active=false` ohne Demomodus, die Startgeneration wird nicht mehr verlangt. `preflight` zählt `whisper-server` nicht als blockierenden Kindprozess.
- 21.12.2026 – Installation (#1044): `modules/ki-benchmark/install.sh` stoppt bei `install`, `remove` und `enable` laufende Dienste (`kanban-server`, `kanban-wms`, `chatbot`) selbst, nur bei inaktivem Stab, und startet genau diese nach Erfolg wieder; bei Fehler bleiben sie gestoppt (Meldung mit Startbefehl). `deploy.sh` prüft vor Sicherung und Dienststopp, dass das Code-Update nicht als root läuft und keine fremd besessenen Dateien im Installationsverzeichnis liegen (ohne `node_modules` und `server/data`), statt mitten im Checkout abzubrechen.
- 21.12.2026 – KI-Benchmark (#1044): Bedienung nach der Installation ohne Konsole. Config-Modulrevision 3 (`config-003.sql`): Funktion `public.ki_benchmark_set_execution(boolean,text,text,text)` (`SECURITY DEFINER`, `search_path` fest, `PUBLIC` ohne EXECUTE, nur `einfo_config_runtime`) setzt die Ausführungsfreigabe und protokolliert selbst mit `tool='adminpanel'` und neuer Spalte `esas_user`; kein direktes UPDATE/INSERT für die Laufzeitrolle. Route `PUT /api/admin/ki-benchmark/execution-grant` (Admin; Freigeben mit Master-Key, inaktivem Stab, ohne Wartungsmarker). Laufstart stoppt Fetcher, Chatbot und Worker (`benchmarkServices` in `server.js`, Fetcher-Start in `startConfiguredFetcher` zusammengeführt) und startet genau diese nach `settle` wieder; laufender Einmal-Import ergibt 409. `externalWritersConfirmed:true` im Startaufruf ersetzt `EINFO_EXTERNAL_WRITERS=0` (gilt je Lauf, `=1` sperrt, fremde Sitzungen weiter geprüft). `ollama.unloadAll` entlädt vor dem ersten Aufruf je Server und Lauf einmal alle geladenen Modelle (`/api/generate`, `keep_alive:0`); später geladene fremde Modelle brechen weiter ab. `preflight` meldet Kindprozesse und geladene Modelle nur noch als Hinweis.
- 22.12.2026 – KI-Benchmark, Folge-PR 3.1. Neue Laufmodi `knowledge-quick`/`knowledge-full` für den Stabschat. `query_router.getEnhancedContext` hat dafür einen isolierten Modus (`options.isolated`): gleiche Absichtserkennung, Vektorsuche, Formatierung und Grenzen, aber ohne Sitzung, Einsatz-Memory, Wetter, Pegel, Einsatzstellen und Geodatenbank. `knowledgeProvider.mjs` bindet den Index-Fingerabdruck (Embedding-Modell samt Digest und Server, Dokumente, Abschnitte, Digest über Abschnitts-IDs, Quelldateien, Textprüfsummen, Metadaten und Vektoren, Suchgrenzen) an den Laufplan und prüft ihn vor jedem Fall und am Laufende. Ein Ausfall des Embedding-Servers bricht den Lauf ab, statt ohne Fundstellen weiterzumessen. Exklusivitätsprüfung mit Ausnahme genau für dieses Embedding-Modell; am Laufende wird es entladen. Fundstellen stehen nur im Einzelergebnis und im Prüfpaket (Schema 2, vertraulich), nicht in Vergleich, CSV, JSON oder PDF. Katalog `2026-12-22.1`: Referenzfakten der 40 Chatfälle mit Quelldatei und Seite (`chatReferences.mjs`). Keine Datenbankmigration.
- 22.12.2026 – Chat-Vorlage, Folge-PR 3.2. Config-Schema 46 (`config-046.sql`): `chat_user_prompt.txt` nennt Quellen nur bei Fundstellen. Die Migration vergleicht den SHA-256 des gespeicherten Texts mit dem bisherigen Seed, getrennt für `module_defaults` und `module_settings`; angepasste Texte und deren Revision bleiben unverändert. `GET /api/llm/prompt-templates` liefert zusätzlich `hints` (Name, Hinweis, Regeltext), wenn einer angepassten Chat-Vorlage die Regel fehlt.
- 22.12.2026 – KI-Benchmark, Folge-PR 3.3. Aufgabe `rag` heißt in Oberfläche und Dokumentation „Geo-Suche“ und ist als `quick`/`full` ausführbar. `geoProvider.mjs` ruft `query_router.getEnhancedContext` im isolierten Modus mit dem Fixture-Korpus des Falls statt PostGIS auf; Modell, Vorlage und Parameter kommen aus der Chat-Aufgabe. Core berechnet die Treffermenge (`requireExactRetrieval`, `expectedIds`), der Worker liefert nur die Antwort. Die beiden bisher bestandslosen Fälle `rag-hospital` und `rag-police` haben jetzt einen fiktiven Bestand; `rag-hospital` ohne „Folgefrage Seite 2“.
- 22.12.2026 – KI-Benchmark, Folge-PR 3.4. `POST /api/admin/ki-benchmark/scan-import` liest eine ZIP-Datei (`scans/`, `solltext.csv`, Format in `modules/ki-benchmark/MELDEZETTEL.md`) vollständig im Speicher (`zipReader.mjs`, `scanImport.mjs`), zerlegt ganze Blätter über `scanService.prepareSheet` (gleiche Erkennung wie der Meldezettel-Scan, ohne Scan-Eingang und KI) und speichert die Ausschnitte in einer Config-Transaktion. Bytegleiche Ausschnitte mit geändertem Solltext ergeben eine neue Revision. Laufgruppe `mode: scan` mit OCR-Auswertung (`ocr` im Vergleich); kein Prüfpaket. `GET /catalog` zählt aktive freigegebene Ausschnitte, bisher immer 0. Keine Datenbankmigration.
- 22.12.2026 – KI-Benchmark, Folge-PR 3.5. Laufgruppe `mode: pack-course` (`packCourse.mjs`, Version `pack-verlauf-2026-12-22.1`): 36 Takte zu 10 Minuten mit eigenem fiktivem Pack und dem produktiven Weltkern (`computeWorld`, `applyTickRules`). Der Weltstand ist eine reine Funktion des Takts. Weltmeldungen und angenommene Antworten werden als getrennte bestätigte Schritte in der Rückroll-Folge des Core wiedergegeben; `operationalSimulationProbe` kennt dafür Schritte der Phase `experimental`. Die strikte Anwendung erlaubt `bezugNr` in dieser Phase nur für ausdrücklich übergebene offene Rückfragen. Aufgabenwirkungen (`user_effects`) sind nicht Teil des Verlaufs. Keine Datenbankmigration.
- 22.12.2026 – KI-Benchmark, Folge-PR 3.6. Update- und Wiederherstellungsmatrix in `docs/INSTALLATION.md`, geprüft durch `server/test/benchmarkMatrixIntegration.test.mjs` (alle 16 Kombinationen der Modulrevisionen, Abbruch vor jeder SQL-Anweisung von Installation und Entfernung, Config 45 → 46 mit und ohne Modul, Sicherung mit den Nur-Lese-Konten und Rücksicherung über den produktiven Datenbanktausch, vollständiges Objekt- und Rechteinventar nach der Entfernung). Eigener CI-Schritt in `postgres-restore`. Der Fullsetup-Test wiederholt die Installation mit `--mit-benchmark`. Keine Änderung an Migrationen oder Lebenszyklus.
