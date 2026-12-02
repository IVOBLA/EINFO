# PR A – Performance und Datenintegrität

Basis c3b866ae6c9b338f5bc22cdcc0230d2fe4b07150. Kein DB-Schemawechsel, keine Entfernung bestehender Sperren oder Sicherungen.

- PERF-01/02: bedingte GET-Anfragen mit Express-ETag, gemeinsame laufende Client-Abfrage für Übersicht und Badge; 5s/30s-Fallback bleibt. Vollständiger serverseitiger serialisierter Snapshot und Socket-Store noch offen.
- PERF-03: begrenzte Header-Prüfung beim CSV-Append; synchrone API bleibt vorerst erhalten. Reparatur/Initialprüfung und Duplikatsuche können noch die ganze Datei lesen.
- PERF-04: JSON und .bak weiterhin atomar schreiben; vollständiges Neuschreiben noch offen.
- PERF-05: versionierte Rollen-Dateien; Vault-/Benutzerindex noch offen.
- PERF-06/07: 300ms Suchdebounce, AbortController, optionale Seiteneinteilung nach Berechtigungsfilter, nur Kanäle der aktuellen Seite. SQL lädt weiterhin passende Stammdatensätze; DB-Pagination/Indexmessung noch offen.
- PERF-08: Board-Kopie und Cache bleiben unverändert, Profiling noch offen.
- PERF-09: unabhängige Fahrzeugdateien parallel lesen.
- PERF-10: Countdown-Effekt reagiert auf Rollenänderung, Protokollübersicht pausiert bei verborgenem Tab. Weitere Rendering-Optimierung offen.
- PERF-11: drei serverseitige Aufgabenboard-Pfade auf gemeinsamen versionierten Dateidienst, atomare Speicherung, keine leeren Fallbacks bei beschädigten Dateien; Rollenprüfung für Dateien und Löschungen. Worker bleibt getrennt.
- PERF-12: Backup-Optimierung erst nach Lasttest, keine Kürzung von Konsistenzprüfungen.

## Abnahme
Regressionstests für Cache, CSV, Berechtigungen, alle Rollen, parallele Schreibvorgänge, Upload/Restore, Socket und Gong; Playwright mit E2E_PERF_N=3000 und E2E_PERF_CLIENTS=20, anschließend 10000/50. Messwerte vor/nach erfassen. Nicht auf produktiven Daten ausführen.

## Ergänzung – Sammel-PR Restpunkte
- PERF-03: Protokoll-CSV asynchron, begrenzte Headerprüfung, atomare Header-Reparatur; gemeinsame prozessinterne CSV-Sperre. Duplikat-Reparatur und vollständige Rewrites benötigen weiterhin Vollscan.
- PERF-06/07: SQL LIMIT/OFFSET für Admin-Sicht, Sortierindex (display_name,id). Einschränkungsfilter für Nicht-Admins bleibt in JS, damit Altformate und Rechte nicht verändert werden.
- PERF-08: Board-Cache-Lese-/Schreibsperre und wiederverwendeter serialisierter öffentlicher Snapshot. Keine nachgewiesene Latenzverbesserung ohne Benchmark.
- PERF-01/02/04/05/10/11/12: vollständiger zentraler Socket-Store, Protokoll-Write-Amplification, versionierter User-Cache, UI-Profiling, Worker-Vereinheitlichung sowie Backup-Lasttest bleiben Abnahme-/Folgepunkte. Keine Konsistenzprüfung zugunsten von Performance deaktiviert.
- CI: reproduzierbare Workspace-Installation, isolierter PostGIS-Test (eigene CI-Datenbank), manuell auslösbare Playwright-Lasttestmatrix 3000/20 und 10000/50, Reports als Artefakte. Keine Tests gegen produktive Daten.

