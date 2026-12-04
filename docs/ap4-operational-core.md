# AP4 – Operativer Core: erster Entwicklungsstand

Noch **keine Produktionsfreigabe**. Die Anwendung bleibt für die bislang
dateibasierten Module ausschließlich dateiautoritativ; kein Dual-Write,
kein Altimport, keine zusätzlichen Runtime-Rechte. Die neuen Dienste
werden gegen den bereits provisionierten Core-Schemaentwurf getestet.
Die AP4-Umstellung darf erst nach vollständiger Ablösung der jeweiligen
Fachmodule (alle Leser, Schreiber, Exporte, Backups, Simulation) erfolgen.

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
- Kontakte: Bei nachgewiesener fehlender DB-Verbindung/Identität liefert
  die API HTTP 503 mit stabilem Fehlercode, nicht irreführend eine
  leere Liste. Kein Rückfall auf die alte Datenbank.
- Reale PostgreSQL-/PostGIS-Integration einschließlich des echten
  Kontakt-Dienstes mit Runtime-Rolle (leerer Start, Einfügen, Abruf,
  Rollenfilter, Kanal, Feldoptionen, Löschen), konkurrierender Stabsstarts,
  paralleler Sequenzvergabe, Rollback, Ende-Warteschranke, konkurrierender
  Uploadrevisionen und Cross-Szenario-Fremdschlüssel.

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
