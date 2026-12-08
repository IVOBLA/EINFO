# Vollständige manuelle PostgreSQL-Rücksicherung

## Admin-Bedienung
Unter Sicherung → PostgreSQL die konfigurierte Datenbank manuell als Custom-Dump herunterladen. Die internen und externen SQL-Systempaket-Zeitpläne können separat im Adminpanel konfiguriert werden. Keine automatische Sicherung unmittelbar vor einem Restore; laufende Sicherungen und Transfers werden bei aktiver oder nicht verifizierbarer Stabsarbeit verschoben bzw. abgebrochen. Nur einen selbst erstellten und vertrauenswürdigen EINFO-Dump verwenden: ein Dump kann ausführbaren SQL-Code enthalten. PGDMP-Signatur und Inhaltsverzeichnis sind Formatprüfungen, keine Vertrauensprüfung.

Für die Rücksicherung den Dump auswählen, Herkunft bestätigen und den angezeigten aktiven Datenbanknamen eingeben. Sämtliche bisherigen Daten und Objekte der Zieldatenbank werden ersetzt. EINFO geht in Wartung. Die API nutzt dieselbe konfigurierte DB, nicht einen Client-Zielparameter als Verbindungsquelle. Das bisherige EINFO_DB_RESTORE_TARGET wird ignoriert und kann entfernt werden. In der UI auf bestätigten Erfolg warten; nach Unterbrechung nicht blind wiederholen.

**Core und Config:** Die zugehörigen unveränderlichen Dateien müssen vor dem Datenbank-Restore vorhanden sein. EINFO prüft sämtliche veröffentlichten bzw. gepinnten operativen Dateireferenzen und zentralen Dateimetadaten aus der isoliert wiederhergestellten DB anhand von Dateigröße und SHA-256. Bei fehlenden, beschädigten oder unsicheren Pfaden wird die ursprüngliche DB unverändert wieder freigegeben. Zuerst die passende Dateisicherung bereitstellen und danach den Datenbank-Restore wiederholen. Dieser Schutz ist keine gemeinsame Sicherung von DB und Dateiinhalten.

**Archiv-ZIP aus „Archive“:** Auf einem bereits eingerichteten, kompatiblen Ersatzsystem bei inaktivem Stab das ZIP entpacken und die SHA-256-Werte der enthaltenen Dateien mit `archiv-info.json` abgleichen. Unter Admin → Sicherung & Wartung → „Rücksicherung von diesem PC“ zuerst `files.tar.gz` auswählen und „Datei hochladen und wiederherstellen“ ausführen. Erst danach unter „Gesamte DB rücksichern“ `einfo_core.dump` und `einfo_config.dump` jeweils mit dem passenden Ziel Core bzw. Config rücksichern. Nach Bedarf neu anmelden. Keine automatische Vor-Sicherung; vorhandene identische unveränderliche Dateiobjekte werden übersprungen, abweichende abgelehnt. Das Einsatzarchiv ersetzt kein vollständiges Recovery-Vollpaket inkl. Geo und Bootstrap auf einem leeren Server.

