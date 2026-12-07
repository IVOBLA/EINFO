# ESAS/EINFO – Playwright-Tests (verkürzter Testlauf)

Basis: Fehlerbilder und Anforderungen aus dem ersten Testlauf mit ESAS v1.4.

| Datei | Prio | Inhalt |
|---|---|---|
| `tests/01-protokolle-alle-stellen` | 1 | Jede Stelle (LtStb, LtStbStv, S1–S6, MS) legt Eingang + Ausgang über die Oberfläche an; Pflichtfelder, Doppelklick, Nur-Lesen, Bestätigung, Auto-Aufgaben |
| `tests/02-parallel-asynchron` | 1 | **Alle Stellen gleichzeitig, aber nicht synchron** (eigener Browser-Kontext, eigenes Tempo); nichts geht verloren, Nummern eindeutig/lückenlos, Übersicht nie leer (Regression „0 Protokolle") |
| `tests/03-simulation-verkuerzt` | 1 | Hochwasser-Verlauf verkürzt: MS → LtStb (bestätigt, Aufträge) → S2 (Einsatzstellen) → S1/S3–S6 (Aufgaben Neu → In Bearbeitung → Erledigt) |
| `tests/04-uebersichten` | 1 | Meldungsübersicht (Anzahl/Spalten/Sortierung/Suche/Offen-Alle/Priorität/Live-Update/Fehlertoleranz), Einsatzboard, Aufgaben-Board jeder Stelle |
| `tests/13-fachliche-abnahme` | 1 | Bearbeitungssperre zwischen Stellen (423 mit Namen, Freigabe bei Abmeldung), Bestätigung nur durch LtStb (Identität aus Sitzung, kein Zurücknehmen durch andere Rollen), Rechteentzug/Löschen durch Admin beendet Sitzung und Sperren, Mail-Relay nur Admin, keine vom Client behauptete Rolle, keine internen Fehlerdetails; operative Sicherung im Stabsbetrieb mit ETB/Geschäftsbuch (CSV/Excel); Anzeige-Bildschirm-Rolle bleibt ohne Eingabe angemeldet, Stabsplatz wird nach Inaktivität abgemeldet (Browser-Uhr) |
| `tests/05-performance` | 2 | API-Latenz, Nutzlast, Schreiblast, UI-Hänger, 10 Clients parallel, langsames Netz; Messwerte in `perf-report.json` |

## Zugangsdaten zentral
Alle Benutzer/Rollen/Passwörter stehen **nur** in `config/credentials.json`.
Ohne Dateiänderung überschreiben: `E2E_CREDENTIALS_FILE=/pfad/eigene.json`, `E2E_USER_<KEY>`, `E2E_PASS_<KEY>`, `E2E_MASTER_KEY` (KEY = ADMIN, MS, LTSTB, LTSTBSTV, S1…S6, VIEWER).

## Ausführen
```bash
cd e2e && npm install        # einmalig
npx playwright test          # alles (startet isolierten Testserver, eigener Datenordner, Port 4141)
npx playwright test --grep @prio1
npx playwright test --grep @perf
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
5. Starten: `npm run test:remote` (Prio 1 + Übersichten + Simulation, **ohne** Performance). Performance separat: `npm run test:remote:perf`.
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

## CI-Lastprofile und E-Mail-Berichte (Dezember 2026)

Operative Core-Sicherungen dürfen auch unter Last nicht verschoben werden.
Der Referenzdump, manuelle Core-Aufträge im Normalbetrieb und die automatischen
Zeitpläne im aktiven Stabsbetrieb müssen tatsächlich erfolgreich abschließen.
Im aktiven Profil werden keine konkurrierenden manuellen Dump-Aufträge eingestreut;
jeder aktivierte Zielzeitplan muss innerhalb der Messdauer eine aktuelle Sicherung
liefern. Nur Config-Sicherungen werden bei aktivem Stab zurückgestellt. Bei externen
Core-Sicherungen werden sowohl der verschlüsselte Dump als auch die vier
Journal-Beilagen anhand der Manifest-Prüfsummen kontrolliert.

Die bisherigen künstlichen 45 fast gleichzeitigen Protokollanlagen aller Stabsstellen
sind **kein** realistisches Arbeitsprofil. Als Grundlage dienen die Aktionen des
manuellen Übungslaufs vom November 2026: 475 Protokollaktionen, 155
Aufgabenaktionen und 137 Kontaktaktionen, Spitze 14 protokollierte Aktionen/Minute.
Die 23 bzw. 45 Gesamtaktionen/Minute orientieren sich am Protokollanteil von 62 % und den Zielwerten 14 bzw. 28 Protokollaktionen/min
und keine direkt gemessene reale Dauerlast. Leserate und HTTP-Polling sind
im ursprünglichen Aktionslog nicht enthalten, daher gesondert synthetisch modelliert.

| Profil | Trigger | Bestand | Simulierte Sitzungen | Browser | Intensität | Dauer |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Normal | Pull Request | 150 | 10 | 4 | 23 Aktionen/min | 5 Minuten |
| Großeinsatz | täglich 00:00 Europe/Vienna auf main | 500 | 20 | 8 | 45 Aktionen/min | 10 Minuten |
| Langzeit | täglich 00:00 Europe/Vienna auf main | 250 | 10 | 4 | 23 Aktionen/min | 5 Stunden |

* Zwei Nachtjobs laufen unabhängig und parallel auf eigenen GitHub-Runnern.
* Schreibaktionen am Protokoll erfolgen über die **Meldestelle**.
  Andere Rollen lesen überwiegend Protokolle oder Kontakte; sie bearbeiten
  Aufgaben in ihren eigenen Rollen. Der Test erfasst auch MS-Abschluss,
  serverseitigen PDF-Druck und Aufgaben-Statusänderungen.
* Der Test prüft fehlgeschlagene Requests, verlorene Datensätze, doppelte
  IDs/Protokollnummern, fehlende Abschlüsse, GET-P95 400 ms,
  POST-Anlage-P95 500 ms und Polling-P95 800 ms.
  Die älteren UI- und Parallelitätsbudgets bleiben in `05-performance.spec.mjs`
  unverändert: 600 ms Sortieren, 700 ms Suchen, 1.500 ms für moderierte
  parallele Anlage, 500 ms Long Task, 3.500 ms Übersichts-Laden.
* **Journale als harte Abnahmekriterien:** Nach Ende von Normal-, Groß- und Langzeitlast
  werden die dauerhaft gespeicherten SQL-Zeilen und der CSV-Download verglichen.
  `protocol.csv` muss vollständig mit jeder SQL-Historienaktion und deren Feldern
  übereinstimmen (einschließlich Anlage, Abschluss, Bestätigung und Druck);
  zusätzlich werden die erfolgreich ausgeführten Aktionen unabhängig erfasst.
  `Aufg_log_<ROLLE>.csv` und `contacts_audit.csv` werden mit den erwarteten
  Anlagen, Statuswechseln und Lesezugriffen abgeglichen. Bereits vorhandene
  Zeilen müssen unverändert bleiben. Falsche Inhalte, fehlende/doppelte
  Zeilen oder fehlerhafte CSV-Struktur lassen den Test fehlschlagen.
  Soll-/Ist-Zahlen und Integritätsfehler stehen in `realistic-report.json`.
  Die Prüfungen erfolgen nach der Messdauer; Rollenverteilung und Latenzbudgets bleiben unverändert.
* **Kein Produktivzugriff:** `E2E_PERF_FIXTURE=1` erzwingt einen frischen,
  ausschließlich lokalen temporären Server mit synthetischen Testdaten.
  Die Tests verweigern externe Basis-URLs und fremde Datenordner.
* Der 5-Stunden-Test ist nur auf einem geeigneten GitHub-gehosteten Runner
  mit einer Job-Grenze von sechs Stunden möglich; Vor-/Nachbereitung bleibt
  innerhalb von 345 Minuten Job-Zeitbudget. Bei Ressourcenproblemen
  sind Runs als fehlgeschlagen auszuweisen, nicht Messgrenzen lockern.
* Ergebnisdateien: `e2e/realistic-report.json`, Browser-Report und Artifacts.
  Host-Free-RAM/Loadaverage sind **keine isolierten Server-Prozessmetriken**.
* SMTP-Versand: `.github/workflows/einfo-nightload.yml` sendet nach
  beiden Jobs einen gemeinsamen Statusbericht, auch bei Testfehlern.
  `.github/workflows/einfo-smtp-test.yml` testet den Versand gesondert.
  Die Secrets `SMTP_HOST`, `SMTP_PORT`, `SMTP_USERNAME`,
  `SMTP_PASSWORD`, `MAIL_FROM`, `MAIL_TO` bleiben ausschließlich
  in GitHub Actions. SMTP-Akzeptanz beweist noch keine Zustellung.

Manuelle Zielhost-Tests: siehe Abschnitt „Manuelle Lasttests auf dem Ubuntu-Zielhost“.

## Eigenständige funktionale CI-Tests

`npm run test:functional --prefix e2e` führt die reguläre lokale funktionale Suite ohne @perf und @realistic aus. Der separate Übungs-Replay (03b/03c) behält seine eigene Konfiguration und ist nicht Bestandteil dieses Jobs. Der Workflow `einfo-playwright.yml` läuft bei PRs, manuell und täglich um 01:00 UTC (02:00 MEZ / 03:00 MESZ), mit frischem Testserver und eigener PostGIS-Service-Datenbank. HTML-, JSON- und Fehlerberichte, Screenshots und Traces werden auch bei Testfehlern als Artefakte bereitgestellt. Nachtlasttests und SMTP bleiben unverändert.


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

Aus dem Git-Checkout des **installierten Versionsstands** (Git-Commit oder Tag):
```bash
bash script/loadtest.sh --normal
bash script/loadtest.sh --large
bash script/loadtest.sh --peak
bash script/loadtest.sh --endurance
bash script/loadtest.sh --backup-internal
bash script/loadtest.sh --backup-external
bash script/loadtest.sh --backup-both
```

Voraussetzungen: lokales Docker (Zugriff auf `/var/run/docker.sock`), Git und Python 3.
Der erste Image-Build benötigt Internet für Basisimages und Abhängigkeiten.
Das Script verwendet ausschließlich die eingecheckten Dateien von HEAD
(`git archive`). Kein produktiver Datenordner, kein Host-Netz, kein Port-Mapping,
keine produktiven Datenbankverbindungen, keine produktiven Schlüssel oder
Backup-Ziele werden in den Container übernommen. Die Testdaten sind synthetisch,
PostgreSQL/PostGIS und EINFO werden frisch im isolierten Container gestartet.
Alle Testdaten verschwinden mit dem Container. Das Build-Image bleibt als Cache.

| Modus | Bestand (Meldungen/Einsätze je) | Sitzungen | Aktionen/min | Messdauer |
| --- | ---: | ---: | ---: | ---: |
| normal | 150 | 10 | 23 | 10 min |
| large | 500 | 20 | 45 | 10 min |
| peak | 500 | 30 | 68 | 15 min |
| endurance | 250 | 10 | 23 | 5 h |
| backup-internal/external/both | 500 | 20 | 45 | 30 min |

Die Backup-Profile fahren den synthetischen Stab hoch und prüfen die regulären
automatischen Core-Sicherungen in der Messdauer. Die internen Dumps und die
externen verschlüsselten SSH-Übertragungen samt Journalen sind echt; das externe
Ziel ist ein lokaler, abgeschotteter SSH-Testempfänger im Container, nicht der
produktive Backup-Server. Die bestehende Prüfung auf verschobene/fehlende
operative Sicherungen sowie die bestehenden Latenz- und Journalbudgets bleiben
unverändert. Nur die Testinstanz erhält Testzeitpläne. Die produktive Sicherung
läuft unverändert weiter.

Das ZIP unter `~/einfo-loadtest-results/` enthält den Teststatus, Git-Commit,
Ausführungsparameter, Build-/Test-Logs, SQL-/Latenz- und Integritätsberichte
(wenn vorhanden), Playwright-Reports sowie aggregierte Host-/Container-
Ressourcenmessungen. Ein abweichendes Zielverzeichnis ist über
`--output /pfad` wählbar. Fehlschläge ergeben einen Nicht-Null-Exitcode und
ein ZIP mit den bis dahin verfügbaren Ergebnissen.

**Messgrenze:** Die Last läuft auf der Zielhardware, aber nicht gegen die
installierte Live-Instanz, deren Nginx/TLS, reale Befüllung, Geodaten oder
reale externe Netzwerkstrecke. Sie misst auch ihre eigenen Browserprozesse
auf dem Host. Der Lasttest verändert keine Daten des Einsatzsystems, kann
jedoch CPU, RAM und I/O des Hosts beanspruchen. Deshalb nur in einem freigegebenen
Wartungsfenster bzw. auf dem Testserver, nicht während eines echten Einsatzes,
ausführen. Kein automatischer Start durch Installer, Deployment oder Timer.
