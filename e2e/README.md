# ESAS/EINFO – Playwright-Tests (verkürzter Testlauf)

Basis: Fehlerbilder und Anforderungen aus dem ersten Testlauf mit ESAS v1.4.

| Datei | Prio | Inhalt |
|---|---|---|
| `tests/01-protokolle-alle-stellen` | 1 | Jede Stelle (LtStb, LtStbStv, S1–S6, MS) legt Eingang + Ausgang über die Oberfläche an; Pflichtfelder, Doppelklick, Nur-Lesen, Bestätigung, Auto-Aufgaben |
| `tests/02-parallel-asynchron` | 1 | **Alle Stellen gleichzeitig, aber nicht synchron** (eigener Browser-Kontext, eigenes Tempo); nichts geht verloren, Nummern eindeutig/lückenlos, Übersicht nie leer (Regression „0 Protokolle") |
| `tests/03-simulation-verkuerzt` | 1 | Hochwasser-Verlauf verkürzt: MS → LtStb (bestätigt, Aufträge) → S2 (Einsatzstellen) → S1/S3–S6 (Aufgaben Neu → In Bearbeitung → Erledigt) |
| `tests/04-uebersichten` | 1 | Meldungsübersicht (Anzahl/Spalten/Sortierung/Suche/Offen-Alle/Priorität/Live-Update/Fehlertoleranz), Einsatzboard, Aufgaben-Board jeder Stelle |
| `tests/13-fachliche-abnahme` | 1 | Bearbeitungssperre zwischen Stellen (423 mit Namen, Freigabe bei Abmeldung), Bestätigung nur durch LtStb (Identität aus Sitzung, kein Zurücknehmen durch andere Rollen), Rechteentzug/Löschen durch Admin beendet Sitzung und Sperren, Mail-Relay nur Admin, keine vom Client behauptete Rolle, keine internen Fehlerdetails; operative Sicherung im Stabsbetrieb mit ETB/Geschäftsbuch (CSV/Excel); Anzeige-Bildschirm-Rolle bleibt ohne Eingabe angemeldet, Stabsplatz wird nach Inaktivität abgemeldet (Browser-Uhr) |
| `tests/14-admin-hoverhelp` | 1 | Hoverhelp im Adminpanel per Maus und F1, Panel-Hilfe mit allen Pflichtabschnitten, Touch-Langdruck zeigt Hilfe ohne Auslösen, Hilfe bleibt auf schmalem Bildschirm im Bild |

## Zugangsdaten zentral
Alle Benutzer/Rollen/Passwörter stehen **nur** in `config/credentials.json`.
Ohne Dateiänderung überschreiben: `E2E_CREDENTIALS_FILE=/pfad/eigene.json`, `E2E_USER_<KEY>`, `E2E_PASS_<KEY>`, `E2E_MASTER_KEY` (KEY = ADMIN, MS, LTSTB, LTSTBSTV, S1…S6, VIEWER).

## Ausführen
```bash
cd e2e && npm install        # einmalig
npx playwright test          # alles (startet isolierten Testserver, eigener Datenordner, Port 4141)
npx playwright test --grep @prio1
```
- Der Testserver nutzt **nie** `server/data` (temporäres Server-Root, `support/start-server.mjs`); `server/dist` bleibt unangetastet (Client-Build nach `e2e/.build/dist`, neu bauen mit `E2E_REBUILD=1`).
- Browser: systemweiter Chrome (`channel: chrome`), alternativ `E2E_CHROME_PATH=/usr/bin/chromium`.
- Gegen laufende Instanz: `E2E_NO_SERVER=1 E2E_BASE_URL=http://host:4000` (Achtung: legt Testdaten/-benutzer an).
- Performance-Budgets skalieren: `E2E_PERF_FACTOR=2`, Bestandsgröße `E2E_PERF_N=600`, Clients `E2E_PERF_CLIENTS=20`.

## Windows (PowerShell)
- Der Ordner `e2e/` muss **direkt im EINFO-Repo-Root** liegen (neben `client/` und `server/`), im Repo-Root einmal `npm install`, dann `cd e2e; npm install`.
- Umgebungsvariablen setzen: `$env:E2E_PASS_S3="geheim"; npx playwright test` (Linux: `E2E_PASS_S3=geheim npx playwright test`).
- Der Testserver braucht keine Administratorrechte (Dateien werden kopiert, nur `node_modules`/`dist` per Junction verlinkt).
- Erster Lauf baut den Client nach `e2e/.build/dist` (dauert etwas); neu bauen mit `$env:E2E_REBUILD="1"`.

## Remote-Testclient (Windows) gegen eine laufende Instanz
Der Testclient braucht **nur den Ordner `e2e/`**, Node.js 20+ und Google Chrome (kein Repo-Root, kein Server-Build).

1. `cd e2e; npm install`
2. Ziel-URL steht in `config/credentials.json` (`remoteBaseUrl`, aktuell `http://einsatz.bfkdo-fe.at:4000/`) oder per `$env:E2E_BASE_URL="http://host:4000"`.
3. Schreibschutz bewusst aufheben (die Tests legen Protokolle, Karten und Aufgaben an!): `$env:E2E_ALLOW_REMOTE_WRITE="1"`
4. Zugangsdaten der Test-Benutzer anpassen, falls sie im Zielsystem anders heißen: `$env:E2E_USER_S1="..."; $env:E2E_PASS_S1="..."` oder eigene Datei `$env:E2E_CREDENTIALS_FILE="C:\\pfad\\creds.json"`.
5. Starten: `npm run test:remote` (Prio 1 + Übersichten + Simulation, **ohne** Performance). Performance auf dem Ubuntu-Zielhost ausführen (siehe unten).
6. Bericht: `npx playwright show-report playwright-report-remote`.

Verhalten gegen Fremdsysteme:
- Standard `E2E_PROVISION=0`: es wird **nichts** am System verändert, vorab nur geprüft, ob sich alle Test-Benutzer anmelden können (sonst Fehlerliste).
- `E2E_PROVISION=1`: fehlende Rollen/Benutzer werden angelegt (Master-Key `E2E_MASTER_KEY` + Admin nötig); bestehende Rollen werden **nicht** überschrieben.
- Ohne `E2E_ALLOW_REMOTE_WRITE=1` bricht der Lauf gegen nicht-lokale Hosts sofort ab.
- Selbstsigniertes HTTPS-Zertifikat: `$env:E2E_IGNORE_HTTPS="1"`.
- Nur auf Test-/Übungssystemen laufen lassen: Die Testdaten (Protokolle mit E2E-Kennung, Karten, Aufgaben) bleiben im System, bis sie dort bereinigt werden.

## Übungslauf ESAS v1.4 nachspielen (verkürzt, ein Worker je Person)
`npm run test:testlauf` (lokaler Testserver) bzw. `npm run test:testlauf:remote` (Windows-Testclient gegen die Ziel-URL, mit `E2E_ALLOW_REMOTE_WRITE=1`).
- **Datenbasis:** `fixtures/testlauf-v14.json` = echte Meldungen (124, Doppelerfassungen zusammengefasst), Aufgaben und Zeitverlauf des Übungslaufs 17.–20.11.2026. Texte auf 220 Zeichen gekürzt, Telefonnummern maskiert. Neu erzeugen: `node tools/build-testlauf-fixture.mjs <Ordner mit protocol.json + Aufg_*>`.
- **Stellen:** nur die, die im Übungslauf aktiv gearbeitet haben: MS, Leiter Stab, S1–S5 (kein Admin, kein S6/LtStb-Stv). Jede PERSON ist ein eigener Playwright-Worker mit eigener Sitzung (Meldestelle: 3 Personen = 3 Worker, ihre Meldungen werden reihum verteilt; insgesamt 9 Worker); sie spielen nur ihre eigenen Handlungen und stimmen sich nicht ab (Antworten warten, bis die Ursprungsmeldung auf dem Server steht).
- **Ablauf:** Zeitverlauf des Originals gestaucht auf `E2E_SIM_DAUER_S` (Standard: berechnet, siehe Laufzeit). **Alle Eingaben (Meldungen, Bestätigung, Aufgaben, Statuswechsel) erfolgen über die Oberfläche** – die API wird nur zum Lesen/Prüfen benutzt. Rollen ohne Protokoll-Schreibrecht legen Meldungen über „Meldung aus Aufgabe erstellen" im Aufgabenboard an. Jede Person arbeitet in einem Browser-Tab (`E2E_SIM_MS_FENSTER` = Tabs je Person der Meldestelle, Standard 1). Die Meldestelle ist mit 3 Personen (3 Worker) besetzt, alle anderen Stellen mit 1. Wichtig: 9 Browser gleichzeitig brauchen einen kräftigen Rechner (auf 2 CPU-Kernen dauert der Lauf deutlich länger und läuft in Timeouts); Test-Timeout wird berechnet (siehe Laufzeit).
- **Laufzeit (`support/laufzeit.mjs`, einzige Quelle für Spielzeit, Test-Timeout und Wartezeiten):** `E2E_SIM_DAUER_S` = Spielzeit (Standard: berechnet = schnellste Spielzeit, die die Besetzung (MS 3, andere 1 Person) bei `E2E_SIM_EINGABE_S` Sekunden je Meldung (Standard 20), `E2E_SIM_AUFGABE_S` je Aufgabe (Standard 8) und `E2E_SIM_BESTAETIGUNG_S` je LtStb-Bestätigung (Standard 5), `E2E_SIM_ERLEDIGT_S` je „Erledigt"-Abschluss der Meldestelle (Standard 4; die Meldestelle schließt jede Meldung wie im echten Lauf mit „Erledigt" ab) noch schafft – alle Handlungen einer Person laufen nacheinander über ihren Tab, ca. 21 min; Zahl = feste Sekunden, z. B. `45` für den schnellen Funktionstest; `max` = Höchstgeschwindigkeit ohne Warten). Das Test-Timeout je Stelle wird daraus berechnet (Spielzeit + Anlauf + Warten auf alle Meldungen + Aufgaben-Nachlauf + Endansicht; Standard ≈ 34 min), die Wartezeiten wachsen mit der Spielzeit mit. `E2E_SIM_TIMEOUT_FAKTOR=2` verdoppelt das Test-Timeout und die Wartezeiten dieses Moduls (langsamer Remote-Client); die Playwright-Limits je Aktion/Navigation (`actionTimeout`, `navigationTimeout`) bleiben unverändert (in `playwright.remote.config.mjs`).
- **Bericht:** Nach jedem Lauf – auch bei Fehlern/Timeouts – entsteht `ergebnis/letzter-lauf.html` und `.md` (remote: `ergebnis-remote/`) mit Status, Fehlertext, Zeiten je Stelle und Anhängen.
- **Auswertung (`03c`):** jede Meldung genau einmal, alle Felder/Bezüge/Bestätigungen wie im Original, Aufgaben-Endstatus, Übersichten vollständig.
- **Rollen im Zielsystem:** Hat eine Stelle dort kein Protokoll-Schreibrecht (Formular gesperrt), legt sie ihre Meldungen wie im Übungslauf (S2/S4/S5) über das Aufgabenboard an (`x-protocol-task-override`). Fehlt auch dieses Recht, bricht der Test mit klarer Meldung ab. Fehlende Rollen S1–S6 ergänzt `E2E_PROVISION=1` (ohne bestehende zu ändern).

