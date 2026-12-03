# Vollständige manuelle PostgreSQL-Rücksicherung

## Ziel und Abnahme
Der Admin kann einen eigenen vertrauenswürdigen EINFO-Custom-Dump hochladen und die konfigurierte Datenbank vollständig ersetzen, unabhängig vom bisherigen Inhalt. Keine Zusammenführung. Keine automatische DB-Sicherung, auch nicht vor Restore, keine automatischen GRANTs. Keine Änderungen an produktiven Datenbanken durch CI.

## Aktueller Blocker
manualDatabaseBackup.js verbietet die aktive Datenbank und prüft auf leeres Ziel. Die vorhandene Restore-Sperre allein beweist nicht, dass sämtliche PostgreSQL-Pools, Leser, Hintergrunddienste und externen Verbindungen stillstehen. Diese Schutzmaßnahmen dürfen erst nach einer nachgewiesenen sicheren Ersatzstrategie entfernt werden.

## Implementierungsanforderungen
- Admin-Upload mit expliziter Bestätigung des konkreten Ziels und vollständigen Datenverlusts.
- Dump vor jeder destruktiven Aktion prüfen; ausschließlich vertrauenswürdige eigene Dumps zulassen.
- Wartungsmodus mit Drain aller relevanten Zugriffe und Pool-/Cache-Lebenszyklen; externe aktive Verbindungen kontrolliert ablehnen.
- Vollständiger transaktionaler Ersatz einschließlich zielseitiger zusätzlicher Schemas, Tabellen, Erweiterungen und sonstiger dump-relevanter Objekte. pg_restore --clean allein genügt nicht.
- Keine destruktive Aktion außerhalb der gemeinsamen Transaktion; bei Fehler oder fehlenden Rechten unveränderter Altbestand.
- Systemdatenbanken ausschließen; keine automatische Rechteerweiterung.
- Nach Erfolg Verbindungen und Caches neu initialisieren; bei nicht sicher möglicher Wiederaufnahme kontrollierter Wartungszustand.
- UI und Admin-Hilfe anpassen; bestehende manuelle Downloadfunktion erhalten.

## Tests (isolierte CI-PostGIS-Instanz)
Leeres und befülltes Ziel, wiederholter Restore, zusätzliche Zielobjekte, PostGIS und Sequenzen, ungültiger Dump, Fehler nach Beginn der Transaktion mit Rollback, fehlende Rechte, konkurrierende Zugriffe, Admin-Berechtigung, keine automatischen Backups. Keine produktiven Datenbankzugriffe.

## Status
Entwurf; die produktive Restore-Implementierung ist noch unverändert. Kein Merge vor Implementierung, Integrationstests und Review.
