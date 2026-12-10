# EINFO3 – Drei-Datenbank-Architektur (PR A / AP 1–3)

**Historischer Entwicklungsstand AP1–3, nicht die aktuelle Betriebsanleitung.** Die produktive SQL-Architektur und die aktuellen Installations-/Restore-Abläufe sind in [AP4 Core](ap4-operational-core.md), [Installation/Betrieb](INSTALLATION.md) und [Rücksicherung](postgresql-full-restore.md) beschrieben.

Basis: main `0c62ded4cad04f9316200cc9f8164a057377167d` (PR #939).
Dieses Dokument beschreibt den Entwicklungsbranch. **Keine Installation auf
einem bestehenden Stabsserver, keine Übernahme alter Daten, keine Freigabe
vor erfolgreicher Abnahme und Review des tatsächlich aktuellen Commits.**

## 1. Ziele, Datenhoheit und Grenzen

| PostgreSQL-Datenbank | Heute angebundene Fachmodule | Künftige AP4/5-Persistenz |
|---|---|---|
| `einfo_core` | ETB, Kandidaten, Lifecycle | Szenario, GZ, Meldungen, Geschäftsbuch, Aufgaben, Einsatzboard, Status/Zuordnungen, fachliche Journale und Dateireferenzen |
| `einfo_config` | Kontakte und Kanaloptionen, ETB-Regeln, Chatbot-Konfiguration/Keywords, Systemaudit, explizite Stammdaten-Seeds | dauerhafte restliche Modulkonfiguration, allgemeine Dateimetadaten, Postfächer |
| `einfo_geo` | PostGIS, OSM-/Hydro-Referenzen, bestätigte Web-Orte, Geo-/Wetter-/Pegel-Leser | Nur geografische Referenzdaten und bestätigte Orte |

FKs, Constraints, Indizes und neutrale Startzustände werden durch
versionierte SQL-Migrationen erstellt. Die strukturell vorbereiteten AP4/5
Tabellen werden bis zum jeweiligen vollständigen Fachmodul-Cutover nicht
von Runtime-Konten beschrieben. JSON/CSV der Übergangsmodule bleiben
autoritativ; keine Dual-Writes, kein SQL-Fehler-Fallback. Historische und
aktuelle Betriebsdaten werden nicht aus alten Dateien importiert.
Einsatzarchivierung, vollständiger Initialsetup-SQL-Reset und operative
Dateiversionierung folgen in AP4–6.

### DDL, Rollen und Bootstrap

- `server/db/registry.mjs`: Rollen-Allowlist, fest vorgegebene DB-Namen,
  drei begrenzte Pools, geprüfter Marker (`einfo_meta.database_identity`:
  logische Rolle, Installations-UUID, Architektur- und Schema-Version).
  Keine frei übergebbaren DSNs, `PGDATABASE`- oder `postgis.json`-Fallbacks.
- `server/db/schema.mjs`: transaktionale Migrationen, Sperre,
  Prüfsummen und strikte Versions-/Identitätsprüfung. Kein implizites
  Zurücksetzen fremder oder unmarkierter nichtleerer Datenbanken.
- `server/db/provision.mjs`: Installer/Schema-Owner, getrennte Runtime-
  und Backup-Konten pro Rolle, separate Chatbot-Konten für Geo und Config
  sowie Geo-Importer. Keine Core-Credentials für Chatbot, keine DDL im
  fachlichen Request. Backup-Konten lesen ausschließlich ihr Ziel.
- `server/db/seedData.mjs`: deterministische Ableitung aus den
  mitgelieferten Standarddaten, Seed-Version, Manifest und Prüfsummen.
  Initiale Fahrzeuge/Einheiten, Einsatztypen, Rollen, Gruppenstandorte,
  Kontaktfelder, ETB-Regeln, Keywords/Chatbot-Defaults. Keine Benutzer,
  Passwörter, Einsatzmeldungen, operativen Karten oder bestätigten Web-Orte.
  Upgrade bewahrt geänderte Stammdaten, statt Defaults erneut einzuspielen.

### ETB-Regel

Eine vorhandene Szenario-Datei genügt nicht. Ein bestätigter Stabsstatus,
eine aktive Szenario-ID, persistierter Startzeitpunkt und zugehörige SQL-
Startgeneration sind erforderlich. Ein Ende-Eintrag sperrt auch bei
fehlgeschlagener Statusdatei-Aktualisierung. Schreibende Pfade (manuelle
Einträge, Bearbeiten, Anhang, Vorschlagsentscheidung, Automatik) prüfen
unter der gemeinsamen Lifecycle-Koordination; alte/inaktive Quellereignisse
werden nicht nachgetragen. Lesen, Export und vorhandene Historien bleiben
berechtigt verfügbar. Die Regeldaten in Config sind unabhängig editierbar.

## 2. Neuinstallation und Betrieb

Nur auf einem leeren, isolierten Ubuntu-Testsystem: vorhandene
`script/fullinstall.sh` Optionen verwenden. Der Installer ruft
`script/databaseSetup.sh install` vor den Dienststarts auf; Geo-Schema
und PostGIS existieren auch ohne optionale OSM-/Hydro-Daten.
Der eigene Erstadministrator/Master-Key wird individuell erzeugt; es wird
kein festes Anmeldepasswort verteilt.

Root-protegierter Bootstrap:
- `/etc/einfo/database/bootstrap.json` (kanonischer Installationsdatensatz)
- `/etc/einfo/database/runtime.env` (Anwendung, separate Rollen)
- `/etc/einfo/database/import.env` (ausschließlich Geo-Importer)
- `/etc/einfo/database/wms.env` (nur lokaler WMS-Katalogdienst-Token, keine DB-Zugangsdaten)
- optional `/etc/einfo/database/restore.env` (gesondert autorisierte
  permanente Restore-Operatoren)

Verzeichnis 0700, Dateien 0600, Eigentümer root. Installer nutzt lokale
Peer-Authentisierung und SCRAM; dient dem Neuaufbau, nicht der
Altdatenmigration. `script/databaseSetup.sh upgrade` ist nur für bereits
markierte drei DBs. `script/deploy.sh` prüft diesen Zustand vor Upgrade.
Geo-/Hydro-Pipeline prüft vor jedem Import die feste Rolle und Marker,
lässt `einfo_local.web_places` und die anderen DBs unberührt.
Kein Auto-Backup bei Geo-Import. Tatsächliche PBF-/INSPIRE-Downloads und
Importe müssen separat auf einem passenden Testsystem geprüft werden.

Für Windows-Entwicklung: explizite EINFO_DB_* Umgebungswerte mit denselben
festen DB-Namen/Markern; der Einstieg setzt zuvor provisionierte
PostgreSQL-/PostGIS-Ziele voraus. Keine Klartextdaten in versionierten
Dateien. Windows-spezifischer Vollstart wurde nicht als erfolgreich
abgenommen.

## 3. Backup- und Restore-Strategie

| Bestand | Planbar intern/extern | Manuell | Typ |
|---|---|---|---|
| Core | ja, getrennt | ja | vollständige Custom-DB-Dumps, ohne Dateisnapshot |
| Config | ja, getrennt | ja | vollständige Custom-DB-Dumps |
| Dateien | ja, getrennt | ja | verifizierte Dateiarchive, kein DB-Gesamtstand |
| System ohne Geo | terminierbar; verschoben bis passendes manuelles Paket existiert | ja | Core + Config + Dateien + verschlüsselter Bootstrap |
| Geo | nein | ja | vollständiger Geo-Dump |
| bestätigte Web-Orte | nein | ja | partieller Dump einer Tabelle, kein voller Restore |
| Full inkl. Geo | nein | ja | alle drei DBs + Dateien + verschlüsselter Bootstrap |

Alle schwereren Sicherungs-/Transferaufgaben laufen in eigenen niedrig
priorisierten Prozessen, mit separatem Backup-Konto, Custom-Dump,
Lock-Wartezeit (1 s), Zeit-/Größenlimit, persistentem Staging, Reserve,
Prüfsumme und veröffentlichtem Manifest erst nach vollständigem Erfolg.
Lokale Backups müssen auf einem zugriffsgeschützten, vorzugsweise
verschlüsselten persistenten Datenträger liegen; keine RAM-Dateisysteme.
Die Backups sind keine Cluster-/Rollenbackups. Logische DB-Identität und
Ziel-ACLs werden separat geprüft.

Datenbank-Zeitpläne in Config (Modul `databaseBackupSchedule`), Datei-Plan separat
in Config (Modul `fileBackup`); Schalter für Normal-/Stabsbetrieb, Startzeit,
Lifecycle-Ereignisse, Aufbewahrungsanzahl, Status und nächster Termin.
Externe Fälligkeit nutzt passende verifizierte lokale Stände (Datenzeitpunkt neuer als letzter erfolgreicher Stand; Wiederholung des ausgewählten Artefakts, solange frisch) oder erzeugt
einen eigenen Stand. Datei-Zwischenarchive haben eine separate lokale Aufbewahrung;
für manuell ausgelöste externe Übertragungen gilt keine automatische Rotation.
Kein Automatismus für Geo, Web-Orte oder Full-Paket.
Fehlgeschlagene Laufstände sind nicht erfolgreich. Ein vorhandenes Systempaket wird auch für einen internen Termin vor der Erfolgsmeldung per Prüfsumme verifiziert. Bei fehlgeschlagenem abschließenden Audit bleibt ein bereits vollständig verifizierter DB-Dump erhalten und die Admin-Oberfläche weist auf das fehlende Audit hin. Manuelle Bestände
werden von der automatischen DB-Rotation nicht gelöscht.

Extern: nur SSH/SFTP mit vorher unabhängig geprüftem Host-Key in
`conf/backup_known_hosts`, festem GPG-Empfänger `EINFO_BACKUP_GPG_RECIPIENT`,
privatem Schlüsselpfad, begrenzter Transferrate. Verschlüsselte Artefakte
und Manifest werden auf dem Ziel gehasht, erst dann publiziert. Private
GPG-Entschlüsselungsschlüssel gehören auf ein separates Recovery-System,
nicht in die Anwendung. Sicherungs-/Datenzeitpunkt und Transferzeit
unterscheiden. Der historische Einstieg `script/backup.sh` ist stillgelegt; stattdessen
SQL-Systempakete über das Adminpanel und den geschützten Bootstrap über
`script/backupBootstrap.sh` verwenden.

### Vorrang der Stabsarbeit

Bis ein nonblocking zusammengehöriger Snapshot und Zielhardware-
Lastnachweis verfügbar sind, werden **alle** Sicherungen und schweren
Transfers bei aktivem, unbekanntem oder im Start befindlichem Stab
verschoben. Keine Backup-Wartung, kein operativer Schreiblock, kein
Anhalten fachlicher Worker. Laufende Worker überwachen den Status und
brechen bei Übergang ab. Administrative Queue getrennt von operativen
Operationen. Bei CPU-, RAM-, I/O- oder beobachteter HTTP/Event-Loop-
Lastspitze sowie knappem Speicher verschiebt sich Backup; operationaler
Request wird nie gedrosselt. Grenzwerte sind über EINFO_BACKUP_* anpassbar.
Eine absolute Null-Latenzgarantie wird ausdrücklich nicht behauptet.
Für konsistente AP4-DB-/Payload-Pakete sind unveränderliche Datei-
Versionen/Backuppins erforderlich; bis dahin unabhängige Stände oder
bestätigte Wartung außerhalb des Einsatzes.

### Manuelle Pakete

Vor einem zusammengehörigen Wartungspaket muss die Anwendung
nach ausdrücklicher Wartungsbestätigung bei eindeutig inaktivem Stab
alle eigenen Mutatoren drainen und externe DB-Verbindungen dürfen nicht
vorhanden sein. Unabhängige Dumps ohne solche Koordination gelten nicht
als zeitgleicher Gesamtstand. Paketmanifest enthält Zeitfenster und
ausdrücklich keinen DB-übergreifenden ACID-Snapshot.
Für System-/Full-Pakete verschlüsseltes Bootstrap-Envelope separat
durch root vorbereiten:
`sudo bash script/backupBootstrap.sh <öffentlicher-GPG-Fingerprint> <Dienstgruppe>`.
Der öffentliche Schlüssel muss in der root-GPG-Konfiguration vorhanden
sein. Ohne Envelope ist der Systempaketstart gesperrt.
Private Recovery-Schlüssel und erforderliche Servicekonfiguration
getrennt dokumentieren und schützen.

### Rücksicherung

Nur berechtigte Administratoren, explizite Verlust- und
Vertrauensbestätigung, feste logische Rolle und exakter DB-Name.
Keine automatische Vor-Restore-Sicherung, kein Scheduler-Restore.
`postgresRestoreSwap.js` nutzt eine Staging-DB aus template0,
transaktionalen Restore, Verifikation von Marker, Tabellen und
Berechtigungen, kontrollierten Namenswechsel, Wiederanlaufprüfung und
Recovery-Journal. Die zwei anderen DBs werden nicht umbenannt oder
ersetzt. Bei unklarem Commit bleibt Wartung aktiv. Fremde Sessions
werden nicht erzwungen beendet. Config-Restore invalidiert Sessions;
Anmeldung anschließend mit den berechtigten Daten des wiederhergestellten
Stands. Für unklare Recovery-Zustände lokalen DB-Administrator einschalten,
nicht blind löschen oder neu starten.

Restore-Operatoren sind **vorbestehende dauerhaft autorisierte** Logins
mit erforderlicher Eigentümer-/CREATEDB-/Extension-Berechtigung, nicht
Runtime- oder Backup-User. Bereitstellung in root-geschützter (0600)
ENV-Datei mit genau je Rolle
`EINFO_DB_RESTORE_CORE_USER/PASSWORD/HOST/PORT/DATABASE` (analog CONFIG,
GEO). Physischer Datenbankname muss zur Rolle passen, Host/Port zur
Installation. `sudo bash script/configureRestoreOperator.sh DATEI`
prüft Identität und bestehende Rechte und publiziert die Konfiguration;
keine automatische Rechtevergabe. Wirkung erst nach ausdrücklich
freigegebenem Neustart. Alternativ führt das explizite
`fullinstall.sh --nur-restore-operator --restore-operator-file DATEI`
die Prüfung und den Dienstneustart durch; nur im freigegebenen
Wartungsfenster verwenden. Ohne Operator bleibt dieser Restore gesperrt.
Das Geheimnis gehört nicht ins Repo oder Admin-UI.

Die gesonderte Teilwiederherstellung bestätigter Web-Orte findet im
root-Wartungsfenster mit angehaltenen Diensten statt:
`sudo EINFO_MAINTENANCE_CONFIRMED=yes bash script/reimportWebPlaces.sh DUMP SHA256 DATA_DIR`.
Nur vertrauenswürdige eigene Dumps. Privater Staging-Dump, selektierter
Daten-TOC, isolierte Geo-Staging-DB, Prüfung bestätigter Punkte/
Koordinaten, transaktionales INSERT ohne Überschreiben vorhandener Orte.
Kein Austausch der Geo-Datenbank, keine Core-/Config-Veränderung.
Der Reimport muss bei aktiver Stabsarbeit ablehnen.

Geschützter Backup-/Restore-Audit in `conf/backup-audit` bleibt bei
Datei-/Config-Restore erhalten; Ereignisse schreiben in Config
`system_audit` mit Korrelations-ID idempotent nach. Keine Passwörter,
Rohfehlermeldungen oder Requestdaten in Audit-/Manifest.

## 4. Prüfstand

- Echte PostgreSQL-/PostGIS-Provisionierung auf isolierter GitHub-Runner-
  Maschine, kein SQLite. Beispielsweise [Installations-/Restore- und
  Serverchecks auf fbbc224](https://github.com/IVOBLA/EINFO/actions/runs/47202193254).
  Diese früheren Ergebnisse ersetzen nicht die Abnahme neuer Commits.
- Alle acht Normal-/Großeinsatzlastprofile auf [1e2ae2a](https://github.com/IVOBLA/EINFO/actions/runs/47203182587) erfolgreich; Installer, SSH/GPG und isolierter E2E-Lauf dort fehlgeschlagen. Die Korrekturen wurden in 4cedff44 eingebaut; dessen CI-Jobs konnten auch nach Wiederholung keinerlei Schritte ausführen. Auch [deb421a](https://github.com/IVOBLA/EINFO/actions/runs/47205757890) scheitert in allen CI-Jobs ohne ausgeführte Schritte. Die Ursache des Runner-Ausfalls ist nicht verifiziert.
- Am 04.12.2026 lokal mit Node.js 22: 493 Server-Tests, davon
  486 bestanden, 7 umgebungsabhängig übersprungen; 23 Client-/Nginx-
  Tests und Client-Build erfolgreich; 187 Chatbot-Tests erfolgreich.
  Die Backup-Tests liefen auf einem persistenten Testdateisystem
  (kein tmpfs). SQL-Integration separat auf isoliertem PostgreSQL 17.12/
  PostGIS 3.5.2: Architektur, Rechte, Seeds, getrennte Dumps,
  Restore aller drei Datenbanktypen und Web-Orte-Reimport erfolgreich.
  Shell-Syntaxprüfung der Installationsskripte erfolgreich.
- Playwright konnte in der lokalen Umgebung nicht vollständig laufen:
  Chromium bricht beim Erstellen eines Unix-Domain-Sockets ab
  (Operation not permitted). Reale SSH-/GPG-, Root-Installer- und
  Browserprüfungen bleiben daher für GitHub Actions offen.
- Auch die Wiederholung des CI-Laufs auf 9985dbd schlug bereits vor
  Ausführung der Steps fehl. Logabruf lieferte keine Job-Logs;
  Ursache nicht verifiziert. Die lokalen Tests ersetzen nicht die
  finalen CI- und Zielhardware-Prüfungen.
- Rollenlastprofile Normal (150 Ausgangsmeldungen, 10 Clients, 5 Minuten)
  und Großeinsatz (500 Meldungen, 20 Clients, 10 Minuten), je ohne fällige
  Sicherung, intern fällig, extern fällig und beide fällig. Lastprofil
  bleibt identisch; gegenwärtig erwartete kontrollierte Verschiebung
  während aktiver Stabsarbeit. P50/P95/P99 pro Operation/Rolle, Fehler,
  Integrität und Hostdaten als CI-Artefakte. Keine Zielhardware-
  Freigabe aus diesen Runner-Ergebnissen ableiten.
- Reale vollständige Importdaten, Zielhardware-Baseline, wiederholte
  Zielhardwaremessungen sowie finaler Codex-Review sind noch nicht
  nachgewiesen. **Keinen Merge oder Produktionsstart daraus ableiten.**

AP 4–7 werden anschließend als getrennte, kohärente Änderungsstände
durchgeführt; keinen operativen Dateipfad vor vollständiger
Fachmodul-Umstellung entfernen.

### Diagnose: „EINFO-Datenbank-Installations-ID fehlt oder ist ungültig“

Diese Meldung beim Stabsstart bedeutet, dass der Server keinen vollständigen,
gültigen Installer-Bootstrap erhalten hat. Der Stabsstart wird vor Archivierung
und Reset abgebrochen; eine zufällig von Hand erzeugte UUID behebt die Ursache
nicht. DB-Namen, Rollen, Anmeldedaten, Schema und Installations-ID müssen zusammenpassen.

- Von der Projektwurzel mit den tatsächlichen Runtime-Umgebungsvariablen
  `npm run db:check` ausführen. Das prüft alle drei Identitäten, Anmeldungen und
  Schemaversionen lesend und gibt keine Zugangsdaten aus.
- Auf einem **isolierten neuen Linux-Testsystem** erstellt der Fullinstaller den
  geschützten Bootstrap; dessen Runtime-Projektion muss systemd beim Start laden.
- Für einen **neuen, ausschließlich lokalen Entwicklungscluster** (z. B.
  Windows mit PostgreSQL 15+ und PostGIS) kann nach Installation der Datenbank
  `npm run db:dev:init -- --fresh-local-development <absolute-private-datei>`
  verwendet werden. Vorher in der eigenen Shell die drei Variablen
  `EINFO_DEV_PG_PORT`, `EINFO_DEV_PG_ADMIN_USER` und
  `EINFO_DEV_PG_ADMIN_PASSWORD` setzen. Nur localhost wird angesprochen.
  Die Zieldatei muss neu und außerhalb des Repos in einem nur für den eigenen
  Benutzer zugänglichen Verzeichnis liegen. Fremde bzw. bereits bestehende
  EINFO-Datenbanken werden nicht übernommen oder geändert. Danach die
  Administratorvariablen entfernen. Der Befehl erstellt zusätzlich
  `<absolute-private-datei>.runtime.env` (ohne Importer). In derselben
  PowerShell-Sitzung die Runtime-Datei laden, anschließend prüfen und starten:
  ```powershell
  Remove-Item Env:EINFO_DEV_PG_ADMIN_PASSWORD,Env:EINFO_DEV_PG_ADMIN_USER
  Get-Content -LiteralPath $runtimeFile | ForEach-Object {
    $name, $value = $_ -split '=', 2
    [Environment]::SetEnvironmentVariable($name, $value, 'Process')
  }
  npm run db:check
  if ($LASTEXITCODE -eq 0) { npm start }
  ```
  Dabei ist `$runtimeFile` der absolute Pfad zur generierten Runtime-Datei.
  Keine Zugangsdaten ausgeben oder in das Repository kopieren.
- Die lokalen Startskripte prüfen den Bootstrap vor dem Start. Keinen
  bestehenden Stabsserver mit dem Entwicklungssetup behandeln.

### System-SMTP (Config v8)

System-SMTP-Einstellungen und Passwortänderungen werden transaktional in Config
gespeichert; das Passwort befindet sich ausschließlich in
`encrypted_module_secrets` (AES-256-GCM, separater zufälliger Schlüssel,
installations-/modul-/feldgebundene Authentisierung). Das Admin-Frontend erhält
nur das Kennzeichen `passwordSet`. Ein leer übermitteltes Passwort behält das
bisherige Secret bei. Weder alte JSON- noch MAIL_ENV-Werte werden übernommen.
Der geschützte Bootstrap enthält den Schlüssel
`EINFO_DB_CONFIG_SECRET_KEY`; nur der Server erhält ihn, nicht Importer,
Chatbot oder DB-Backup-Prozess. Config-Dumps enthalten ausschließlich den
Ciphertext. Für Wiederherstellung auf demselben Installationsziel wird der
Passwort-Schlüssel aus dem zugehörigen geschützten bzw. verschlüsselten
Bootstrap benötigt. Schlüsselverlust führt zu geschlossenem Fehlerzustand,
nicht zur Ersetzung/Entschlüsselung mit einem Ersatzwert.

### Websuche (Config v9)

`webSearch` ist ein installer-eigenes Modul mit deaktiviertem neutralem
Ausgangszustand, Adminpanel und atomarem Revisions-/Audit-Pfad.
Der Chatbot erhält ausschließlich die schreibgeschützte Sicht
`chatbot_web_config`. Ein fehlender oder ungültiger DB-Stand deaktiviert
Websuche und Online-Geocoding ohne Datei-/Altwert-Fallback. Der Provider-Token
bleibt außerhalb des Moduls in der geschützten Dienstumgebung
(`OLLAMA_API_KEY`); API- und DB-Konfiguration enthalten diesen nicht.


### Datenbank-Sicherungszeitpläne (Config v10)

Sechs getrennte Zeitpläne (Core, Config und System jeweils intern/extern)
sind Config-revisionspflichtig und per Admin-Aktion auditiert. Ausführungsbelege,
Artefakt-ID und Retry-Fortschritt verbleiben absichtlich ausschließlich in
`conf/database-backup-runtime-state.json`, außerhalb der restorebaren
Bestände. Damit wird kein historischer Retry-Zustand aus einem DB-Dump
reaktiviert. Alte Zeitplan-Dateien werden weder übernommen noch als Fallback
gelesen. Config-Ausfall verhindert automatische Sicherungsaufträge, nicht
den manuell autorisierten Wiederherstellungspfad.

### Archivierung und Beginn der Stabsarbeit (Core v6)

Der AP6-SQL-Koordinator unterstützt nun zwei getrennte Befehle:
normales Initialsetup (neuer geplanter Arbeitsbereich) und `resetAndStart`.
Letzterer veröffentlicht zuerst das verifizierte Archiv und anschließend
innerhalb **einer** Core-Transaktion neue Szenario-ID, aktive Generation,
ETB-Aufnahmeeintrag, neue Nummernkreise, Audit und Archivbeleg. Die
Auftrags-ID ist idempotent; eine Wiederholung nach Ende der Stabsarbeit
meldet den bereits abgeschlossenen Auftrag und startet nicht erneut.
Archivierte Szenario-IDs und Startgenerationen werden nicht neu vergeben.
Diese Fachtransaktion ist noch nicht mit den produktiven HTTP-Aktionen
verbunden, solange die operativen Datei-Schreibpfade bestehen.

Das Core-Archivformat v2 enthält zusätzlich Bytezahl und SHA-256 jeder
exportierten Tabellen-Datei und jeder Nutzdatei. Vor Veröffentlichung und
Löschung der SQL-Zeilen wird die ZIP-Struktur einschließlich aller CRCs
geprüft (das vorhandene Installer-Werkzeug `unzip`). Scheitert die
Prüfung, wird die Transaktion zurückgerollt. Bereits erzeugte v1-Archive
und ihre Belege bleiben unverändert. Der HTTP-Cutover bleibt ausstehend.

### Identitäts- und Sitzungsmodell (Config v11)

Der neue SQL-Fachdienst legt Master-Verifier und das erste Admin-Konto
atomar an, speichert ausschließlich gesalzene scrypt-Hashes, referenziert
die Config-Rollen in definierter Reihenfolge und hält deaktivierte
Benutzer-IDs für historische Verweise vor. Sitzungstoken werden nur als
SHA-256-Digest persistiert; Benutzer-/Rollenänderungen widerrufen die
zugehörigen Sessions. Die globalen Fetcher-Zugangsdaten liegen mit
Master-Schlüssel verschlüsselt vor. Audits enthalten nur die Akteurs- und
betroffene Benutzer-ID, keine Zugangsdaten.

HTTP-Login, Master-Setup, Benutzerverwaltung, Sitzungen, Online-Rollen
und private Socket-Nachrichten verwenden gemeinsam den SQL-Fachdienst.
Der Hauptserver hat die erforderlichen begrenzten Runtime-Rechte, der
Chatbot keine direkten Identitätsrechte. Nach Config-Restore werden alle
Sitzungen widerrufen und bestehende Socket-Verbindungen getrennt. Alte
Identitätsdateien werden weder importiert noch bei Datei-Restore eingespielt.


### Dateisicherungs-Konfiguration (Config v12)

Datei-Sicherungszeitplan, Aufbewahrung und SSH-Ziel sind als separate
Config-Einstellung revisionspflichtig und atomar auditiert. Alte
`conf/backup.json`-Dateien werden nicht gelesen, übernommen oder
zurückgesichert. Ausführungsstatus verbleibt in
`conf/backup-runtime-state.json`, Schlüsseldatei und Known-Hosts auf
dem geschützten lokalen Dateisystem. Bei Config-Ausfall werden keine
automatischen Dateisicherungen/Rotationen ausgelöst; die Oberfläche
zeigt den Fehler ohne aktive Ersatzkonfiguration. Der komprimierende
Worker erhält weiterhin keine DB-Secrets.


### Dauerhafte ID-Sperre (Core v7)

Vor dem Löschen der operativen Tabellen werden **alle** archivierten
Szenario-IDs und Startgenerationen in einer nicht-operativen Registry
`archived_scope_ids` reserviert. Die Registry bleibt über weitere
Initialsetups erhalten und wird gemeinsam mit Archivbeleg und Reset
committet. Alle drei Start-/Reset-Pfade prüfen sie. Damit können auch
frühere, nicht zuletzt aktive Szenarien nicht erneut angelegt werden.


### Texteingabehilfen (Config v13)

Wortvorschläge und Browser-Rechtschreibprüfung lesen die jeweils aktuelle
Config-Revision. Teiländerungen erfolgen atomar und auditiert. Die
Wortliste bleibt als nicht-konfigurierende Nutzdatei erhalten; alte
`textinput.json`-Dateien werden nicht übernommen. Bei DB-Ausfall werden
weder Wortlistenfreigaben noch Ersatzkonfigurationen ausgegeben.


### Spracheingabe (Config v14)

Browser-/Whisper-Freigaben pro Rolle, Modellparameter und Auftragsgrenzen
liegen in Config, mit deaktiviertem Whisper und ohne Rollenfreigaben als
Neuinstallationszustand. API-Anfragen und Transkriptionsaufträge prüfen die
aktuelle DB-Konfiguration; bei Ausfall wird kein alter Freigabestand
verwendet. Der lokale Whisper-Prozess wird serialisiert an die
Konfiguration angepasst. Binärdatei-/Modellpfade bleiben Betreiberwerte,
keine `speech.json`-Übernahme.

### Pegel-Konfiguration (Config v15)

Quellenauswahl und Betreiberoptionen liegen im revisionspflichtigen Config-Modul
`pegel` mit vollständigem Installationsseed. Admin-API und Hintergrundabrufe
lesen ausschließlich Config; die alte Laufzeitdatei wird nicht importiert oder
gelesen. Andere Quellen bleiben über die Admin-Settings-API konfigurierbar.
Der Chatbot erhält lediglich drei Freigabebits über eine dedizierte read-only
View. Pegel-Messungen und Cache-Dateien bleiben externe Datenprodukte;
bei fehlender Config-Verbindung wird kein alter AI-Freigabestand verwendet.

### AP7 – Ausschluss abgelöster Laufzeit-Konfigurationsdateien

Eine gemeinsame, pfadbezogene Liste verhindert die Wiedererzeugung bereits
umgestellter JSON-Dateien durch Initialsetup und die getrennte Dateisicherung.
Ältere Dateiarchive werden vollständig manifestgeprüft; abgelöste
Config-Dateien werden nicht zurückgespielt. Gleichnamige Nutzerdokumente in
Upload-Verzeichnissen bleiben erhalten. Bestehende Dateien auf Zielsystemen
werden dabei nicht gelöscht.

Der veraltete Git-Snapshot `chatbot/server/data/roles.json` wird nicht
mehr ausgeliefert. Die Synchronisation schreibt weiterhin in den
konfigurierten Laufzeitdatenpfad, standardmäßig `server/data/roles.json`.
Die Datei ist momentaner Betriebszustand, keine Config-Vorlage. Die
separaten LLM-Aufgabenparameter werden ab Config-Schema 18 transaktional im
Modul `llmTasks` gespeichert. Das EINFO-Adminpanel und der Installer schreiben
über den Mainserver-Config-Store; der Chatbot liest nur die SQL-Sicht
`chatbot_llm_tasks`. Keine lokale Override-Datei oder Altdatenmigration.

Config-Schema 19 ergänzt Promptvorlagen als Modul `promptTemplates`. Alle
20 mitgelieferten Vorlagen sind Installer-Seed, während die KI aktuelle
Vorlagen über `chatbot_prompt_templates` zur Verwendung liest. Änderungen
über die vorhandene Admin-Oberfläche sind auch bei gestopptem Chatbot möglich.
Keine Runtime-TXT-Dateien oder lokalen Backup-Kopien.

Config-Schema 20 bindet experimentelle ScenarioPack-Einstellungen und die zwei
mitgelieferten Pack-Inhalte an Config an. Aktivierung, NLU, NPC-Regeln,
Simulationsbudgets und Pack-Vorlagen sind im Adminpanel editierbar. Die
Szenariovorlage referenziert einen stabilen logischen Pack-Schlüssel; der
Chatbot hat ausschließlich lesenden Zugriff auf die SQL-Sicht.

### Config v21 – Postfächer
- Postfachkonfiguration und Abrufintervall sind in Config gespeichert. IMAP-/SMTP-Passwörter werden getrennt verschlüsselt; das bestehende Adminpanel nutzt einen revisionspflichtigen Schreibpfad und einen Audit-Eintrag.
- Nachrichtenindex, IMAP-UID-Cursor, Nachrichtentexte und binäre Anhänge werden atomar in Config geschrieben. Die lokale Dateiablage erhält Anhänge weiterhin über den autorisierten Dateiablage-Dienst.
- Die Dateipfade des abgelösten Mailbox-Stores werden nicht mehr in Datei-Backup oder Initialsetup eingebunden. Keine Altdatenmigration.
- Protokollverknüpfung und Versandbestätigung nutzen weiterhin das bisherige Protokoll bis zum gemeinsamen AP4-Cutover. Initialsetup löst diese Links weiterhin auf. AP4, Dateimetadaten und SQL-Initialsetup bleiben offen.

### Config v22 – Sitzungsparameter
- Inaktivitätsdauer und Bereinigungsintervall sind im Adminpanel unter Zugang & Benutzer editierbar, revisionsgesichert und auditierbar.
- Login, Session-Touch und Online-Rollen verwenden die aktuelle SQL-Policy. Eine Verkürzung beschränkt bestehende Sitzungen atomar; eine Verlängerung belebt keine bereits ungültige Sitzung wieder.
- Keine Laufzeitabhängigkeit von SESSION_IDLE_TIMEOUT-Umgebungsvariablen; isolierte Testsysteme setzen ihre eigene Policy in der Testdatenbank.

### Config v23 – Textbausteine

- Der Thesaurus wird aus `module_defaults`/`module_settings` gelesen und transaktional mit Revisionsaudit gespeichert; keine Altdatei wird importiert oder als Fallback verwendet.
- Im Adminpanel **Eingabe & Sprache → Texteingabe** können Kürzel und Langtexte angelegt, bearbeitet und entfernt werden. Alle angemeldeten Benutzer können sie verwenden; Schreiben bleibt Admins vorbehalten.
- Ungültige oder doppelte Zeilen werden abgelehnt. Nach einer Änderung erhalten aktive Clients ein Aktualisierungssignal, bei Verbindungsverlust greift erneutes Laden.
- `thesaurus.json` wird nicht mehr aus Datei-Backups wiederhergestellt.

### Config v24 – zentrale Dateiablage

- Logische Pfade, Rollenfreigaben, Eigentümer, Dateigröße, SHA-256 und stabile ETB-Verknüpfungen liegen in `file_metadata`. Die Laufzeit liest keine `files-meta.json` mehr. Vorhandene Altdateien werden nicht importiert.
- Neue Inhalte werden exklusiv und synchronisiert unter `files/.objects/<UUID>` veröffentlicht. Die SQL-Transaktion macht eine Referenz sichtbar, erst nachdem der Inhalt dauerhaft vorliegt. Verschieben und Umbenennen verändern nur die SQL-Referenz; Downloads prüfen die Prüfsumme.
- SQL-seitig serialisierte Rechteprüfungen, Revisionsänderungen und Audit-Einträge; nicht registrierte Nutzbytes sind über die API unsichtbar. Dateianhänge im zeitgesteuerten Versand werden über dieselbe SQL-Dateiablage aufgelöst.
- Bei nicht eindeutig bestätigtem Commit werden unveränderliche Inhalte nicht gelöscht. Entfernte Referenzen bleiben nicht abrufbar; die kontrollierte Freigabe der physischen Bytes (Pins, Aufbewahrung/GC) und die gekoppelte DB-/Datei-Rücksicherung bleiben Teil AP6. Datei-Restore ergänzt bestehende Objekte, überschreibt aber niemals andere Bytes unter derselben UUID.

### Config v25 – automatische Mail-Auswertung

- Eigenständige automatische Eingangsquelle (lokaler EML-Eingang oder IMAP/POP3), getrennt von den Stabsstellenpostfächern. Konfiguration und verschlüsselte Zugangsdaten ausschließlich aus Config, keine MAIL_IMAP-/MAIL_POP3-Umgebungsfallbacks.
- Adminpanel E-Mail → Automatische Mail-Auswertung: Aktivierung, Quelle, Intervall, Abruflimit, erlaubte Absender, Löschoption, Ruhe-Log, Zugangsdaten und TLS.
- Rohmails werden vor Entfernen aus der Quelle in SQL aufgenommen. Erfolgreiche Verarbeitung quittiert die Queue und erhält den letzten Abrufstand sowie den Rohinhalt in Config. Wiederanläufe verwenden eine stabile Quell-ID.
- Der operative Protokolladapter arbeitet noch mit dem bisherigen Protokoll/CSV und wird in AP4 abgelöst. Mail-Abrufstand ohne `.processed.json`; Wechsel einer Quelle bei nicht quittierten Nachrichten wird abgelehnt.

### Config v26 – operative Fachparameter
- Umkreissuchradius (Minimum, Standard, Maximum), Standard-Aufgabenfrist und optionaler Fetcher-Auto-Stopp werden in `module_defaults`/ `module_settings` gespeichert. Adminpanel: Einsatzdaten & Import → Einsatzparameter.
- SQL-Validierung und Audit über den vorhandenen Module-Store. Alle Serververbraucher laden die aktuelle Konfiguration; die Aufgabenmaske lädt sie erneut beim Öffnen. Unveränderte Standardfrist wird serverseitig vergeben; ausdrücklich gewählte Fristen bleiben erhalten.
- Keine fachliche .env-Konfiguration dieser Werte. Bei SQL-Ausfall scheitern die betroffenen Operationen kontrolliert; keine automatische Abschaltung aufgrund veralteter Werte.
- Die fachlichen Aufgaben-, Board- und Protokolldaten selbst bleiben bis zum gemeinsamen AP4-Cutover offen.

### AP6 – Referenzprüfung vor dem PostgreSQL-Restore
- Bei Core-/Config-Restore exportiert die bereits exklusiv verbundene psql-Sitzung ein begrenztes technisches Manifest (UUID, Version, Bytezahl, SHA-256) aus der Zwischen-DB. Keine zusätzliche DB-Verbindung und keine Offenlegung der Dateiinhalte.
- Alle veröffentlichten/gepinnten operativen Anhänge und zentralen Dateiobjekte werden vor dem atomaren Tausch geprüft. Bei fehlenden oder beschädigten Dateien, Symlinks, ungültigen Pfaden oder unvollständigem Manifest bleibt der Altbestand erhalten; das Verfahren verlangt die passende Dateisicherung.
- Gekoppelte Sicherungspakete, vollständiges SQL-Initialsetup und kontrollierte Aufbewahrung/GC bleiben offen.

### Core v8 – logisches Einsatzboard-Archiv
- SQL-Fachdienst `operationalIncidents.archive` für „Erledigt leeren“ und Board-Reset, je Arbeitsbereich und unter der gemeinsamen Board-Sperre. Keine physische Löschung: IDs, Geschäfts- und Dateiverknüpfungen sowie historische Einheitenzuordnungen bleiben erhalten.
- Archivierung, Revisionshistorie und Freigabe aktiver Einheiten erfolgen in einer Transaktion. Ein archivierter Datensatz ist im aktiven Board unsichtbar und kann nicht reaktiviert oder neu zugewiesen werden. Explizite Archivabfragen bleiben möglich.
- Geschäfts- und Einsatzstellennummern innerhalb desselben Arbeitsbereichs werden dabei nicht wiederverwendet; vollständige Rücksetzung der Nummernkreise nur bei neuem Arbeitsbereich über SQL-Initialsetup.
- HTTP-/Chatbot-/Fetcher-Cutover weiterhin gemeinsam ausstehend; noch keine Laufzeit-JSON-Spiegelung und keine neuen Core-Runtime-Grants.

### Core v9 – Aufgabenboard-Reihenfolge
- Fehlenden Drag-and-drop-Befehl im SQL-Fachdienst `operationalTasks` ergänzt: dauerhaft sortierte Aufgaben je Arbeitsbereich, Stabsrolle und Statusspalte, Einfügen neuer Karten oben, Verschieben relativ zu einer Zielkarte oder ans Spaltenende.
- Rollenboard-Lock und Revisionsprüfung verhindern verlorene Änderungen. Umsortieren, Statuswechsel, Maßnahmenabschluss in der verknüpften Meldung und Aufgabenhistorie committen gemeinsam.
- Noch kein HTTP-Cutover: die produktiven Endpunkte werden erst zusammen mit den übrigen operativen Verbrauchern auf SQL umgestellt.

### AP4 – Transaktionskomposition
- Gemeinsamer `operationalDomain`-Adapter für die vorhandenen SQL-Fachdienste, Lebenszyklus und Initialsetup. Lesemodelle können denselben PostgreSQL-Snapshot verwenden; fachliche Schreiboperationen teilen eine Transaktion und einen unveränderlichen Arbeitsbereich.
- Vorab deklarierte Board-/Rollenboard-Sperren vermeiden wechselnde Sperrreihenfolgen. Fehler in Teiloperationen führen auch dann zum Rollback, wenn der Aufrufer sie abfängt.
- Automatische Aufgaben aus Meldungen werden anhand von Arbeitsbereich, Meldungs-ID und Rolle idempotent erzeugt. Ein wiederholter Abruf reserviert weder eine zusätzliche Aufgabe noch eine weitere GZ.
- Noch keine HTTP-Umstellung; Adapter und atomare Protokoll-/Aufgabenoperationen werden in der PostgreSQL-Integration getestet.

- Einsatzboard: `operationalIncidents.move` übernimmt Drag-and-drop als eine transaktionale Revision inklusive Quellspalten-/Revisionsprüfung, relativer Zielposition und bestehender Abschlusslogik. Erste Einheitenzuweisung verschiebt die Karte wie bisher an den Anfang der Spalte „In Bearbeitung“.

### AP4 – Gruppenverfügbarkeit (Fortsetzung)
- SQL-Gruppenverfügbarkeit übernimmt wie die bestehende HTTP-Funktion die
  Verfügbarkeit sämtlicher Gruppenmitglieder einschließlich wiederholter
  Gruppenbefehle. Status, Einheiten und Audit werden atomar gespeichert.
- Ein reiner Alarmierungsbefehl verändert keine Einzelverfügbarkeit.
- Gruppenprojektion einschließlich Ablaufzeit und Alarmstatus im gemeinsamen
  Core-Snapshot verfügbar. Der gemeinsame produktive HTTP-Cutover bleibt offen.

### Core v10 – Drucknachweis
- SQL-Drucknachweis speichert Seitenanzahl, Druckmodus, Empfänger und
  Akteursbezeichnung zusätzlich zur unveränderlichen Meldungsrevision.
- Nur erfolgreiche Sammeldrucke erhöhen wie zuvor den Druckzähler.
  Einzeldrucke und fehlgeschlagene Versuche bleiben nachvollziehbar.
- Wiederholung desselben Auftrags darf keine doppelte Zählung oder einen
  geänderten Nachweis erzeugen. Der Druckrouter bleibt bis zum AP4-Cutover
  dateibasiert; der aktuelle SQL-Druckstand und die Historie sind lesbar.

### AP5 – Stammdaten im Adminpanel
- Einsatzarten, Feuerwehr-/Gruppenstandorte und Wetter-Einsatzkategorien
  sind unter **Einsatzdaten & Import → Stammdaten** vollständig bearbeitbar.
- Änderungen sind validiert, Admin-geschützt, gegen einen veralteten
  Editorstand abgesichert und mit Vorher/Nachher im SQL-Audit gespeichert.
- Automatisch gelernte Einsatztypen verwenden dieselbe SQL-Sperre.
  Fachliche Verbraucher lesen die aktuellen Kataloge aus Config.
### Config v27 – Fahrzeugstammdaten
- Die Fahrzeugstammdaten sind über denselben Adminbereich änderbar. ID,
  Bezeichnung, Feuerwehr und Mannschaftsstärke werden validiert; aktuelle
  und historische Zuordnungen, Klone und manuelle Positionen werden bei
  ID-Änderung/Entfernung geschützt.
- Hauptserver, WMS (voll und lite) und Chatbot lesen den Config-Katalog ohne
  JSON-Fallback. Die mitgelieferte JSON-Datei dient nur noch der einmaligen
  SQL-Seed-Erstellung, nicht als Laufzeit- oder Sicherungsquelle.
- Der Chatbot hat nur SELECT auf die eigene View. WMS besitzt keine SQL-Rolle,
  ruft über Loopback mit einem separaten Diensttoken die Fahrzeugstammdaten
  ab und unterliegt dem Wartungsmodus des Hauptservers.
- Die operativen Fahrzeugzusätze, Positionen und Verfügbarkeiten sind
  weiterhin Teil des ausstehenden gemeinsamen AP4-Cutovers.


### Core v11 – Board-Lesemodell
- Statusdauer wird bei einem tatsächlichen Spaltenwechsel (auch bei erster
  Ressourcenzuweisung) vom Core aktualisiert, nicht bei einer Umsortierung.
- Gemeinsamer Einsatzstellennummernkreis mit Herkunft (E/M) und Kartentyp (B),
  unabhängige Bereichsfarben und stabile Einfügepositionen.
- Historische Fahrzeugbezeichnungen werden bei Zuweisung eingefroren; die
  SQL-Projektion liefert aktive und historische Zuordnungen unabhängig von
  späteren Stammdatenänderungen.
- `operationalDomain.snapshot(...read.board())` bildet das bestehende
  Board-API-Datenformat aus einem einzigen Core-Snapshot ab. Die produktive
  HTTP-Verwendung folgt erst gemeinsam mit den Schreibpfaden.

- Neue Core-Repositories verwenden explizite Spaltenlisten und benannte,
  parametrisierte Kernabfragen. Gruppen- und Fahrzeugzuweisungen, Freigaben,
  Revisions- sowie Audit-Historien werden mengenbasiert geschrieben. Die
  Composite-Indizes entsprechen dem Scope und der Karten-/Historienreihenfolge.
- Der Snapshot dedupliziert identische Reads für seinen eigenen Durchlauf;
  kein prozessübergreifend veraltender Core-State-Cache. Atomare Kommandos
  verwenden die einmal unter Sperre verifizierte Lebenszyklusidentität.
- AP3.1-Messberichte erfassen P50, P95 und P99, die bisherigen Budgets bleiben
  unverändert. Ein realer Lastnachweis am finalen Commit bleibt erforderlich.

### Config v28 – Repository-Batching und Request-Cache

- Der HTTP-Request und jeder über Restore-Gate geschützte Hintergrundlauf
  besitzen einen gemeinsamen, begrenzten AsyncLocalStorage-Cache. Parallele
  Verbraucher teilen identische Leseoperationen; Kopien verhindern
  ungewollte Änderungen an den zwischengespeicherten Werten.
- Rollen, Module und Kataloge lesen aus ihrem zentralen Repository.
  Mehrere Module können in einer einzigen parametrisierten Abfrage geladen
  werden. Der Aktivitätsstatus verwendet diese Abfrage bereits.
- Config-Schreibvorgänge invalidieren nach erfolgreichem Commit. Config v28
  sendet zusätzlich transaktionsgebundene PostgreSQL-Benachrichtigungen für
  Rollen, Modul-Einstellungen und Kataloge. Die geprüften Config-Pool-
  Verbindungen abonnieren diese Nachrichten; bei Verbindungsverlust und
  Wartung werden alle lokalen Request-Einträge verworfen. Die WMS- und
  Chatbot-Verbraucher halten keine dauerhaft gecachten Fahrzeugstammdaten.
- Die Adminanzeige und der Reset gelernter Filtergewichte verwenden jetzt
  ausschließlich das Config-Modul learnedFilters. Kein Import alter JSON-Daten.
- Rollenrechte, Benutzer-Rollenzuordnungen, Kontaktkanäle, Kataloge, Postfachkonfiguration,
  Nachrichten/Anhänge sowie Dateimetadaten nutzen mengenbasierte Writes.
  Authentifizierungsreads liefern explizite Spalten; das Passwort-Hash wird
  nur bei tatsächlicher Authentifizierung oder Passwortpflege gelesen.
- Lasttests (isolated-load und vollständige active-backup-load-Matrix) werden
  auf dem fertiggestellten PR-Stand per ap-backup-load-ready oder manuell
  gestartet, nicht bei Zwischencommits; funktionale Playwright-Tests
  einschließlich Journalintegrität laufen weiterhin regulär.

### Config v29 – KI-Kontextparameter

- Fachliche Standardwerte für RAG-Treffer, Kontextlänge, Ähnlichkeit,
  Gedächtnissuche, Prompt-Grenzen und Seed sind in **KI & Chatbot →
  Modellverwaltung → KI-Kontextparameter** änderbar. Die Einstellungen werden
  validiert, mit Revision im SQL-Modul gespeichert und auditiert; ein
  ausgeschalteter Chatbot hindert die Administration nicht.
- Der Chatbot liest über eine nur-lesbare Sicht pro KI-Anfrage bzw. Analyse
  die vollständige Policy. Request-Snapshots verhindern vermischte
  Einstellungen bei parallelen Anfragen. Aufgabenspezifische RAG-Werte haben
  weiterhin Vorrang. Kein JSON-Fallback bei Datenbankfehlern.
- Installations-/Indexparameter (Diensthost/Port, GPU, Embedding-Modell mit
  zugehöriger Indexdimension und Indexkapazität) bleiben getrennt: deren
  Änderung ist ein Infrastrukturwechsel mit Indexneubau, nicht eine
  fachliche Änderung an einer laufenden Stabsarbeit.
- Core-Bereichskarten bewahren ihre eigene Farbe auch beim Auflösen eines
  Einsatzabschnitts. Nur bei normalen Einsatzstellen entfällt die vererbte
  Farbe. Integrationstest prüft die bisherige Board-Semantik.
- Postfach-Konfigurationsänderungen invalidieren den Dienstprozess über SQL-
  Benachrichtigungen; Abrufcursor und Nachrichtenzustände lösen kein erneutes
  Laden der Zugangsdaten aus. Mailtexte und Anhänge werden mengenbasiert gelesen.
- Die vorhandene Kontaktverwaltung ist auch direkt unter Admin → Einsatz →
  Stammdaten verfügbar (keine zweite CRUD-Implementierung). Änderungen werden
  in der gleichen Config-Transaktion mit Akteur und betroffenen IDs auditiert.

### AP4 – Meldungsbezüge und Rollenboards (Batching)

- Maßnahmen und Empfänger einer Meldung werden je Tabelle mengenbasiert
  unter Beibehaltung ihrer Position gespeichert.
- Ein Aufgabenabschluss sperrt die verknüpften Meldungen gemeinsam in
  stabiler ID-Reihenfolge, aktualisiert nur geänderte Maßnahmen und schreibt
  die zugehörigen Meldungsrevisionen und Historien gemeinsam. Doppelte
  Verweise erzeugen keine zusätzlichen Revisionen.
- Mehrere autorisierte Rollenboards können über `read.tasks.listByRoles`
  in einem gemeinsamen Snapshot gelesen werden. Aufgaben- und Druckabfragen
  verwenden explizite Spaltenlisten.
- Der bestehende HTTP-Cutover bleibt offen; keine parallele operative
  Schreibhaltung und keine vorzeitige Erweiterung der Runtime-Rechte.

### Core v12 – Meldungsaufnahme

- SQL-Meldungsaufnahme über `operationalDomain.atomic(...tx.protocol.createIntake)`
  prüft normalisierte inhaltliche Dubletten innerhalb des bisherigen
  konfigurierbaren Zeitfensters. Der fachliche Fingerprint wird je
  Arbeitsbereich transaktional gesperrt, auch für bestätigte Dubletten.
  Wiederholungen derselben Anfrage behalten ihre bestehende Kennung; eine
  unbestätigte Dublette reserviert keine Geschäftsnummer.
- Composite-Index für aktuelle Meldungen je Arbeitsbereich; mehrere
  Geschäftsnummern werden über `read.protocol.listByGz` in einer Abfrage
  aufgelöst, ohne fremde Arbeitsbereiche einzubeziehen.
- Die produktiven Meldestellen-Endpunkte müssen diese Aufnahmefunktion
  beim gemeinsamen Core-Cutover anbinden; der isolierte Dienst allein
  ist noch keine vollständige Umstellung.

### AP4 – ETB-Quellbatch

- Die produktive ETB-Automatik gruppiert neue Quellereignisse, Vorschläge
  und automatisch erzeugte Einträge. Vier SQL-Abfragen genügen auch für
  einen gemischten Batch mit 100 Quellen, einschließlich Zuordnung der
  ETB-Nummern. Wiederholungen bleiben idempotent, Nummern und Status
  werden in derselben Transaktion geschrieben.
- Der SQL-Core-Einstieg `operationalDomain.etb.publish` prüft die
  Arbeitsbereichs-ID, Startgeneration und vollständige Zeitgrenze unter
  der aktiven Lifecycle-Sperre vor der ETB-Sperre. Der neue Einstieg
  ist für den gemeinsamen SQL-Quellen-Cutover vorgesehen. Bestehende
  Quellen bleiben bis dahin dateibasiert, ohne zusätzliche Spiegelung.

- `operationalDomain.etb.sync` liest die SQL-Historien von Meldungen,
  Einsatzboard und Aufgaben in genau einer Abfrage im aktiven Scope.
  Der Adapter vergleicht die unveränderlichen vorherigen Revisionen,
  vermeidet ETB-Vorschläge bei bloßer Sortierung oder Druck-/Statuspflege
  einer Meldung und verwendet stabile Quellschlüssel. Die Verarbeitung
  ist durch die SQL-Aktivsperre an die aktuelle Startgeneration gebunden.

### AP4 – Meldestellen-Lesemodell

- `operationalDomain.snapshot(...read.protocolEntries())` erzeugt das
  bestehende Meldestellen-Format aus kanonischen Core-Daten, unveränderlichen
  Revisionen und gebündelten Drucknachweisen. GZ, IDs, Ersteller und Scope
  lassen sich nicht durch Metadaten überschreiben. Österreichische
  Datums-/Zeitdarstellung, Maßnahmen, Empfänger und Geschäftsbuch-CSV
  bleiben kompatibel.
- Erfolgreiche Drucke beziehen sich auf genau die gedruckte Revision;
  Einzeldrucke erhöhen den Sammeldruckzähler nicht und fehlgeschlagene
  Druckversuche werden nicht zu erfolgreichen Druckereignissen umgedeutet.
- HTTP-/Druck-/Mailbox-Umschaltung noch ausständig.

### AP4 – Aufgabenboard-Lesemodell

- `read.taskBoards({roleIds})` übernimmt die bestehende Rollenboard-Struktur,
  Reihenfolge, Fristen, GZ- und Einsatzstellenbezüge. Autorisierte Rollen,
  Ersteller, Meldungsreferenzen und Einsatztitel stammen in einer Abfrage
  aus dem aktiven SQL-Scope; kein zweiter Query pro Karte.
- Die gemeinsame Rollenabfrage wird sowohl für die SQL-Fachdienste als
  auch für die HTTP-kompatible Projektion verwendet. Alte Aufgaben-
  und Meldungsdateien werden vom neuen Lesemodell nicht gelesen.

### AP4 – Atomarer Meldungsaufnahme-Befehl

- Gemeinsame fachliche Maßnahmen-/S2-Regeln für bisherigen Router und
  SQL-Intake; die alte Oberfläche muss nicht neu entwickelt werden.
- `createOperationalProtocolIntake` normalisiert das Meldungsformular
  einschließlich österreichischer Sommer-/Winterzeit und erzeugt Meldung,
  GZ, Rollenaufgaben bzw. feste Verknüpfung zur Ursprungsaufgabe in derselben
  Core-Transaktion. Eine Wiederholung löst keine weiteren Folgeschritte aus.
- Der bestehende Router benötigt beim gemeinsamen Cutover weiterhin die
  Anbindung seiner Autorisierungs-, Bestätigungs- und Sperrlogik sowie
  nachgelagerten Socket-/Mail-/Druckpfade. Keine duale Dateipersistenz.

- Systemseitig fixierte Meldungsverweise und die Ursprungsmeldung bleiben
  bei einer Aufgabenrevision erhalten. Die GZ-Auflösung erfolgt innerhalb
  der Rollenboard-Transaktion und ausschließlich im aktiven Scope;
  vom Client gelieferte Metadaten können keine festen Verweise erfinden.

### AP4 – Aufgabenboard-Schreibadapter

- Der HTTP-kompatible Aufgabenadapter kapselt Create/Edit/Status/Reorder/Delete
  und Ensure. Geschäftsnummern werden gesammelt innerhalb der verifizierten
  Core-Transaktion aufgelöst; die sichtbaren Meldungsdetails werden aus SQL
  projiziert. Keine Übernahme vom Client behaupteter Meldungsinhalte.
- Client-IDs für manuelle Aufgaben werden unter der Rollenboard-Sperre gegen
  die ursprüngliche Historie geprüft. Wiederholungen erhalten dasselbe
  Ergebnis einschließlich ursprünglicher Frist; ein fremder Akteur oder
  gelöschter Datensatz kann nicht durch Replay übernommen werden.
- Der Router bleibt bis zur durchgängigen operativen Umschaltung unverändert.

### AP4 – Einsatzkarten-Schreibadapter

- Create/Edit/Move/Archivieren verwenden das vorhandene HTTP-Kartenformat
  innerhalb einer verifizierten Board-Transaktion. Die Eingabedaten werden
  in normalisierte SQL-Kommandos transformiert; Karten-ID, Nummernkreis,
  Ersteller, Statusdauer und Historie stammen ausschließlich aus Core.
- Änderungen übernehmen nur tatsächlich vorhandene bearbeitbare Felder.
  Revisionskonflikte, unvollständige Koordinatenpaare und ungültige
  Abschnittsbezüge werden abgelehnt. Unveränderte Änderungen erzeugen
  keine zusätzliche Revision.
- Die einzelne Ergebniskarte wird zusammen mit ihren Abschnittsbezügen
  und Ressourcen innerhalb derselben Transaktion projiziert, nicht durch
  einen nachfolgenden Lesezugriff aus dem möglicherweise gewechselten Scope.
- Fahrzeug-/Clone-Lebenszyklus, externe Import-/Wetterfolgen und die
  produktiven Router müssen beim gemeinsamen Core-Cutover noch angebunden
  werden.

### Core v13 – Operative Zusatzfahrzeuge, Ressourcen und Clones

- Die Herkunft eines Fahrzeugs (Config-Vorlage, operative Zusatzeinheit,
  geteilte Einheit) sowie die ursprüngliche Einheit werden im Arbeitsbereich
  gespeichert. Freigegebene Clones werden logisch stillgelegt statt gelöscht.
  Zuordnungs- und Positionshistorien bleiben bis zur Archivierung erhalten.
- Massenhafte Registrierung vorhandener Config-Vorlagen verwendet eine
  mengenbasierte Anweisung und bewahrt geänderte operative Verfügbarkeit.
  Änderungen an Labels/Mannschaftsstärke werden auditiert; entfernte
  Config-Vorlagen müssen beim endgültigen Cutover gesondert behandelt werden.
- Das API-kompatible Ressourcen-Lesemodell kombiniert zeitabhängige Gruppen-
  und Fahrzeugverfügbarkeit sowie GPS-vorrangige Positionsdaten.
  Befehlsadapter für Zusatzeinheiten, Verfügbarkeit und Positionsänderungen
  arbeiten unter der verifizierten Board-Sperre.
- Core v13; Config v29 und Geo v1 unverändert. Produktive Registrierungs-,
  GPS-, Gruppenalarm- und Router-Anbindung sowie Freigabe manueller
  Positionsüberschreibungen bei Zuweisungen bleiben ausständig.

### Core v14 – Meldestellenbefehle, Druck- und Journaladapter

- Die Datenbank hält eine zeitbegrenzte Bearbeitungssperre je unveränderlicher
  Meldungs-ID. Fremde Bearbeiter erhalten 423; Sperren verschiedener
  Arbeitsbereiche können nicht kollidieren. Ablauf und Freigabe werden mit
  der Meldungszeile serialisiert, ebenso erfolgreiche Drucknachweise.
- Änderungen prüfen die Revision, Druck- und Erledigtgrenze, Bestätigungsrechte
  sowie Rollenboards. Neue Maßnahmenaufgaben werden gemeinsam mit der
  Meldungsrevision gespeichert; ein Fehler rollt sämtliche Teilbefehle zurück.
- Einzeldrucke sperren die Inhaltsfelder ebenso wie Sammeldrucke. Bei
  ausgehenden externen Meldungen verlangt der Abschluss eine gültige
  Bestätigung; eine manuelle MS-Bestätigung und der Abschluss erhalten
  unabhängige Historienrevisionen. Ursprüngliche Identität, Direktkommunikation
  und Arbeitsbereich sind nicht über den Browser veränderbar.
- Die PDF-Ausgabe verwendet nur die persistierte, konkrete Revision.
  Renderfehler werden als erfolglose Druckversuche erfasst; Druckdateinamen
  sind reine Basenames. Geschäftsbuch und Meldungshistorie werden aus einem
  konsistenten SQL-Snapshot im bisherigen CSV-Format gebildet.
- Codex-P2: Wiederholungen einer Meldung aus einer vorhandenen Aufgabe
  werden unter dem Request-Key-Lock anhand der unveränderlichen
  ursprünglichen Nutzdaten und des Akteurs geprüft, bevor die aktuelle
  Aufgabe zum Anreichern geladen wird. Auch nach Verantwortungswechsel
  oder Löschung der Aufgabe bleibt die Wiederholung idempotent.
- Wiederverwendete Bestätigungsregeln bleiben auch im alten Router
  identisch. Core v14 ist vorbereitet und Restore prüft die neuen
  Tabellen/Felder; produktiver HTTP-/Druck-/Mailbox-/Worker-Cutover und
  Runtime-Grants folgen gemeinsam, ohne zusätzliche operative Spiegelung.

### Core v14 – Operativer Lebenszyklus und Szenariometadaten

- SQL-Szenariostatus und Szenario-Konfiguration werden im bisherigen HTTP-Format
  projiziert. Änderungen sperren den Singleton exklusiv, prüfen Arbeitsbereich
  und Startgeneration und werden als Szenario-Audit gespeichert.
- Meldungen halten ihren bei Anlage serverseitig erfassten Geschäftskontext
  auch nach einer Titeländerung. Bearbeitung oder Browser-Nutzdaten können
  den ursprünglichen Kontext nicht ersetzen.
- Der Initialsetup-/Stabsstart-Adapter verwendet stabile Auftrags-IDs und
  übernimmt Config-Fahrzeugvorlagen innerhalb der Archiv-/Core-Transaktion.
  Eine Wiederholung erzeugt weder ein neues Archiv noch neue Einheiten.
- Beim Endebefehl unter exklusiver Lebenszyklussperre werden die letzten
  noch unverarbeiteten SQL-ETB-Quellen vor dem ETB-Endeeintrag synchronisiert.
  Scheitert der Commit, bleiben Stab und ETB unverändert. Start-/Ende-Audits
  werden als Nr. 0 nur im Meldungsverlauf ausgegeben, ohne GZ-Verbrauch.
- Der Archivtest prüft nun auch den zusätzlichen Meldestellen-Drucknachweis.
  Die SQL-Adapter sind noch nicht als produktive Router verdrahtet; bestehende
  Dateiautorität bleibt bis zur vollständigen gemeinsamen Umschaltung bestehen.

### AP4 – Vollständige Zuweisungsbefehle und Ressourcenfolgen

- Einzel- und Sammelzuweisung sowie Freigabe verwenden dieselbe SQL-
  Boardtransaktion wie die Kartenänderung. Die Gruppe wird dabei aus
  aktuell registrierten Nicht-Clone-Einheiten gebildet. Explizit bestätigte
  Quellkarten werden vor der Änderung geprüft; eine fremde Zuordnung wird
  niemals stillschweigend entfernt.
- Bei tatsächlicher Zuweisungsänderung wird eine bestehende manuelle
  Fahrzeugposition durch einen neuen, auditierten Positions-Clear-Eintrag
  aufgehoben. GPS-Positionen und frühere manuelle Positionen bleiben
  unverändert erhalten. Auch Abschluss und Archivierung geben die
  entsprechenden Positionen transaktional frei.
- Gruppenalarme werden bei Zuweisung bzw. Einsatzabschluss innerhalb
  desselben Commits beendet, ohne die unabhängige Fahrzeugverfügbarkeit
  zu überschreiben. Batch-Verarbeitung statt Abfrage pro Einheit.
- Der Test der echten Core-Datenbank prüft Rollback von Positionen,
  Gruppenalarm und Zuordnung sowie die weiterhin begrenzte Abfragezahl.
  Die vorbereiteten Befehle müssen noch beim gemeinsamen HTTP-/Worker-
  Cutover eingebunden werden.

### AP4 – Core-Runtime-Rechte und HTTP-Integrationsstand

- Der Installer vergibt ausschließlich die für aktuelle operative Befehle
  benötigten Tabellenrechte erneut bei Installation und Update. Aktuelle
  Entitäten sind les-/änderbar; unveränderliche Einsatz-, Aufgaben-, Meldungs-,
  Druck-, Audit- und Positionshistorien sind nur les-/anfügbar.
- Bei Dateireferenzen ist die nachträgliche Änderung auf die Statusspalte
  beschränkt. Kein Runtime-Zugriff auf Schema-DDL, Eigentümerrechte,
  Identitätsmarker-Änderungen, TRUNCATE oder physisches Löschen dieser
  Historien. Der Chatbot erhält weiterhin kein direktes Core-Konto.
- PostgreSQL-Integration prüft mit dem tatsächlichen Runtime-Konto konsistente
  Projektionen, einen transaktionalen Kartenbefehl inklusive Rollback und
  verweigerte historische Änderungen. Die destruktive AP6-Rücksetzung
  benötigt noch eine explizite, abgesicherte Runtime-Ausführungsgrenze.
- Der gemeinsame HTTP-Router enthält Board/Ressourcen, Aufgaben, Meldestelle,
  Szenariobefehle, Aufgabenanhänge und den authentifizierten Fetcher-Eingang.
  Print- und Journalmodule unterstützen SQL als Quelle. Der produktive
  Router ist weiterhin nicht global umgeschaltet: Hintergrundschreiber,
  Mailbox-Verknüpfungen, Uploads, Simulation und weitere operative Leser
  müssen zuerst dieselbe Autorität verwenden. Keine JSON/SQL-Doppelhaltung.

### Core v15 – Eng begrenzter Initialsetup-Berechtigungsübergang

- Der Core-Runtime-Benutzer erhält weiterhin keine allgemeinen DELETE-Rechte
  auf Änderungs- oder Einsatzhistorien und keine Schreibrechte auf Archivbelege.
- Zwei vom Schema-Owner installierte und für PUBLIC gesperrte Funktionen
  nehmen bei inaktivem Stab und exakt passendem Scope die festen Archiv-Tabellensperren
  und führen die Löschung mit Beleg und neuem Normalarbeitsbereich durch.
- Die Anwendung prüft vor dem Löschen das veröffentlichte, gehashte ZIP;
  innerhalb der Datenbank werden die archivierten Zeilenanzahlen erneut verglichen.
  Stabsstart, ETB-Grenze und Ressourceninitialisierung bleiben im gleichen Commit.
- Die PostgreSQL-Integration führt den bestehenden Reset-/Rollback-/Replay-Test
  ausdrücklich unter der eingeschränkten Core-Runtime-Rolle aus.
- Config v29 und Geo v1 bleiben unverändert. Die gemeinsame HTTP-Runtime-
  Umschaltung ist erst nach Abschluss der verbleibenden operativen Pfade freizugeben.

### Core v17 – Fahrzeugstammdaten im SQL-Umschalttest

Die bestehende Config-Katalogverwaltung aktualisiert Fahrzeugvorlagen im
freigegebenen Arbeitsbereich unter Lifecycle- und Boardsperre. Die beim
Öffnen des Adminpanels gelieferte Arbeitsbereichs-ID und Startgeneration
werden beim Speichern geprüft. Die Config-Revision bleibt zusätzlich
obligatorisch. Einheiten mit Zuweisungshistorie, Klonen, gesetzter
Nichtverfügbarkeit oder aktiver Positionsüberschreibung bleiben geschützt.
Entfernbare Vorlagen werden in Core historienerhaltend stillgelegt und
verschwinden aus der operativen Auswahl. Im beendeten Arbeitsbereich
bleibt die operative Historie unverändert; die Config bleibt editierbar.
Bei einem Neustart bzw. einer Config-Änderung wird der aktuelle Core-Bestand
vor weiteren abhängigen HTTP-Befehlen mit Config abgeglichen. Die
Config- und Core-Transaktionen sind getrennt; eine nach dem Config-Commit
fehlgeschlagene Core-Aktualisierung wird nicht als erfolgreicher
operativer Abgleich behandelt. Der globale Produktiv-Cutover ist weiterhin
offen.

### AP6 – Dateien und Paketstand im Core-Modus

Der bestehende Datei-Worker erhält ausschließlich den authentifizierten
Core-Statuskanal. Er benötigt keine Runtime-DB-Zugangsdaten und keine
Board-/Protokoll-Dateisperren mehr. Im SQL-Modus werden alte operative
JSON-/CSV-Dateien und alte Aufgaben-/Einsatzanhänge weder gesichert noch
zurückgespielt. Nutzerdateien außerhalb dieser fest definierten Pfade
bleiben unberührt. Unveränderliche SQL-Nutzdaten und die durch
Initialsetup-Belege referenzierten Core-Archive bleiben dagegen im
Dateiarchiv enthalten und dürfen bei einem Datei-Restore nicht mit
abweichenden Bytes überschrieben werden.

Ein bestätigtes Paket-Wartungsfenster hält den zuvor verifizierten
inaktiven Core-Status bis zum Schließen und Wiederöffnen der Pools.
Bei einer unsicheren Datenbank-Rücksicherung wird dieser Status verworfen.
Die Paketprüfung vergleicht sämtliche referenzierten Nutzdaten und
Initialsetup-Archive mit den tatsächlich gestagten Dateien, bevor das
Paket veröffentlicht wird. Die getrennte Core-DB-Rücksicherung prüft
auch die historischen Archivbelege. Unabhängige DB-Dumps bleiben
Einzelstände; ein Systempaket bleibt ein bestätigtes Wartungsfenster,
keine DB-übergreifende Transaktion.


### AP4 – Regulärer SQL-Serverstart (Core v17, Config v30)

Der gemeinsame Core-Domain-Router ist im normalen Serverstart aktiviert.
Die unabhängigen Config-, Admin-, Mailbox- und Zeitplanpfade bleiben
verfügbar. Fehlende DB-Verbindungen führen nicht zum Rückfall auf
operative JSON-Dateien. Auch die isolierte Funktionstest-Fixture verwendet den SQL-Core; der historische Runtime-Schalter ist entfernt.

Die manuelle Archivierung erfolgt über den authentifizierten Admin-POST
mit erwartetem Arbeitsbereich und Startgeneration und ist nur bei
inaktivem Stab zulässig. Der veröffentlichte ZIP-Inhalt und seine referenzierten
Dateien werden geprüft; der SQL-Auditbeleg verweist auf SHA-256 und Größe.
Der alte mutierende GET-Download ist nicht verfügbar. Der Paket- und
Core-Restore prüft auch manuelle Archivbelege. Historische Aussagen über
einen noch offenen Router-Cutover beschreiben den damaligen Stand.

### Core v18 – Dauerhafte manuelle Archivaufträge

Manuelle Archivierung im inaktiven Arbeitsbereich benötigt den geladenen
Scope sowie die UUID im Header `X-EINFO-Archive-Request`. Die SQL-Tabelle
`manual_archive_history` speichert Arbeitsbereich, Startgeneration, Akteur,
ZIP-Größe, SHA-256 und Zeilenzahlen. Runtime-Rollen dürfen Belege lesen und
anlegen, aber weder ändern noch löschen. Ein identischer Auftrag wird auch
nach Initialsetup als verifizierter Beleg zurückgegeben; abweichender
Scope/Akteur führt zu HTTP 409. Fehlende oder beschädigte Archive werden
bei Wiederholung und Download abgewiesen. Systempakete und Restore
prüfen diese dauerhaft referenzierten Archive unabhängig vom operativen Audit.
Core v18 ist erforderlich; Config v30 und Geo v1 bleiben unverändert.

### KI-Rückmeldungen (Core v27 / Config v40)
`ai_memory.feedback` bleibt beim Initialsetup erhalten und wird im Core-Dump gesichert. Der Worker greift ausschließlich über den authentifizierten Hauptserver zu. Historische Erfahrungen werden nur bei aktivierter Config-Freigabe, übereinstimmendem Einsatztyp und innerhalb von 180 Tagen bereitgestellt.

### Geo-KI-Wissen (Geo v3)
`einfo_local.ai_knowledge` und `einfo_local.ai_knowledge_receipts` enthalten lokale, bestätigte Ortsinformationen. Die Hauptserver-Rolle besitzt SELECT und ausschließlich eine feste Schreibfunktion, der Chatbot SELECT auf die Einträge und weiterhin die bestehende kontrollierte Web-Orte-Funktion. Keine Änderungen im Importschema. Geo und Core sind getrennte Transaktionen; bei einer bestätigten Chat-Aktion wird der Geo-Beleg atomar mit der Änderung geschrieben und bei einer Wiederholung mit derselben Vorschlags-ID wiederverwendet. Ein vollständiger manueller Geo-Dump sichert beide Tabellen.

### Einsatzbezogene Gespräche (Core v28)
`ai_memory.conversations` speichert abgeschlossene Frage-/Antwort-Paare pro Einsatz, Rolle, Benutzer und Chat-ID. Jeder Beitrag erzeugt im gleichen Commit einen unveränderlichen Eintrag des Typs ai_conversation im operativen Audit. Initialsetup archiviert die Audits und löscht die aktuellen Beiträge über die Szenario-Fremdschlüssel. Das Gedächtnis wird nicht automatisch mit Gesprächsinhalten angereichert. Rollenwissen wird gebündelt gelesen und getrennt pro Stabsfunktion modelliert; Benutzerwissen nur bei authentifizierter persönlicher Frage.

### KI-Berechtigungsmatrix und Ausführung (Core v28 / Config v40 / Geo v3)

| Datenbank | Chatbot-Zugriff | Kontrollierter Hauptserver-Zugriff |
| --- | --- | --- |
| Core | Kein SQL-Login; berechtigungsgeprüfte API für Laufzeitdaten, Gedächtnis und Aktionen | Bestehende fachliche Repositories/Transaktionen, Audit und Geschäftsnummern |
| Config | Ausschließlich freigegebene SELECT-Views | Nur Hauptserver und berechtigte Administration ändern Konfiguration |
| Geo | SELECT auf Importdaten und lokale Tabellen; kontrollierte Bestätigung lokaler Web-Orte | Lokales KI-Wissen über feste Schreibfunktion mit Revision und idempotentem Beleg; keine Änderung importierter Referenzdaten |

Die Aktionsfreigabe besteht aus globaler Aktivierung, Rollenfreigabe je Aktion,
der vorhandenen fachlichen Berechtigung und der Sperr-/Arbeitsbereichsprüfung.
Die Vorschlags-ID ist einmalig; Ausführung erst nach Bestätigung und erneuter
Prüfung. Gleichzeitige Wiederholungen liefern das vorhandene Ergebnis.
Die Sicherungsintegration prüft dauerhafte Core-Wissenseinträge und Feedback
auch im reduzierten internen Dump sowie lokales Geo-Wissen im vollständigen
Geo-Dump. Ein teilweises Web-Orte-Backup ersetzt keinen vollständigen Geo-Dump.