## Deployment und Rechte
* pg_dump, pg_restore und psql müssen dieselbe Major-Version wie der PostgreSQL-Server haben. EINFO_PG_BIN_DIR optional auf das passende Bin-Verzeichnis setzen. EINFO_DB_RESTORE_MAX_BYTES begrenzt das Uploadvolumen (Standard 20 GiB).
* Ausreichend freier Platz für den Dump, das vorübergehend expandierte SQL und eine zweite DB (einschließlich Indexaufbau). Keine automatische Rechteänderung.
* Der Restore-Operator benötigt Eigentümerrechte der Ziel-DB, CONNECT auf DB postgres und vorhandenes CREATEDB sowie Rechte, um die im Dump enthaltenen Objekte, Eigentümer, ACLs und Erweiterungen wiederherstellen zu können. Extensions müssen auf dem Server installiert sein. Der normale EINFO-Login wird **nicht** erhöht. Die Standardinstallation nutzt den lokalen, socket-aktivierten Worker mit PostgreSQL-Peer-Authentifizierung. Optional konfigurierte bereits autorisierte Restore-Operatoren liegen nur im geschützten Worker-Environment, niemals im Webserver. Host, Port und Zielname bleiben aus der EINFO-Konfiguration, die Ziel-DB behält ihren bisherigen Eigentümer. Kein Benutzername/Passwort aus dem Browser; kein automatisches GRANT oder Rollenänderung. Nicht unterstützte Eigenschaften (z.B. explizite DB-ACL, nicht reproduzierbare DB-spezifische Rollen-Einstellungen, DB-Kommentare, Replikationsslots/Subscriptions, abweichende nicht reproduzierbare Locale) werden vor dem Wechsel abgelehnt. DB-OID ändert sich. Datenbanklokale Einstellungen, die eine Erweiterung bei der Installation selbst erzeugt (z.B. PostGIS), werden akzeptiert, wenn sie bei Wiederholung reproduzierbar sind; andere bestehende DB-Einstellungen führen bei Abweichung zum sicheren Abbruch. Clusterweite Rollen, Tablespaces und PostgreSQL-Konfiguration werden nicht aus einem Custom-Dump wiederhergestellt.
* Fetcher, Chatbot, externe Dienste und externe Schreiber stoppen. Mehrere EINFO-Instanzen am gleichen Ziel sind nicht für den parallelen Betrieb während Restore vorgesehen. EINFO beendet keine fremde DB-Sitzung. Ein Administrator mit Clusterrechten darf während der Operation keine Datenbank-DDL oder Konfigurationsänderung vornehmen.
* Reverse Proxy: `script/deploy.sh` richtet auch bei regulären Updates im ausgewählten EINFO-vHost die exakte Location `/api/admin/backup/database/restore` ein (Standard 20 GiB, Streaming ohne nginx-Request-Pufferung, 300 s Client-/Send-Idle-Timeout und 14400 s Read-Idle-Timeout). Das allgemeine Uploadlimit bleibt unverändert. Der Upstream wird aus `location /` übernommen. Bei abweichendem `EINFO_DB_RESTORE_MAX_BYTES` ist `NGINX_DB_RESTORE_MAX_BYTES` in deploy.conf entsprechend anzupassen. Bei nicht eindeutig konfigurierten vHosts oder zusätzlichen API-Locations warnt das Skript und ändert die Konfiguration nicht blind. Für separate Reverse-Proxys/Gateways muss der Betreiber dieselben Limits einstellen. Bei fehlgeschlagenem nginx-Test/Reload wird die vorherige Konfiguration wiederhergestellt. Jeder PostgreSQL-Prozess ist auf eine Stunde begrenzt; `EINFO_HTTP_REQUEST_TIMEOUT_MS` begrenzt zusätzlich den Upload.

### Ubuntu Fullsetup: separaten Restore-Operator einrichten

Das Fullsetup und reguläre Updates installieren den lokalen Restore-Worker automatisch. Er wird über einen Unix-Socket mit Zugriff nur für root und die Anwendungsgruppe gestartet. Der Worker läuft als PostgreSQL-Systembenutzer mit Peer-Authentifizierung, ohne dauerhaftes Superuser-Kennwort. Seine Codekopie ist root-verwaltet; das Anwendungsverzeichnis wird nicht privilegiert ausgeführt.

- Im Adminpanel unter **Sicherung → PostgreSQL** direkt Core, Config, Geo oder das System-/Vollpaket wählen. Keine manuelle Freigabe, keine SSH-Anmeldung, keine Rollen- oder ENV-Einrichtung für die Standardinstallation.
- Der Worker akzeptiert ausschließlich feste logische Rollen, Custom-Dump-Bytes und exakte Wiederaufnahmeinformationen. SQL- und Dateipfadparameter sind nicht Teil der Schnittstelle. Vor jeder Mutation muss das Webverfahren die dauerhafte Journalphase bestätigen. Die referenzierten Dateien werden im Webprozess geprüft; ihre Pfade werden dem Worker nicht übergeben.
- Die Herkunftsbestätigung bleibt zwingend: PostgreSQL-Dumps können ausführbaren SQL-Code enthalten. Ein Administrator darf ausschließlich eigene vertrauenswürdige Sicherungen zurückspielen. Die Privilegientrennung ist keine Sandbox für absichtlich manipulierten SQL-Code eines autorisierten Administrators.
- Der historische Parameter `--restore-operator-file DATEI` für bereits autorisierte separate Operatoren bleibt optional erhalten; die root-geschützte Datei wird ausschließlich im Restore-Worker geladen. Die normalen Laufzeitkonten werden nicht erhöht. `--nur-restore-operator --restore-operator-off` deaktiviert den Socket ausdrücklich, auch über spätere Updates hinweg. Bei Bedarf kann eine explizite Operator-Datei ihn wieder aktivieren.
- Der Installationsdienst prüft den Socket-Status; die Zielanzeige prüft zusätzlich die reale PostgreSQL-Berechtigung. Bei Nichterreichbarkeit ist Restore gesperrt. Kein automatischer Rückfall auf privilegierte Webserver-Zugangsdaten.

