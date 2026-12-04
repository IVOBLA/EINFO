# Vollständige manuelle PostgreSQL-Rücksicherung

## Admin-Bedienung
Unter Sicherung → PostgreSQL die konfigurierte Datenbank manuell als Custom-Dump herunterladen. Die internen und externen SQL-Systempaket-Zeitpläne können separat im Adminpanel konfiguriert werden. Keine automatische Sicherung unmittelbar vor einem Restore; laufende Sicherungen und Transfers werden bei aktiver oder nicht verifizierbarer Stabsarbeit verschoben bzw. abgebrochen. Nur einen selbst erstellten und vertrauenswürdigen EINFO-Dump verwenden: ein Dump kann ausführbaren SQL-Code enthalten. PGDMP-Signatur und Inhaltsverzeichnis sind Formatprüfungen, keine Vertrauensprüfung.

Für die Rücksicherung den Dump auswählen, Herkunft bestätigen und den angezeigten aktiven Datenbanknamen eingeben. Sämtliche bisherigen Daten und Objekte der Zieldatenbank werden ersetzt. EINFO geht in Wartung. Die API nutzt dieselbe konfigurierte DB, nicht einen Client-Zielparameter als Verbindungsquelle. Das bisherige EINFO_DB_RESTORE_TARGET wird ignoriert und kann entfernt werden. In der UI auf bestätigten Erfolg warten; nach Unterbrechung nicht blind wiederholen.

**Core und Config:** Die zugehörigen unveränderlichen Dateien müssen vor dem Datenbank-Restore vorhanden sein. EINFO prüft sämtliche veröffentlichten bzw. gepinnten operativen Dateireferenzen und zentralen Dateimetadaten aus der isoliert wiederhergestellten DB anhand von Dateigröße und SHA-256. Bei fehlenden, beschädigten oder unsicheren Pfaden wird die ursprüngliche DB unverändert wieder freigegeben. Zuerst die passende Dateisicherung bereitstellen und danach den Datenbank-Restore wiederholen. Dieser Schutz ist keine gemeinsame Sicherung von DB und Dateiinhalten.

## Deployment und Rechte
* pg_dump, pg_restore und psql müssen dieselbe Major-Version wie der PostgreSQL-Server haben. EINFO_PG_BIN_DIR optional auf das passende Bin-Verzeichnis setzen. EINFO_DB_RESTORE_MAX_BYTES begrenzt das Uploadvolumen (Standard 20 GiB).
* Ausreichend freier Platz für den Dump, das vorübergehend expandierte SQL und eine zweite DB (einschließlich Indexaufbau). Keine automatische Rechteänderung.
* Der Restore-Operator benötigt Eigentümerrechte der Ziel-DB, CONNECT auf DB postgres und vorhandenes CREATEDB sowie Rechte, um die im Dump enthaltenen Objekte, Eigentümer, ACLs und Erweiterungen wiederherstellen zu können. Extensions müssen auf dem Server installiert sein. Der normale EINFO-Login wird **nicht** erhöht. Falls er diese Rechte nicht bereits hat (Standardinstallation), einen bereits autorisierten Restore-Operator ausschließlich serverseitig durch EINFO_DB_RESTORE_USER und EINFO_DB_RESTORE_PASSWORD im geschützten Dienst-Environment bereitstellen. Host, Port und Zielname bleiben aus der EINFO-Konfiguration, die Ziel-DB behält ihren bisherigen Eigentümer. Kein Benutzername/Passwort aus dem Browser; kein automatisches GRANT oder Rollenänderung. Nicht unterstützte Eigenschaften (z.B. explizite DB-ACL, nicht reproduzierbare DB-spezifische Rollen-Einstellungen, DB-Kommentare, Replikationsslots/Subscriptions, abweichende nicht reproduzierbare Locale) werden vor dem Wechsel abgelehnt. DB-OID ändert sich. Datenbanklokale Einstellungen, die eine Erweiterung bei der Installation selbst erzeugt (z.B. PostGIS), werden akzeptiert, wenn sie bei Wiederholung reproduzierbar sind; andere bestehende DB-Einstellungen führen bei Abweichung zum sicheren Abbruch. Clusterweite Rollen, Tablespaces und PostgreSQL-Konfiguration werden nicht aus einem Custom-Dump wiederhergestellt.
* Fetcher, Chatbot, externe Dienste und externe Schreiber stoppen. Mehrere EINFO-Instanzen am gleichen Ziel sind nicht für den parallelen Betrieb während Restore vorgesehen. EINFO beendet keine fremde DB-Sitzung. Ein Administrator mit Clusterrechten darf während der Operation keine Datenbank-DDL oder Konfigurationsänderung vornehmen.
* Reverse Proxy: `script/deploy.sh` richtet auch bei regulären Updates im ausgewählten EINFO-vHost die exakte Location `/api/admin/backup/database/restore` ein (Standard 20 GiB, Streaming ohne nginx-Request-Pufferung, 300 s Client-/Send-Idle-Timeout und 14400 s Read-Idle-Timeout). Das allgemeine Uploadlimit bleibt unverändert. Der Upstream wird aus `location /` übernommen. Bei abweichendem `EINFO_DB_RESTORE_MAX_BYTES` ist `NGINX_DB_RESTORE_MAX_BYTES` in deploy.conf entsprechend anzupassen. Bei nicht eindeutig konfigurierten vHosts oder zusätzlichen API-Locations warnt das Skript und ändert die Konfiguration nicht blind. Für separate Reverse-Proxys/Gateways muss der Betreiber dieselben Limits einstellen. Bei fehlgeschlagenem nginx-Test/Reload wird die vorherige Konfiguration wiederhergestellt. Jeder PostgreSQL-Prozess ist auf eine Stunde begrenzt; `EINFO_HTTP_REQUEST_TIMEOUT_MS` begrenzt zusätzlich den Upload.

