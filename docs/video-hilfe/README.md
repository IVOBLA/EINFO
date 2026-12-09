# ESAS/EINFO – Videohilfe für Stabspersonal

Arbeitsstand: 09.12.2026 · Basis: aktualisierte Anwenderhilfen (PR #994).

## Ziel und Abgrenzung

Die Videohilfe ergänzt (ersetzt nicht) die bestehenden PDF-Anleitungen. Sie zeigt ausschließlich die reguläre Bedienung durch Stabspersonal, in österreichischem Deutsch, an der unveränderten Originaloberfläche des jeweiligen Releases. Keine Administration, Installation, Systemkonfiguration, Datensicherung oder Wiederherstellung. Es werden ausschließlich fiktive Übungsdaten auf einer isolierten Testinstanz verwendet. Auf dem Stabsserver wird nicht aufgezeichnet oder gearbeitet.

## Produktionsplan

| Nr. | Kapitel / geplante Dauer | Rolle und Drehbuch (nach aktueller Anwenderhilfe) | Status |
|---|---|---|---|
| 01 | Anmeldung und Navigation (2 min) | S4: Anmeldung, Rollenanzeige, Navigation E/A/M/K/@/D/P entsprechend Berechtigung, Hilfe und Abmeldung. | Pilotaufnahme automatisiert; Abnahme offen |
| 02 | Einsatzstellenübersicht (5 min) | S2: Stab/BAWZ umschalten; Spalten, Zähler, Kachelarten, Suche, Statusseite. | offen |
| 03 | Einsatzstellen und Abschnitte (5 min) | S2: Einsatz/Abschnitt/freien Bereich anlegen, Abschnitt zuweisen, Details ändern, Status wechseln; Summen ohne Doppelzählung. | offen |
| 04 | Fahrzeuge, Feuerwehren, Mannschaft (5 min) | S2: ganze Feuerwehr zuweisen, einzelne Fahrzeuge verschieben, Mannschaftsstärke korrigieren, Abschnittsstärke prüfen. | offen |
| 05 | Meldestelle (5 min) | MS: + Eintrag anlegen, Info, Von, Kanal, Richtung, Betreff, Information/Auftrag, ergeht an; serverseitige Nr., ZU, speichern, Filter; LtStb: Maßnahmen/Bestätigung; MS: Erledigt. | Pilotaufnahme Meldung automatisiert; Rest offen |
| 06 | Meldezettel-Scan (4 min) | MS: Scan-Eingang JPEG/PNG/PDF, neue Meldung/erneuter Scan, sichere Werte und unsichere Vorschläge, Übernehmen, korrigieren, speichern; keine Vorschläge zur Protokollnummer. | offen |
| 07 | Spracheingabe (2 min) | MS/S3: Mikrofon, Diktat, Stopp, Audiotranskription prüfen, Übernehmen/Verwerfen; ETB analog. Nur bei freigeschalteter Funktion. | offen |
| 08 | Aufgabenboard (5 min) | LtStb/S4: Maßnahme über Pfeil „Aufgabe anlegen“ übergeben, Rolle/Frist/Notizen, Neu → In Bearbeitung → Erledigt, Rückmeldung und Meldungsbezug. | offen |
| 09 | Lagekarte (4 min) | S2: Karte öffnen, Einsatzstellen und Einheiten, Marker-Hover, manuelle Position, Kartenebenen; keine Konfiguration. | offen |
| 10 | Wetter und Pegelstände (4 min) | S2: Warnungen, Wetter an Einsatzstelle, Pegel/Trend interpretieren, Wetterlage zum Einsatz; keine Prognosegarantie. | offen |
| 11 | Protokolle (5 min) | Berechtigte Rolle/S3: Geschäftsbuch und Einsatztagebuch, Geschäftszahl und Bearbeitungshistorie, „Ins ETB übernehmen“, Anhänge, Export. | offen |
| 12 | Postfach (3 min) | S6/MS: empfangen, lesen, antworten, Anhänge, Meldung übernehmen, Mehrfachauswahl/Löschen nur mit Berechtigung; keine echten E-Mails. | offen |
| 13 | Dateiablage (3 min) | S3: Upload, Ordner, Dateien öffnen, Anhänge, ETB-Ordner, Freigaben gemäß Rolle. | offen |
| 14 | Kontakte (2 min) | S6: suchen, auswählen, Kontakte im Postfach verwenden und nur mit Recht bearbeiten. | offen |
| 15 | Durchgängige Übung (10 min) | MS/LtStb/S2/S3/S4: Hochwasserübung, Meldung → Lage → Kräfte → Maßnahmen → Aufgaben → Rückmeldung → ETB. | offen |

Geplante Gesamtdauer: 64 Minuten. Die Pilotaufnahmen sind kürzer und ausdrücklich keine fertigen Schulungsfilme.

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

## Pilotworkflow

`EINFO Videohilfe – Pilotaufnahme` verwendet die bereits vorhandene isolierte PostgreSQL/PostGIS-Testumgebung.
Er erstellt die Rohvideos zu Anmeldung und neuer Meldung mit der echten Clientoberfläche sowie zeitlich
zugeordnete WebVTT-Texte. Das Ergebnis wird als geschütztes GitHub-Actions-Artefakt zur Prüfung angeboten.
Noch keine Vertonung, finale Schnitte oder Integration in den Anwenderbetrieb.
