# EINFO3 Drei-Datenbank-Umstellung – Entwicklungsstand (AP 1–2, AP 3 offen)

Basis: `0c62ded4cad04f9316200cc9f8164a057377167d` (main, PR #939).
Dieser Branch ist **kein installationsfähiger Umstellungsstand und nicht zur
Zusammenführung freigegeben**. Die SQL-Verbraucher werden bereits auf die neuen DB-Verbindungen umgestellt;
Installer und Importer sind auf dem Entwicklungsbranch angeschlossen; Backup/Restore und die vollständige Installationsabnahme stehen aus. Dieser
Branch darf daher nicht installiert oder zusammengeführt werden. Es wird keine Altdatenmigration durchgeführt.

## Implementiert

- Explizite Ziele, feste Datenbanknamen, separate Runtime-Credentials,
  installationsgebundene Datenbankidentität, begrenzte Poolgrößen und
  Transaktionen in `server/db/registry.mjs`.
- Transaktionale Schema-Versionierung mit Advisory Lock und Ablehnung
  fremder/nichtleerer unmarkierter Datenbanken in `server/db/schema.mjs`.
- Erster DDL-/Seed-Stand für bereits vorhandene SQL-Fachmodule in
  `server/db/migrations/` (noch nicht alle operativen Tabellen).
- Explizite minimale Runtime-Grants in `server/db/permissions.mjs`.
  Schema-Owner, Rollenprovisionierung und Installer-Anbindung folgen.
- Unit-Tests in `server/test/database{Registry,Schema,Migrations}.test.mjs`.
  15 erfolgreich. Real-PG-Integrationstest vorbereitet; in der lokalen
  Umgebung sind weder PostgreSQL noch PostgreSQL-Clienttools vorhanden.
  CI-Nachweis ausständig.

## Zweiter Entwicklungsstand

- Server: Kontakte und Kontaktoptionen sowie Keywords/ETB-Regeln über Config;
  ETB und Kandidaten über Core; Hydro, Wetter, Pegel, PostGIS und bestätigte
  Web-Orte über Geo. Keine Tabellenanlage mehr in diesen Laufzeitpfaden.
- ETB: Szenario allein reicht nicht. Persistierter Stabsstatus, Startmarker,
  Lifecycle-Eintrag und Generation müssen zusammenpassen; eine Endmarke
  sperrt auch bei fehlgeschlagener Dateiaktualisierung. Manuelles Anlegen,
  Bearbeiten, Anhangsschreiben, Automatik und Vorschlagsentscheidung sind
  abgesichert. Lesen/Export bleiben möglich.
- Chatbot: eigene Config-/Geo-Registry, Config-Zugriff ohne Geo-Verbindung;
  explizite Rollen und gefilterte Child-Umgebung. Keine Core- oder
  Restore-Credentials für KI-Unterprozesse. Laufzeitoptionen noch dateibasiert.
- Zentralisierte Pool-Wartung, Geo-Admin-Abfragen nur lesend und begrenzt.
- 47 lokale Tests erfolgreich (inklusive sieben negativer ETB-Zustände).
  Kein Echt-PostgreSQL-, Browser-/End-to-End- oder Lastnachweis.
- Offen: vollständige Installer-Provisionierung (inkl. Chatbot-Rollen),
  Geo-Importrollen und Zielprüfung, Admin-Bootstrap/Readiness, vollständige
  Seed-Matrix, getrenntes Backup/Restore und dessen Integrations-/Lasttests.
  Alte Backup- und E2E-Konfigurationen sind noch nicht angepasst.
- Installer-Orchestrierung als Modul `server/db/provision.mjs`: Cluster-Lock,
  PostgreSQL >= 15, keine automatische Alt-/Teilinstallation, getrennte
  Runtime-/Chatbot-/Importer-Konten, SCRAM, Schema und Grants.
  Fullinstall/deploy-Integration und root-geschützte Bootstrap-Datei folgen.
  Fünf weitere negative Installer-Tests erfolgreich; der Real-PG-Test nutzt
  denselben Orchestrierungseinstieg. Temporärer WIP-CI-Workflow nur für
  diesen Entwicklungsbranch, vor PR A entfernen.
- Echt-PG-CI auf Basiscommit fe17a87: erfolgreich (PostgreSQL 16 / PostGIS).
- Geo-Import-Shell-/SQL-Einstiege auf feste Importer-Rolle und Installations-ID
  begrenzt; kein DDL für lokale Web-Orte mehr in der Importpipeline.
  Negativtest der Zielprüfung erfolgreich. Fullinstall/deploy-Aufrufer und
  Geo-Import mit tatsächlichem PBF/GDAL bleiben ausständig.

## Installer und Deployment (neuer Zwischenstand)

- `script/fullinstall.sh` installiert PostGIS auch ohne OSM/Hydro, initialisiert
  die drei Pflichtdatenbanken vor Service-Start und übergibt dem Server ausschließlich
  `/etc/einfo/database/runtime.env`. Keine Zugangsdaten in `postgis.json`.
- `script/databaseSetup.sh` nutzt den lokalen PostgreSQL-OS-Account per Peer,
  eine geschützte kleine Installer-Staging-Kopie (auch bei privaten Home-Verzeichnissen),
  Installations-Lock und atomar publizierte Root-Dateien mit Modus 0600.
  `bootstrap.json` ist kanonisch; `runtime.env` und `import.env` sind getrennte Projektionen.
- `--nur-hydro` und Geo-Rebuild verwenden nur die Importer-Rolle und prüfen
  die Geo-Identität. Keine Passwörter als Kommandoargumente.
- `script/deploy.sh` verweigert einen fehlenden Bootstrap und verwendet denselben
  Schema-/Seed-Einstieg im Upgrade-Modus (keine Neuinstallation).
- Der alte Ein-DB-Restore-Operator wird in diesem WIP nicht aktiviert. AP3 muss
  die manuelle Rücksicherung für die drei Ziele neu anschließen.
- Lokale Tests: 56 erfolgreich, 1 Real-PG-Test lokal übersprungen; die WIP-CI
  enthält zusätzlich eine isolierte lokale PostgreSQL-/PostGIS-Installation
  mit dem tatsächlichen Root-Installer-Adapter. Gesamtes Fullinstall inklusive
  OSM-/Hydro-Download, vollständige Seeds, Admin-Status und Backup/Restore bleiben offen.
- Vorheriger Real-PG-CI-Lauf b06b6e4: erfolgreich.

## Bootstrap-Vertrag (Entwicklung, noch kein produktiver Installer)

Die Umstellung verwendet `EINFO_DB_INSTALLATION_ID` (UUID), `EINFO_DB_HOST`,
`EINFO_DB_PORT`, `EINFO_DB_SSL_MODE` (disabled/verify-full) sowie je
`CORE|CONFIG|GEO` den Präfix `EINFO_DB_<ROLLE>_` mit `USER`, `PASSWORD`,
optional `POOL_MAX`, `STATEMENT_TIMEOUT_MS`.
Für den vom Server gestarteten Chatbot sind separate EINFO_DB_CHATBOT_GEO_*
und EINFO_DB_CHATBOT_CONFIG_* Credentials vorzusehen; Config nur lesend.
Namen der DBs sind fest. Die Werte werden ausschließlich in einem
geschützten externen Service-Bootstrap gespeichert; keine produktiven
Credentials im Repository oder in Backups/Logs. Kein Rückfall auf
`PGDATABASE` oder `postgis.json` in der neuen Registry.

## Zuordnung der aktuellen SQL-Leser/-Schreiber

| Heute | Ziel | Anschlussarbeit |
|---|---|---|
| contactsDb.js / contacts.js / contactsTransfer.js | Config | Pool und DDL aus Requests entfernen, Audit transaktional |
| withEinfoDbClient in server.js, protocol.js, journalDownloads.js | Core | ETB-Verbindung entkoppeln; ETB/Lifecycle- und Kandidaten-Schreibsperre |
| einfo_etb_rules in einsatztagebuch.mjs | Config | Regelversion und Snapshot im Core, keine Cross-DB-Transaktion |
| postgisKeywordsStore.js, adminPostgis.js, chatbot/server/geo/postgis_geo.js | Config | Schlüsselwortabfragen auf eigene Config-Verbindung |
| postgisClient.js, hydroCatchments.js, weather/weatherAreas.js, pegel/pegelAreas.js | Geo | gemeinsame Registry, Geo-Laufzeitoptionen getrennt |
| chatbot/server/geo/local_places.js und postgis_geo.js | Geo | geprüfte Geo-Verbindung; eigene Grant-Policy je Worker |
| feldkirchen-adressen/postgis_pipeline | Geo | Default, Import-Rolle, Zielschutz, Web-Orte erhalten |
| manualDatabaseBackup.js, postgresRestoreSwap.js, adminBackupRoutes.js, BackupPanel.jsx | Core/Config/Geo | Allowlist, Restore-Marker, typgeprüfte Staging-DB, getrennte Jobs |
| postgresRestoreMaintenance.js | alle | alle Pools einschließlich Worker drain; Caches/Sessions invalidieren |
| script/fullinstall.sh, deploy.sh, backup.sh, checkRestoreOperator.mjs | alle | sicherer Bootstrap, Provisionierung, Upgrade, verifizierbare Backups |

## Erste geprüfte Seed-Bestände

| Quelle (Basiscommit) | Ziel | Zeilen |
|---|---|---:|
| server/data/conf/vehicles.json | config.unit_templates | 62 |
| server/data/conf/types.json | config.incident_types | 6 |
| server/data/initial/User_roles.json | config.roles + role_app_permissions | 6 Rollen |
| server/data/conf/group_locations.json | config.group_locations | 4 |
| postgisKeywordsStore.js | config.einfo_chatbot_config | 2 |
| etbAutomation.mjs DEFAULT_ETB_RULES | config.einfo_etb_rules | 1 Regelwerk |

Die SQL-Seed-Daten sind versioniert und werden nur bei der ersten
Schema-Version eingespielt, nicht bei erneutem Aufruf.
Alte Dateien sind erst bei tatsächlicher Umstellung aller Verbraucher
nach AP 7 zu entfernen.
Besondere Prüfung notwendig: Die aktuelle mail-schedule.json enthält
aktivierte Beispiel-/Testsendungen. Diese dürfen bei einer Neuinstallation
nicht ohne individuelle Aktivierung bzw. Zugangseinstellungen versendet
werden. Verschlüsselte User-/Master-/Fetcher-Dateien nicht als Seed
übernehmen. Modul-Defaults, Mailregeln, weitere Stammdaten sowie
vollständiger Seed-Quell-/Zielvergleich noch ausständig.

## Weitere Persistenzgruppen

| Quelle | Ziel / Arbeit |
|---|---|
| scenario_config.json, stab_status.json, lifecycle-/start-marker | Core: Status/Generation und ETB-Schreibprüfung atomar |
| board.json, list_filtered.json, group-alerted/availability, vehicles_gps.json | Core: Einsatzstellen, Abschnitte, Disposition/Import/GPS |
| protocol.json, protocol.csv | Core: Meldungen + vollständige History, Geschäftsbuch-/CSV-/XLSX-Export |
| Aufg_board_*.json, Aufg_log_*.csv | Core: Aufgaben + Historie, direkte und KI-Schreiber |
| Lage_log.csv, Einsatz_upload_log.csv | Core: Lage-/Importhistorie |
| contacts_audit.csv, technische Audit-Ereignisse | Config: Kontakte-/Systemaudit |
| User_*.json/.enc.json, roles.json, Rollen-/Modulrechte | Config: Auth/Rollen; geschützter Master-Key extern |
| conf/*.json, Modul-Defaults, Druck-/Mail-/Pegel-/Wetter-/KI-Einstellungen | Config: validierte modulbezogene Einstellungen und strukturierte Stammdaten |
| Mailbox-/Dateiindizes, Upload-Referenzen | Core (einsatzbezogen) bzw. Config (allgemein), Payload-Dateien versioniert auf FS |
| Exporte, Diagnose-Logs, Binärdateien, Cache, KI-Wissensdateien | Dateisystem; Exporte regenerierbar, kein autoritatives Fachjournal in CSV |

Diese Liste ist eine Gruppen-Zuordnung, noch keine abschließende Erhebung
aller indirekten Referenzen, Runtime-Dateipfade und Verbraucher.
Die nachstehenden aus dem aktuellen Code ermittelten Dateien dienen als
Ausgangspunkt für die vollständige Referenz-/Löschmatrix.

## Offene Abnahmepunkte

1. Vollständige Erhebung und Zuordnung aller Leser/Schreiber/Seeds.
2. Sicherer Installer mit separaten Rollen und drei vollständigen
   Schemata, alle SQL-Verbraucher einschließlich WMS/Worker/Chatbot,
   ETB-Gates, Import-/Deployment-Schutz.
3. Admin, Backup/Restore je Ziel, unabhängige Zeitpläne, Geo ausschließlich
   manuell, lastabhängige Backup-Drosselung und Recovery.
4. Abnahme AP 1–3; erst danach PR A (kein Dokumentations-/Teil-PR).
5. AP 4–7 gemäß hochgeladener Arbeitsanweisung, vollständige Umstellung
   der Dateipersistenz, Initialsetup/Archivierung, Repo-Bereinigung.
6. CI und Codex-Review auf aktuellem Head; Korrekturschleife, kein
   selbstständiger Merge.

### Aktuelle direkte Referenzen: Core-Dateien, Journale und Lifecycle

- `chatbot/server/disaster_context.js`
- `chatbot/server/einfo_io.js`
- `chatbot/server/field_mapper.js`
- `chatbot/server/rag/geo_scope.js`
- `chatbot/server/sim_loop.js`
- `chatbot/server/simulation_helpers.js`
- `chatbot/server/situation_analyzer.js`
- `chatbot/server/suggestion_filter.js`
- `chatbot/test/aufgaben_board_io.test.js`
- `e2e/support/helpers.mjs`
- `e2e/support/journal-integrity.mjs`
- `e2e/support/performance-fixture.mjs`
- `e2e/support/start-server-safety.test.mjs`
- `e2e/support/start-server.mjs`
- `e2e/tests/01-protokolle-alle-stellen.spec.mjs`
- `e2e/tests/03c-testlauf-auswertung.spec.mjs`
- `e2e/tests/07-protokoll-integritaet.spec.mjs`
- `e2e/tests/08-realistic-load.spec.mjs`
- `e2e/tests/09-journal-downloads.spec.mjs`
- `e2e/tests/10-journal-integrity.spec.mjs`
- `e2e/tools/build-testlauf-fixture.mjs`
- `script/backup.sh`
- `server/auditLog.mjs`
- `server/chatbot_worker.js`
- `server/ffRunner.js`
- `server/index.mjs`
- `server/printRoutes.js`
- `server/routes/admin_filtering.js`
- `server/routes/aufgabenFilesRoutes.js`
- `server/routes/aufgabenRoutes.js`
- `server/routes/contacts.js`
- `server/routes/incidentUploadsRoutes.js`
- `server/routes/protocol.js`
- `server/routes/protocolMarkDone.mjs`
- `server/server.js`
- `server/services/backupService.js`
- `server/services/lagekarteStart.js`
- `server/services/mailboxService.js`
- `server/services/weather/weatherIncidents.js`
- `server/services/weather/weatherService.js`
- `server/test/atomicFile.test.mjs`
- `server/test/backupService.test.mjs`
- `server/test/boardRead.test.mjs`
- `server/test/boardTransaction.test.mjs`
- `server/test/consolidatedRemaining.test.mjs`
- `server/test/einsatztagebuch.test.mjs`
- `server/test/etbAutomation.test.mjs`
- `server/test/filesService.test.mjs`
- `server/test/initialSetupArchive.test.mjs`
- `server/test/journalCoverage.test.mjs`
- `server/test/journalDownloads.test.mjs`
- `server/test/journalIntegrity.test.mjs`
- `server/test/lagekarte/markerHover.test.mjs`
- `server/test/lagekarteStart.test.mjs`
- `server/test/mailboxService.test.mjs`
- `server/test/protocolCsvRewrite.test.mjs`
- `server/test/protocolNr.test.mjs`
- `server/test/stabStartTransition.test.mjs`
- `server/test/taskBoardFormat.test.mjs`
- `server/test/versionedJson.test.mjs`
- `server/test/weather_incidents.test.mjs`
- `server/utils/atomicFile.mjs`
- `server/utils/boardTransaction.mjs`
- `server/utils/einsatztagebuch.mjs`
- `server/utils/etbAutomation.mjs`
- `server/utils/generateFeldkirchenSvg.mjs`
- `server/utils/geschaeftsbuch.mjs`
- `server/utils/initialsetup.mjs`
- `server/utils/journalDownloads.mjs`
- `server/utils/linePrinter.mjs`
- `server/utils/protocolCsv.mjs`
- `server/utils/scenarioLifecycle.mjs`
- `server/utils/stabStatus.mjs`
- `server/utils/tasksService.mjs`
- `server/utils/wmsBoardFeatures.mjs`
- `server/wms-board-lite.mjs`
- `server/wms-board.mjs`

### Weitere Dateizugriffskandidaten (Prüfung ihrer Quellen/Ziele ausständig)

- `chatbot/prepare_addresses_for_rag.js`
- `chatbot/server/audit_trail.js`
- `chatbot/server/config.js`
- `chatbot/server/disaster_context.js`
- `chatbot/server/einfo_io.js`
- `chatbot/server/experimental_szenariopack/api/sim_loop_szenariopack.js`
- `chatbot/server/experimental_szenariopack/config/config_loader.js`
- `chatbot/server/experimental_szenariopack/engine/loader.js`
- `chatbot/server/filtering_engine.js`
- `chatbot/server/geo/postgis_geo.js`
- `chatbot/server/index.js`
- `chatbot/server/llm_feedback.js`
- `chatbot/server/logger.js`
- `chatbot/server/memory_manager.js`
- `chatbot/server/pegel/pegel_context.js`
- `chatbot/server/prompts.js`
- `chatbot/server/rag/geo_scope.js`
- `chatbot/server/rag/geo_search.js`
- `chatbot/server/rag/index_builder.js`
- `chatbot/server/rag/rag_vector.js`
- `chatbot/server/roles_sync.js`
- `chatbot/server/sim_loop.js`
- `chatbot/server/simulation_helpers.js`
- `chatbot/server/situation_analyzer.js`
- `chatbot/server/suggestion_filter.js`
- `chatbot/server/template_manager.js`
- `chatbot/server/test_integration.js`
- `chatbot/server/test_jsonl_ingest.js`
- `chatbot/server/weather/weather_context.js`
- `chatbot/server/web/web_config.js`
- `chatbot/server/web/web_knowledge.js`
- `server/User_store.mjs`
- `server/assetProxy.mjs`
- `server/audioFileService.js`
- `server/auditLog.mjs`
- `server/chatbotRunner.js`
- `server/chatbot_worker.js`
- `server/db/migrations.mjs`
- `server/fetch-ca.mjs`
- `server/index.mjs`
- `server/printRoutes.js`
- `server/routes/adminPostgis.js`
- `server/routes/admin_filtering.js`
- `server/routes/aufgabenRoutes.js`
- `server/routes/incidentUploadsRoutes.js`
- `server/routes/mailboxRoutes.js`
- `server/routes/protocol.js`
- `server/routes/protocolMarkDone.mjs`
- `server/routes/textInputRoutes.js`
- `server/routes/thesaurus.js`
- `server/routes/ui_theme.js`
- `server/routes/userAdminMaintenanceRoutes.js`
- `server/routes/userRoles.js`
- `server/scripts/checkRestoreOperator.mjs`
- `server/scripts/test_weather_incident_triggers_svg.js`
- `server/server.js`
- `server/services/assetProxyConfigStore.js`
- `server/services/backupService.js`
- `server/services/filesService.js`
- `server/services/lagekarteStart.js`
- `server/services/mailConfigStore.js`
- `server/services/mailboxService.js`
- `server/services/manualDatabaseBackup.js`
- `server/services/pegel/pegelConfig.js`
- `server/services/pegel/pegelService.js`
- `server/services/postgisConfigStore.js`
- `server/services/postgisLogger.js`
- `server/services/postgresRestoreJournal.js`
- `server/services/postgresRestoreSwap.js`
- `server/services/weather/weatherConfig.js`
- `server/services/weather/weatherIncidents.js`
- `server/services/weather/weatherService.js`
- `server/tileProxy.mjs`
- `server/utils/apiSchedule.mjs`
- `server/utils/atomicFile.mjs`
- `server/utils/aufgabenLog.mjs`
- `server/utils/boardRead.mjs`
- `server/utils/boardTransaction.mjs`
- `server/utils/einsatztagebuch.mjs`
- `server/utils/etbAutomation.mjs`
- `server/utils/fileMutex.mjs`
- `server/utils/generateFeldkirchenSvg.mjs`
- `server/utils/geschaeftsbuch.mjs`
- `server/utils/initialsetup.mjs`
- `server/utils/journalDownloads.mjs`
- `server/utils/linePrinter.mjs`
- `server/utils/mailEvaluator.mjs`
- `server/utils/mailLogger.mjs`
- `server/utils/mailSchedule.mjs`
- `server/utils/printCopiesConfig.mjs`
- `server/utils/protocolCsv.mjs`
- `server/utils/stabStartTransition.mjs`
- `server/utils/stabStatus.mjs`
- `server/utils/taskBoardFile.mjs`
- `server/utils/tasksService.mjs`
- `server/utils/technicalLogger.mjs`
- `server/utils/versionedJson.mjs`
- `server/utils/weatherWarning.mjs`
- `server/utils/wmsBoardFeatures.mjs`
- `server/utils/wmsLogger.mjs`
- `server/whisperService.js`
- `server/wms-board-lite.mjs`