### Ubuntu Fullsetup: separaten Restore-Operator einrichten

Die Standardinstallation legt `einfo` ohne CREATEDB/SUPERUSER an. Die Geo-Installation
legt PostGIS als PostgreSQL-Administrator an. Der normale Login bleibt unverändert;
das Fullsetup führt **keine** Rollenänderung und kein GRANT aus. Es meldet, wenn kein
vom Fullsetup verwalteter Operator eingerichtet wurde. Manuelle bestehende
Dienstkonfigurationen werden nicht überschrieben.

Ein Datenbankadministrator muss im kontrollierten Wartungsfenster eine separate
bereits autorisierte Login-Rolle mit einem starken Passwort bereitstellen. Bei
nicht vertrauenswürdigen Erweiterungen wie PostGIS kann dafür Cluster-Superuser
erforderlich sein; ein solcher Login im Webserver-Prozess hat clusterweiten Zugriff
und darf **nicht dauerhaft** für normalen Betrieb aktiv sein. Niemals den normalen
EINFO-Login oder den eingebauten `postgres`-Login dafür verwenden. Die Rolle muss
auch alle Eigentümer- und ACL-Anforderungen des Dumps erfüllen.

1. Eine nur für root lesbare JSON-Datei (z. B. `/root/einfo-restore-operator.json`,
   Modus 600) anlegen. Inhalt: `{"user":"einfo_restore","password":"<starkes Passwort>"}`.
   Das Passwort muss dem bereits autorisierten separaten Login entsprechen;
   erlaubt sind ASCII-Buchstaben/Ziffern und `_@%+=:,.~-` (z. B. zufällige 64 Hex-Zeichen).
   Passwort weder in Shell-Argumente noch ins Git-Repository oder Datenverzeichnis schreiben.
2. In einer bestehenden Installation, nach Aktualisierung des Codes und außerhalb
   eines laufenden Restores, ausführen:

   ```bash
   sudo bash script/fullinstall.sh --nur-restore-operator --restore-operator-file /root/einfo-restore-operator.json
   ```

   Beim Fullsetup kann `--restore-operator-file DATEI` auch direkt mitgegeben werden,
   wenn der autorisierte Login bereits existiert. Der Nachrüstmodus baut nichts
   neu, lädt keine Geo-Daten und startet nur den Serverdienst neu. Dazu muss
   kanban-server laufen; sein tatsächlicher Datenpfad (DATA_DIR, KANBAN_DATA_DIR
   und dotenv-Priorität) wird für Rechte- und Recovery-Prüfung verwendet.
   Änderungen an Dienst-/dotenv-Konfiguration vorab durch kontrollierten
   Neustart übernehmen; bei nicht eindeutig ermittelbarem Pfad wird abgebrochen.
3. Das Skript prüft den Login auf der tatsächlich konfigurierten lokalen DB,
   CONNECT auf postgres und Ziel, CREATEDB, Eigentümerrechte/SET ROLE und die
   auf dem Ziel vorhandenen Erweiterungsversionen. Es führt nur SELECT/SHOW aus.
   Ein bestandener Check ist keine Garantie für sämtliche Dump-Inhalte; der
   eigentliche Restore prüft weiterhin alle Sicherheitsbedingungen. Bei Fehler
   bleiben zuvor konfigurierte Zugangsdaten unangetastet. Remote-Datenbanken
   werden in diesem Fullsetup-Modus nicht unterstützt.
