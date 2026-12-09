# ESAS/EINFO – Videohilfe für Stabspersonal

Arbeitsstand: 09.12.2026 · Basis: aktualisierte Anwenderhilfen (PR #994).

## Ziel und Abgrenzung

Die Videohilfe ergänzt (ersetzt nicht) die bestehenden PDF-Anleitungen. Sie zeigt ausschließlich die reguläre Bedienung durch Stabspersonal, in österreichischem Deutsch, an der unveränderten Originaloberfläche des jeweiligen Releases. Keine Administration, Installation, Systemkonfiguration, Datensicherung oder Wiederherstellung. Es werden ausschließlich fiktive Übungsdaten auf einer isolierten Testinstanz verwendet. Auf dem Stabsserver wird nicht aufgezeichnet oder gearbeitet.

## Produktionsplan

| Nr. | Kapitel / geplante Dauer | Rolle und Drehbuch (nach aktueller Anwenderhilfe) | Status |
|---|---|---|---|
| 01 | Anmeldung und Navigation (2 min) | S4: Anmeldung, Rollenanzeige, Navigation E/A/M/K/@/D/P entsprechend Berechtigung, Hilfe und Abmeldung. | Aufnahmeskript vorhanden; Abnahme offen |
| 02 | Einsatzstellenübersicht (5 min) | S2: Stab/BAWZ umschalten; Spalten, Zähler, Kachelarten, Suche, Statusseite. | Aufnahmeskript vorhanden; Abnahme offen |
| 03 | Einsatzstellen und Abschnitte (5 min) | S2: Einsatz/Abschnitt/freien Bereich anlegen, Abschnitt zuweisen, Details ändern, Status wechseln; Summen ohne Doppelzählung. | Aufnahmeskript vorhanden; Abnahme offen |
| 04 | Fahrzeuge, Feuerwehren, Mannschaft (5 min) | S2: ganze Feuerwehr zuweisen, einzelne Fahrzeuge verschieben, Mannschaftsstärke korrigieren, Abschnittsstärke prüfen. | Aufnahmeskript vorhanden; Abnahme offen |
| 05 | Meldestelle (5 min) | MS: + Eintrag anlegen, Info, Von, Kanal, Richtung, Betreff, Information/Auftrag, ergeht an; serverseitige Nr., ZU, speichern, Filter; LtStb: Maßnahmen/Bestätigung; MS: Erledigt. | Aufnahmeskript vorhanden; Abnahme offen |
| 06 | Meldezettel-Scan (4 min) | MS: Scan-Eingang JPEG/PNG/PDF, neue Meldung/erneuter Scan, sichere Werte und unsichere Vorschläge, Übernehmen, korrigieren, speichern; keine Vorschläge zur Protokollnummer. | Aufnahmeskript vorhanden; Abnahme offen |
| 07 | Spracheingabe (2 min) | MS/S3: Mikrofon, Diktat, Stopp, Audiotranskription prüfen, Übernehmen/Verwerfen; ETB analog. Nur bei freigeschalteter Funktion. | Aufnahmeskript vorhanden; Abnahme offen |
| 08 | Aufgabenboard (5 min) | LtStb/S4: Maßnahme über Pfeil „Aufgabe anlegen“ übergeben, Rolle/Frist/Notizen, Neu → In Bearbeitung → Erledigt, Rückmeldung und Meldungsbezug. | Aufnahmeskript vorhanden; Abnahme offen |
| 09 | Lagekarte (4 min) | S2: Karte öffnen, Einsatzstellen und Einheiten, Marker-Hover, manuelle Position, Kartenebenen; keine Konfiguration. | Aufnahmeskript vorhanden; Abnahme offen |
| 10 | Wetter und Pegelstände (4 min) | S2: Warnungen, Wetter an Einsatzstelle, Pegel/Trend interpretieren, Wetterlage zum Einsatz; keine Prognosegarantie. | Aufnahmeskript vorhanden; Abnahme offen |
| 11 | Protokolle (5 min) | Berechtigte Rolle/S3: Geschäftsbuch und Einsatztagebuch, Geschäftszahl und Bearbeitungshistorie, „Ins ETB übernehmen“, Anhänge, Export. | Aufnahmeskript vorhanden; Abnahme offen |
| 12 | Postfach (3 min) | S6/MS: empfangen, lesen, antworten, Anhänge, Meldung übernehmen, Mehrfachauswahl/Löschen nur mit Berechtigung; keine echten E-Mails. | Aufnahmeskript vorhanden; Abnahme offen |
| 13 | Dateiablage (3 min) | S3: Upload, Ordner, Dateien öffnen, Anhänge, ETB-Ordner, Freigaben gemäß Rolle. | Aufnahmeskript vorhanden; Abnahme offen |
| 14 | Kontakte (2 min) | S6: suchen, auswählen, Kontakte im Postfach verwenden und nur mit Recht bearbeiten. | Aufnahmeskript vorhanden; Abnahme offen |
| 15 | Durchgängige Übung (10 min) | MS/LtStb/S2/S3/S4: Hochwasserübung, Meldung → Lage → Kräfte → Maßnahmen → Aufgaben → Rückmeldung → ETB. | Aufnahmeskript vorhanden; Abnahme offen |

Geplante Gesamtdauer: 64 Minuten. Die automatisierten Kapitel sind kompakte Bedienungsfilme; die geplanten Zeiten sind Orientierungswerte, keine Mindestdauer.

## Produktionsvorgaben

- Je Kapitel ein lokales MP4 (H.264, 1920 × 1080), deutsche Sprecherstimme (vorzugsweise österreichisches Deutsch), synchronisierte deutsche WebVTT-Untertitel, hervorgehobene Klicks/Bedienelemente, lesbare Zooms.
- Einheitliche Kapitelüberschrift, Kennzeichnung „Übung – fiktive Daten“, Versionsstand/Commit und auf die aktuelle Anwenderhilfe abgeglichener Sprechertext.
- Keine realen Namen, Telefonnummern, E-Mail-Adressen, Kennwörter, GPS-Daten oder Einsatzmeldungen, keine externen Videoplattformen. Keine Live-Verbindung zu Wetter-, Mail- oder sonstigen Produktivdiensten für Aufnahmen.
- Ein Klick muss das tatsächlich dargestellte Element auslösen. Keine nachgebaute Oberfläche, keine erfundenen Funktionen, keine Aufzeichnung von Adminschritten. Rollenwechsel nur durch fachlich berechtigte Rollen.
- Ausgegraute Schaltflächen und Einschränkungen erklären, nicht umgehen. Vorschläge (Scan/Sprache/KI) werden vor Übernahme geprüft.
- Jede Aufnahme mit fachlichen Assertions gegen den isolierten Testserver; Fehlversuche, Wartezeiten und personenbezogene Inhalte werden nicht veröffentlicht.

## Technische Umsetzung und Abnahme

1. Isolierter SQL-Testserver und Browserkontexte aus dem bestehenden Playwright-Testaufbau. Separater Aufnahmejob, keine Lasttests.
2. Rohaufnahmen und Untertitel als CI-Artefakt, ohne automatische Veröffentlichung. Sprechertext anhand der tatsächlichen Bedienfolge finalisieren und vertonen; MP4 konvertieren und prüfen.
3. Pro Kapitel Dauer, Bild, Ton, Untertitel, Bedienung und Rolle prüfen. Erst abgenommene Dateien in den lokal ausgelieferten Videobestand übernehmen; keine Platzhalter als fertige Videos ausliefern.
4. Eine zentrale, statische Videohilfe mit thematischer Zuordnung zu den vorhandenen i-Buttons (PDF-Anleitung bleibt erhalten). Nur operative Seiten verlinken; Adminpanel/Ersteinrichtung unverändert. Unveröffentlichte Kapitel nicht als abspielbar darstellen. Lokale Wiedergabe ohne Internetzugriff.
5. Betroffene Markdown-Anwenderhilfen und fachliche Versionsübersicht im selben PR ergänzen, PDF/DOCX ausschließlich mit den vorhandenen Build-Skripten erzeugen, `node docs/checkDocsBuild.mjs` sowie Client-/Browserprüfungen durchführen.
6. Freigabe erst nach vollständiger Abnahme; PR bis dahin als Entwurf führen.

## Produktionsworkflow

`EINFO Videohilfe – Produktion` verwendet fünf voneinander unabhängige isolierte PostgreSQL/PostGIS-Testinstanzen
und zeichnet die 15 Kapitel mit der echten Clientoberfläche auf. Die fiktiven Antworten für Scan, Sprache, Mail und
Wetter werden ausdrücklich als Simulation bezeichnet; es werden keine externen Dienste kontaktiert. Deutsche
Sprachausgabe (eSpeak NG) und zeitlich zugeordnete WebVTT-Texte werden mit dem Video gemischt. Der Renderer prüft
Full-HD, Tonspur und Untertitel. Das MP4 enthält die Untertitelspur und zusätzlich wird eine VTT-Datei ausgeliefert.
Das Artefakt `videohilfe-gesamt` enthält alle erfolgreich erstellten Kapitel; bei Fehlern ist die CI rot.
Die endgültige Auslieferung in EINFO erfolgt erst nach Abnahme.