## Eigenständige funktionale CI-Tests

`npm run test:functional --prefix e2e` führt die reguläre lokale funktionale Suite ohne @perf und @realistic aus. Der separate Übungs-Replay (03b/03c) behält seine eigene Konfiguration und ist nicht Bestandteil dieses Jobs. Der Workflow `einfo-playwright.yml` läuft bei PRs, manuell und täglich um 01:00 UTC (02:00 MEZ / 03:00 MESZ), mit frischem Testserver und eigener PostGIS-Service-Datenbank. HTML-, JSON- und Fehlerberichte, Screenshots und Traces werden auch bei Testfehlern als Artefakte bereitgestellt. Zielsystem-Lasttests werden manuell gestartet.

**Auslösebedingungen:** Bei PRs ermittelt der Job `changes` aus den geänderten Dateien, welche der sechs Suiten nötig sind (Regeln in `support/playwright-relevance.mjs`):

| Geändert | Suiten |
|---|---|
| nur Chatbot, Wissensbasis, Dokumentation, Unit-Tests | keine |
| Adminpanel, `modules/`, Datenbankmigrationen, KI-Vorlagen, dieser Workflow | `functional` |
| Arbeitsplatz-Konfiguration | `functional`, S1, S3, S6 |
| Checklisten | `functional`, `functional-checklists` |
| einzelne Testdatei einer Suite | diese Suite |
| gemeinsamer Server-/Client-Code, Pakete, alles Übrige | alle |