## Ablauf und Fehlerbehandlung
1. Admin-Prüfung, Ziel-/Vertrauensbestätigung, gemeinsame Backup-Sperre, Uploadbegrenzung, privater Temp-Ordner, Format-/TOC-/Versionsprüfung.
2. Wartungsgate drainiert HTTP und registrierte Hintergrundjobs, sperrt neue Socket-Verbindungen und eingehende Socket-Anwendungsereignisse (vorhandene lesende Socket-Abonnements bleiben verbunden), kontrolliert separate Prozesse, schließt alle sechs serverinternen Pools (Timeout 30 Sekunden, bei Fehler Wartung beibehalten) und invalidiert die SQL-abhängigen Caches. Konfigurationswechsel werden gesperrt. Pools entstehen beim nächsten Zugriff neu.
3. Eine Wartungsverbindung zur DB postgres reserviert ein Advisory Lock und prüft Eigentümer, Eigenschaften und Sitzungen. Die aktive DB wird für Neuverbindungen geschlossen. Es werden keine Daten oder Objekte aus ihr exportiert.
4. Eine zufällig benannte DB aus template0 wird mit den Ziel-Eigenschaften erstellt. Der Inhalt des Custom-Archivs wird als SQL in einer privaten Datei erzeugt. Eine einzige psql-Sitzung wird aufgebaut, die DB für weitere Sitzungen geschlossen und die Sitzungsexklusivität geprüft. Restore läuft in einer SQL-Transaktion mit ON_ERROR_STOP; bei jedem Fehler bleibt der ursprüngliche Datenbestand erhalten.
5. Vor dem Datenbanktausch werden die referenzierten Dateiobjekte aus Core bzw. Config verifiziert. Erst nach vollständiger Wiederherstellung werden beide DB-Namen in **einer Transaktion** gewechselt. PostgreSQL prüft bei RENAME auf andere Sitzungen und sperrt die DB. Die bisherige DB ist nur während dieses Namenswechsels und der anschließenden Bereinigung unter einem zufälligen temporären Namen vorhanden; sie ist keine automatische Sicherung. Sie wird erst nach bestätigtem Wechsel gelöscht. Bei eindeutig fehlgeschlagenem Löschen wird der Wechsel transaktional zurückgenommen. Neue DB-Verbindungen bleiben bis zur Bereinigung geschlossen.
6. Bei Fehler vor Wechsel wird die Zwischen-DB bereinigt und die ursprüngliche DB wieder geöffnet. Bei unklarem Commit-/DDL-/Cleanup-Status bleibt Wartung aktiv. Es erfolgt keine automatische Session-Terminierung oder Wiederholung eines möglicherweise erfolgreichen Commit.
7. Der Recovery-Marker unter server/data/conf/postgres-restore-recovery.json enthält nur Ziel-/Zwischennamen, bekannte OIDs und Phase. Dateiinhalt und Verzeichniseintrag werden vor Datenbank-DDL synchronisiert. Bei Prozessabsturz bleibt die Sperre auch nach Neustart aktiv. Datenbankadministrator muss anhand der Namen, OIDs, Phase und PostgreSQL-Logs den tatsächlichen Bestand prüfen, nur eindeutig überflüssige temporäre DBs entfernen und die korrekte aktive DB für Verbindungen öffnen. Erst danach Marker entfernen und EINFO kontrolliert neu starten. Kein automatisches Löschen bei unklarer Identität. Bei Fehler **nach** bestätigtem Entfernen der alten DB (z.B. Verbindungsverlust beim Wiederöffnen) ist der Restore bereits veröffentlicht; die neue DB muss geprüft und manuell wieder freigegeben werden.

## Abnahme
Isolierter CI-PostGIS-Job prüft leeres und befülltes Ziel, wiederholtes Ersetzen, PostGIS-Geometrie, zusätzliche Schemas, Views, Funktionen, Sequenzstände, Large Objects, ungültige Archive, fehlende Bestätigung, externe Sessions, SQL-Fehler und die tatsächliche Wiederaufnahme der sechs EINFO-Pools einschließlich Kontakte und Schlagwort-Konfiguration. Unit-Tests prüfen transaktionalen Namenswechsel, Rücknahme bei Rename-/Cleanup-Fehlern und fehlenden Rechten. Keine produktive DB in Entwicklung/CI.

