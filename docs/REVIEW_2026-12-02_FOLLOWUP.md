# Review 02.12.2026 – verbleibende Prüfungen und Abnahmekriterien

Basis: bcd1d30ee31261aa56ac0bce4aa4065a500c3173. Konsolidiert aus #889, #890 und #891. Die drei Codex-Findings (HTTP-Empfangstimeout, nginx-Port, Altformat Aufgabenboards) sind im gemeinsamen Änderungssatz berücksichtigt.

## Sicherheit und Integrität: vor Freigabe prüfen
- Master-Setup: vorhandene Dateien dürfen bei erneutem/parallelem Setup nicht verändert werden; Fehler bei Erzeugung des ersten Admins (Teilinitialisierung) gesondert absichern.
- Authentifizierte Protokoll-Lesezugriffe, signed Mailbox-POST, Rollenverwaltung V2, Admin-Wartung, Board-Änderungsrechte inkl. S1-Ausnahme für freie Einheiten. Alle HTTP-Status 401/403/200 testen. Separate vorzeitig eingebundene Druckrouten und interne Auto-Druck-Aufrufe auf Zugriff prüfen.
- Socket-Verbindungen mit gültiger Sitzung; rollenabhängige Event-Verteilung, abgelaufene Sitzungen und Abmeldung prüfen.
- CORS: explizite zusätzliche Origins per EINFO_CORS_ORIGINS (kommagetrennt); Same-Origin bleibt ohne zusätzliche Freigabe. CSRF, Reverse Proxy und Origin-Prüfung bei WebSockets separat testen.
- Chatbot: Loopback als Standard, Proxy authentifiziert und Schreibzugriffe eingeschränkt. Bei externem Chatbot-Host ein separates signiertes Dienst-Authentifizierungsverfahren umsetzen; ungeprüfte interne Header (online-roles) ersetzen. Simulation und normale Analyse sowie Worker/Streams testen.
- Archiv: kein Kürzen bei fehlgeschlagenem Archivieren. Board-/CSV-Sperren prüfen; Logeinträge, die erst nach Freigabe des Board-Locks erfolgen, in dieselbe fachliche Transaktion ziehen. Vollständiges Einsatzarchiv separat vom Backup spezifizieren.
- Aufgabenboard: ungültiges JSON darf nicht durch leeres Board ersetzt werden; atomare Speicherung. Keine vom Client vorgegebene Rolle als Identität.
- Fehlerbehandlung: Express-4-Async-Handler flächendeckend absichern, kontrollierten Prozessabbruch bei uncaughtException mit systemd-Neustart und laufenden Transaktionen testen. Restore-Gate muss bei Timeout abbrechen statt mit aktiven Schreibern zu starten; interne Timer/Worker ebenfalls koordinieren.
- Backup: Dateisystem-Links/Pfadgrenzen, Abbruch, Speicherplatz, Rollback-Fehler, Benutzer-Vault und Session-Invalidierung nach Wiederherstellung sowie PostgreSQL-Backup gesondert prüfen.

## Kontaktverwaltung (eigener Folgeblock)
- K01: echte Dubletten anhand normalisierter Telefonnummern, E-Mail, Organisation, Gemeinde und stabiler Quell-ID identifizieren; Namensgleichheit nicht als alleinige Identität.
- K02: Upsert darf bestehende Kanäle/Sichtbarkeiten nicht ungewollt löschen. Expliziter Replace-Modus nur mit Bestätigung.
- K03: strukturierter Kanaltyp für Büro/Bereitschaft/Notruf, Status bestätigt/unbestätigt, Verifikationszeitpunkt und Quelle; Migration, CSV/JSON-Import/-Export und UI rückwärtskompatibel.
- K04: Dry-Run muss alle Datensätze gegen DB prüfen und konkrete Konflikte/Updates/Neuanlagen melden; Import weiterhin transaktional, keine Änderung beim Dry-Run.
- Abnahme mit vollständiger Kontaktliste aller zehn Gemeinden; keine unbestätigten Bereitschaftsnummern als bestätigt markieren.

## Fachliche Anforderungen SKKM / ÖBFV E-31
- Mit Stabsorganisation abgleichen: getrenntes Einsatztagebuch S3, Bestätigungen, Federführung/Mitwirkung/Kenntnisnahme, vollständige Einsatzarchivierung, Offline-/Ausfallbetrieb. Keine pauschale Normkonformität behaupten.
- Nachweis der Betriebsabläufe mit Rollen S1–S6, Meldestelle, LtStb und EL.

## Konsolidierte Umsetzung
Die Kontaktänderungen und der PC-Backup-Upload sind nun im selben PR enthalten. Die oben beschriebenen Prüfungen bleiben Abnahmekriterien; bereits implementierte Änderungen sind nicht gleichbedeutend mit vollständig bestandener Integration.