Nicht nötige Jobs überspringen alle Schritte und melden sich unter unverändertem Namen erfolgreich. Ist die Dateiliste nicht lesbar, laufen alle Suiten. Ein neuer Push bricht ältere Läufe desselben PR ab. Nächtlicher Lauf und manueller Start führen immer alle Suiten aus.


### Journal-Verträge – verpflichtend bei neuen Journalen

Die SQL-Journaltests laufen im regulären PR-Funktionsjob ohne Lastprofil.
`npm run test:journals --prefix e2e` wählt die SQL-Download-, Journal- und
ETB-Tests (`E2E_CORE_SQL=1`, isolierte CI-PostGIS-Instanz).
Sie vergleichen tatsächliche API-Aktionen, dauerhaft gespeicherte SQL-Zeilen,
CSV-Downloads und unabhängige Sollwerte. Der realistische Lasttest verwendet
dieselbe SQL-Autorität; sein Startbestand wird über die reguläre API angelegt.
Ein Altdatei-Manifest ist für die SQL-Lastprofile nicht erforderlich.
Die historische Testspezifikation 10 bleibt bis zum vollständigen
fachlichen Abgleich als Referenz erhalten, nicht als SQL-Abnahme.

**Neue Journale dürfen nicht ohne Test eingeführt werden:** Prüfvertrag in
`support/journal-integrity.mjs`, tatsächliches Aktion-/Inhaltsszenario in
`tests/10b-sql-journal-integrity.spec.mjs` bzw. `tests/12-core-cutover.spec.mjs`, Zuordnung der neuen Schreiber in
`server/test/journalCoverage.test.mjs`. Unbekannte Download-Journale, neue
CSV-Journaldateien im isolierten Testdatenordner und neue Aufrufer bekannter
Schreibprimitive ohne Zuordnung lassen die CI fehlschlagen. Für neue Speicherformate
(z. B. PostgreSQL ETB/Audit) ist ein entsprechender unabhängiger Test des persistierten
Bestands samt Fehler-/Wiederanlauf- und Parallelitätsszenario hinzuzufügen.