## Folgekorrektur
- Kontaktseiten aller Rollen: begrenzte SQL-Batches in einer Repeatable-Read-Transaktion für eingeschränkte Rollen; Filter unverändert, tiefe Seiten können weiterhin einen Scan vieler Datensätze erfordern. Kein vollständiger SQL-Rechtefilter.
- Backup: vollständige erneute Stabilitätsprüfung nach jeder Reparatur, neue Dateien einbeziehen und I/O-Fehler nicht als Löschung interpretieren. Konsistenz vor Performance. Lastmessung bleibt erforderlich.
- PostgreSQL-CI: Client 16 passend zu Server 16; Versionsprüfung auch im manuellen Admin-Dienst.

## Gemeinsamer Live-Protokollbestand
- PERF-02: Übersicht und Ungelesen-Indikatoren eines Browser-Tabs teilen einen sitzungsgebundenen Store, einen Socket und eine HTTP-Abfrage zur Zeit. Sichtbare Übersicht: 5 s; Badge: 30 s; verborgene Übersicht ohne Badge: kein Polling. Socket-Ereignisse und Wiederverbindung veranlassen Nachladen; Ereignisse während laufender Abfrage werden einmal nachgeholt. ETag bleibt erhalten. Bei Abmeldung/Anmeldewechsel wird der alte Bestand verworfen, laufende Abfragen werden abgebrochen. Gong-Logik bleibt im Indikator. Weitere Board-/Aufgaben-/Fahrzeug-Sockets und tabübergreifendes Sharing bleiben separat. Messung unter Last erforderlich.

## Konsolidierte Restpunkte (nach #904)
- PERF-02: Protokoll, Dateiablage und Postfach teilen einen Socket je Browser-Tab; Auth-Wechsel trennt alle Leases. Board-/Fahrzeug-Polling bleibt wegen vorhandener Gong-/Drag-Drop-Semantik unverändert.
- PERF-01/04: serialisierter Protokoll-Snapshot, versionierter Cache, private Writer-Kopien; unabhängige .bak-Kopie per Copy-on-write soweit unterstützt. JSON-Rewrite bei Änderungen bleibt bestehen.
- PERF-05: privater versionierter JSON-Cache für verschlüsselten Vault, Rollen, Index und Fetcher-Credentials, kein dauerhaft entschlüsselter Vault-Cache.
- PERF-10: überflüssigen 1-Hz-Timer im gesamten App-Baum entfernen (Timeranzeige war abgeschaltet).
- PERF-11: gemeinsamer Aufgabenboard-Dateidienst und versionierte Lesezugriffe in Server und Worker, bisherige Migrationsregeln bleiben bestehen.
- PERF-12: Copy-on-write-Option für Datei-Snapshot, volle Prüfungen bleiben. Messung und Storage-Unterstützung offen.
- Restore: abgebrochene API-Antworten sperren Datei-Restore bis zu kontrolliertem Neustart; verhindert fälschliche Freigabe, solange nicht beweisbar ist, dass ein Handler beendet ist. Externe Dienste weiterhin tatsächlich stoppen.
- Abnahme: CI, Codex, isolierte Lastmatrix und fachliche Rollen-/Gong-/Archiv-/Restore-Prüfungen. Kein vollständiger SQL-Rechtefilter, keine vollständige Transaktion weiterer Einsatzdateien, kein automatisches PostgreSQL- oder Archiv-Backup.

Zusätzlich: kanonische Rollen-Arrays werden bereits in SQL vorgefiltert, nichtkanonische Altdaten weiterhin exakt nach JS-Regel. Shell-Backup kopiert Board/Log gemeinsam und bricht bei ausstehendem Journal ab. Lastmatrix wird auch bei Pull Requests gestartet. Vollständige Lastmessung, globale Transaktion weiterer Einsatzdateien, beweisbare Stilllegung externer Schreiber, fachliche Abnahmen sowie Kontaktvollerhebung bleiben offen; keine Behauptung vollständiger Normkonformität.