## SQL-Systempakete: Vorprüfung (AP6)

Ein Systempaket enthält Core, Config und die referenzierten Dateipayloads;
ein Vollpaket zusätzlich Geo. Das Manifest kennzeichnet die Bootstrap-Hülle mit `bootstrapIncluded`. Ein Vollpaket mit `bootstrapIncluded: false` kann auf derselben intakten Installation zurückgespielt werden. Die SHA-256 des äußeren TAR muss aus einer
vertrauenswürdigen, unabhängigen Quelle stammen (beispielsweise dem
Download-Header `X-EINFO-Backup-SHA256`), nicht aus dem Paket selbst.

Offline-Vorprüfung auf einem isolierten Rechner mit GNU tar (privates,
persistentes Staging-Verzeichnis, keine Betriebsdaten):
```bash
mkdir -m 700 /pfad/zum/privaten-staging
node server/scripts/checkSystemPackage.mjs paket.tar SHA256 INSTALLATIONS_ID /pfad/zum/privaten-staging
```

Der Prüfer kontrolliert die Paketidentität, vollständige Inhaltsliste,
Schema-Versionen, Datenbank-Dump-Prüfsummen, eine gegebenenfalls enthaltene Bootstrap-Hülle und alle
Dateiprüfsummen des inneren Manifests. Links, Pfadtraversierung, Duplikate
und überholte operative Dateien werden abgewiesen. Die temporäre Kopie
wird auch bei Fehlern gelöscht. Die Prüfung führt **keine Rücksicherung**
aus und bestätigt noch nicht, dass PostgreSQL den Dump semantisch
wiederherstellen kann.

Der Ersatzserver prüft zusätzlich die PostgreSQL-Archivverzeichnisse und vergleicht den freien Platz mit den im Paket erfassten Datenbankgrößen. Für ältere Pakete ohne Größenangaben erfolgt die Schätzung anhand der Dump-Größe. Neuere Vollpakete enthalten eine Prüfinformation, mit der der Installer auch den ursprünglichen Config-Schlüssel und die Anwendungsrollen des Bootstrap abgleicht.

### Gemeinsame Systemrücksicherung
Im Adminpanel unter Datensicherung das Ziel **System-/Vollpaket (Core, Config, Dateien, optional Geo)** wählen, die TAR-Datei und die unabhängig gespeicherte SHA-256
angeben und die Vertrauens- und Verlustbestätigung mit `einfo_system`
abschließen. Der automatisch eingerichtete lokale Restore-Worker muss erreichbar sein. Ein Vollpaket sichert Geo gemeinsam rück. Beim Systempaket ohne Geo bleibt Geo unverändert. Nur Pakete derselben Installation
werden akzeptiert. Der bereits vorhandene geschützte Bootstrap wird nicht durch
die verschlüsselte Hülle aus dem Paket überschrieben.

Die Wartung bleibt vom gemeinsamen DB-/Dateitausch bis zum Abschluss aller
Identitäts- und Dateireferenzprüfungen aktiv. Alle im Paket enthaltenen vorherigen Datenbanken
bleiben bis zu dieser Prüfung unter temporären, für Verbindungen geschlossenen
Namen erhalten; ursprüngliche veränderliche Dateiinhalte liegen im privaten
Restore-Arbeitsverzeichnis. Unveränderliche Objekte werden nur bei identischem
Hash wiederverwendet oder exklusiv neu angelegt. Sitzungen werden invalidiert.

Bei einer Unterbrechung nach Beginn des Tauschs wird weder automatisch
fortgesetzt noch die Wartung aufgehoben. Der Recovery-Marker enthält
`kind: system-package`, die Phasen, bekannten Datenbank-OIDs und den
Pfad zum Dateiplan. Der Administrator muss alle beteiligten Datenbankpaare sowie
`file-work/plan.json`, `previous/` und `incoming/` gemeinsam prüfen.
Keine alten Datenbanken, vorhandenen Dateikopien oder Marker löschen, solange
die gemeinsame Konsistenz nicht nachgewiesen ist. Die Einzelrestore-Anleitung
darf nicht isoliert auf ein unterbrochenes Systempaket angewendet werden.