### SQL-Core-Browserprüfung (AP4)

Der CI-Funktionstest startet eine
eigene, frisch provisionierte PostgreSQL-/PostGIS-Instanz mit
`E2E_CORE_SQL=1` und `E2E_CI_CONTACTS_DB=1`. Der reguläre SQL-Server
wird ohne operative JSON-Seeds gestartet; vier Altdateien enthalten
absichtlich ungültige Daten. Die Browserprüfung erfasst den Rauchtest,
Meldungsanlage mit *Speichern/Neu*, Folgeaufgaben, Rollen-Aufgabenboard,
sitzungsübergreifende Board-Aktualisierung, Ressourcen und Revisionen sowie
den Stabsstart/-abschluss und den Schutz vor alten Schreibaufträgen.
Die Altdateien müssen beim Herunterfahren unverändert vorliegen.
Es gibt keinen historischen Runtime-Start mehr. Lasttests sind nicht Teil dieses CI-Jobs.

## Manuelle Lasttests auf dem Ubuntu-Zielhost

Im Checkout mit den Lasttestwerkzeugen ausführen. EINFO muss bereits mit
lokalem PostgreSQL/PostGIS, nginx, gültigem HTTPS-Zertifikat und systemd
installiert sein. Der Servername muss auf eine lokale nginx-Adresse auflösen
(zum Beispiel über die lokale Namensauflösung des Zielhosts). Der Runner
überprüft den vorhandenen Dienst und dessen nginx-Upstream. Installiert werden
bei Bedarf nur Testwerkzeuge, insbesondere Node.js, Python 3, PostgreSQL-Client,
Google Chrome und die im E2E-Lockfile festgelegten Abhängigkeiten.