4. Zugangsdaten liegen außerhalb der Anwendung und ihrer Backups in
   `/etc/einfo/restore-operator/operator.env` (root, 600, privates Verzeichnis 700).
   Ein systemd-Drop-in lädt sie nur für kanban-server; sie werden an Host, Port
   und Ziel-DB gebunden. Ändert sich das Ziel, muss der Operator erneut
   autorisiert und eingerichtet werden. Der Serverprozess selbst kann die
   Zugangsdaten lesen; die Dateirechte ersetzen keine Vertrauensgrenze gegenüber
   kompromittiertem Anwendungscode.
5. Nach der bestätigten Rücksicherung die verwaltete Konfiguration wieder entfernen:

   ```bash
   sudo bash script/fullinstall.sh --nur-restore-operator --restore-operator-off
   ```

   Den temporären Login anschließend durch den Datenbankadministrator deaktivieren
   und die Quelldatei sicher entfernen. Nicht blind die Rolle löschen – sie
   kann Eigentümer wiederhergestellter Objekte sein. Das Skript ändert auch bei
   der Deaktivierung keine Datenbankrollen; manuelle, anderweitige
   Operator-Konfigurationen bleiben unberührt.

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
ein Vollpaket zusätzlich Geo. Die SHA-256 des äußeren TAR muss aus einer
vertrauenswürdigen, unabhängigen Quelle stammen (beispielsweise dem
Download-Header `X-EINFO-Backup-SHA256`), nicht aus dem Paket selbst.

Offline-Vorprüfung auf einem isolierten Rechner mit GNU tar (privates,
persistentes Staging-Verzeichnis, keine Betriebsdaten):
```bash
mkdir -m 700 /pfad/zum/privaten-staging
node server/scripts/checkSystemPackage.mjs paket.tar SHA256 INSTALLATIONS_ID /pfad/zum/privaten-staging
```

Der Prüfer kontrolliert die Paketidentität, vollständige Inhaltsliste,
Schema-Versionen, Datenbank-Dump-Prüfsummen, Bootstrap-Hülle und alle
Dateiprüfsummen des inneren Manifests. Links, Pfadtraversierung, Duplikate
und überholte operative Dateien werden abgewiesen. Die temporäre Kopie
wird auch bei Fehlern gelöscht. Die Prüfung führt **keine Rücksicherung**
aus und bestätigt noch nicht, dass PostgreSQL den Dump semantisch
wiederherstellen kann.

### Gemeinsame Systemrücksicherung
Im Adminpanel unter Datensicherung das Ziel **Systempaket (Core, Config,
Dateien)** wählen, die TAR-Datei und die unabhängig gespeicherte SHA-256
angeben und die Vertrauens- und Verlustbestätigung mit `einfo_system`
abschließen. Getrennte autorisierte Restore-Operatoren für Core und Config
sind erforderlich. Geo bleibt unverändert. Nur Pakete derselben Installation
werden akzeptiert. Der bereits vorhandene geschützte Bootstrap wird nicht durch
die verschlüsselte Hülle aus dem Paket überschrieben.

Die Wartung bleibt vom gemeinsamen DB-/Dateitausch bis zum Abschluss aller
Identitäts- und Dateireferenzprüfungen aktiv. Beide vorherigen Datenbanken
bleiben bis zu dieser Prüfung unter temporären, für Verbindungen geschlossenen
Namen erhalten; ursprüngliche veränderliche Dateiinhalte liegen im privaten
Restore-Arbeitsverzeichnis. Unveränderliche Objekte werden nur bei identischem
Hash wiederverwendet oder exklusiv neu angelegt. Sitzungen werden invalidiert.

Bei einer Unterbrechung nach Beginn des Tauschs wird weder automatisch
fortgesetzt noch die Wartung aufgehoben. Der Recovery-Marker enthält
`kind: system-package`, die Phasen, bekannten Datenbank-OIDs und den
Pfad zum Dateiplan. Der Administrator muss beide Datenbankpaare sowie
`file-work/plan.json`, `previous/` und `incoming/` gemeinsam prüfen.
Keine alten Datenbanken, vorhandenen Dateikopien oder Marker löschen, solange
die gemeinsame Konsistenz nicht nachgewiesen ist. Die Einzelrestore-Anleitung
darf nicht isoliert auf ein unterbrochenes Systempaket angewendet werden.