```bash
npm ci --prefix e2e
sudo bash script/loadtest.sh --check
sudo bash script/loadtest.sh
```

1. Außerhalb des realen Einsatzbetriebs exklusiven Zugriff auf den ausgewählten
   Arbeitsbereich sicherstellen. Einen dedizierten Bereich mit Titelpräfix
   `EINFO-Lasttest:` und leerem Einsatzboard über die Anwendung vorbereiten.
   Für `active` ist ein laufender Übungsstab erforderlich. Für `idle` ist ein
   entsprechend benannter Arbeitsbereich im Normalbetrieb erforderlich. Ein
   beendeter Stab kann keine Meldungen und Aufgaben mehr annehmen.
   Der vorhandene Stabsstart-Endpunkt `POST /api/protocol/stab/hochfahren`
   akzeptiert `exercise: true` im JSON-Auftrag. Er verlangt eine autorisierte
   Stabsleitung, `X-EINFO-Operational-Scope` aus `GET /api/operational/status`
   und eine neue UUID als `X-EINFO-Lifecycle-Request`. Da der reguläre
   Stabsstart den bisherigen Arbeitsbereich archiviert, diesen Schritt nur
   kontrolliert in der vom Betreiber vorgesehenen Vorbereitung ausführen.
   Den Titel eines vorbereiteten Normalbetriebs setzt die Stabsleitung über
   `PUT /api/admin/filtering-rules/scenario` mit Scope und `einsatztitel`.
   Der Runner selbst startet oder beendet keinen Stab.
2. Dedizierte vorhandene Testkonten für ADMIN, MS, LTSTB und S1 bis S6
   verwenden. Benutzernamen beginnen mit `lasttest-`, Anzeigenamen mit
   `Lasttest `. In der Datei `/etc/einfo/loadtest-credentials.json` stehen sie
   unter `users`, pro Rollenschlüssel mit `username`, `password` und
   `displayName`. Die Datei gehört root und hat Modus 0600. Einen anderen
   geschützten Pfad mit `--credentials DATEI` wählen. Konten und Berechtigungen
   werden geprüft, während der Runner keine Konten provisioniert.
3. Automatischen Papierdruck und Zeilendruck für den Testzeitraum in der
   Anwendung deaktivieren. Bei externer Sicherung die reguläre
   Backup-Konfiguration prüfen. `--check --backup external` prüft die
   konfigurierte externe Sicherung ohne Transfer. Die Vorprüfung meldet sich
   mit den Testkonten an und prüft Datenbank-Identitäten, Schemaversionen und
   Browserstart.
4. Schreibzugriff bei der Menüabfrage mit `LASTTEST` freigeben. Für
   nichtinteraktive Aufrufe die Freigabe mit `--confirm-write` bestätigen.
   Nach Abbruch können gekennzeichnete Datensätze, PDF-Dateien und gestartete
   Sicherungen bestehen bleiben. Der Runner beendet seine Kindprozesse und
   erzeugt ein ZIP. Die Verwaltung des Testarbeitsbereichs erfolgt anschließend
   über die regulären Anwendungsfunktionen.

| Profil | Dauer | Arbeitsplätze | Browser | API zusätzlich | Ausgangsmeldungen und -einsätze je | Aktionen/min |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `--normal` | 5 min | 10 | 4 | 6 | 150 | 23 |
| `--large` | 10 min | 20 | 8 | 12 | 500 | 45 |
| `--endurance` | 5 h | 10 | 4 | 6 | 250 | 23 |
| `--peak` | 15 min | 30 | 8 | 22 | 500 | 68 |

Die Meldestelle übernimmt überwiegend Meldungsanlage, Bearbeitung, Abschluss
und PDF-Erzeugung. S2 bearbeitet Einsatzstatus. Andere Arbeitsplätze lesen
Protokolle, Aufgaben und Kontakte und arbeiten auf ihren Aufgabenboards.
Browser bleiben geöffnet. Ihre API-Aufrufe teilen die Browsersitzung.
Die dokumentierten November-2026-Zahlen (475 Protokollaktionen, 155
Aufgabenaktionen, 137 Kontaktaktionen, Spitze 14 protokollierte Aktionen pro
Minute) sind die Grundlage der bisherigen Lastverteilung. Polling und
Browser-Zugriffe werden zusätzlich erfasst.

`--backup-normal` und `--backup-large` prüfen standardmäßig beide Sicherungen.
`--backup internal|external|both|baseline` wählt den Fall, `--context active|idle`
den vorbereiteten Stabszustand. Die bisherigen Optionen `--backup-internal`,
`--backup-external` und `--backup-both` wählen das Großeinsatzprofil.
Ein externer Einzelfall überträgt eine bestehende erfolgreiche Core-Sicherung
mit Journalbeilagen, für die keine abgeschlossene manuelle Übertragung vorliegt. Der kombinierte Fall erzeugt zuerst einen neuen Core-Dump
und überträgt diesen. Bestehende automatische Aufträge können zeitgleich
laufen. Die Matrix `--backup-matrix` bietet alle 16 Kombinationen und fragt
vor jedem Lauf den dafür vorbereiteten Arbeitsbereich ab. Siehe die jeweils
gemeldete Kombination und den Stabszustand.

Das ZIP unter `/var/lib/einfo-loadtest/results` enthält Soll/Ist, HTTP-Latenzen,
SQL- und Hostmessungen, WebSocket-, Backup- und Journalergebnisse. Ein
alternatives Verzeichnis lässt sich mit `--output` auswählen. Die SQL-Abfragen
laufen lesend über die lokale PostgreSQL-Peer-Authentifizierung.
`pg_stat_statements` wird ohne Statistik-Reset verwendet, wenn die Erweiterung
in Core verfügbar ist. Die Berichte enthalten Zähler und Query-IDs sowie
Fehlerkategorien. Zugangsdaten, HTTP-Payloads, Browser-Traces und Journalinhalte
werden nicht archiviert.

### Einordnung bekannter Fehlerbilder

- **PostgreSQL 40001.** Der Core-Lesepfad in
  `server/services/operationalDomain.mjs` behandelt bereits einen Konflikt vor
  Aufruf des Lesecallbacks durch eine neue Transaktion. Nach Beginn des
  Callbacks und bei Schreiboperationen wird kein pauschaler Retry erzwungen.
  Der Bericht erfasst Treffer im EINFO-Dienstjournal für das Messfenster.
  Ein Logtreffer ist ein Diagnosehinweis und kein vollständiger SQLSTATE-Zähler.
- **Ausgangsdump und Sicherungen.** Der Test setzt keinen vorab erzeugten Dump
  voraus, außer im externen Einzelfall. Der interne Fall prüft den gezielt
  gestarteten Auftrag. Core- und Dateisicherungen gelten im Dienst als
  operativ. Die Backup-Matrix setzt keinen Zeitplan und erwartet keine
  künstliche Verschiebung.
- **HTTP 401.** Reguläre authentifizierte Requests verlängern die
  serverseitige Leerlauffrist. Polling hält die API-Sitzungen in Benutzung.
  Browser bleiben geöffnet und erhalten Zeigerbewegungen gegen clientseitigen
  Leerlauf. 401 wird separat ausgewiesen. Ein fehlgeschlagener Schreibrequest
  wird nicht mit einer neuen Sitzung wiederholt.
- **POST-P95 und wiederholte SQL-Abfragen.** HTTP wird nach Endpunkt und
  Status getrennt erfasst. Query-IDs mit vielen Aufrufen relativ zur Zahl
  erfolgreich ausgeführter Aktionen sind Kandidaten für die Untersuchung auf
  N+1-Abfragen. Die PostgreSQL-Aggregate ordnen einen Aufruf keinem einzelnen
  HTTP-Request zu. Bestehende Latenzgrenzen gelten weiter.
