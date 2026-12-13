# Fortschreibung Kapitel 10 – Lagekarte ↔ Einsatzboard
Stand 13.12.2026 · PR #1012 · Branch claude/lagekarte-bidirektional-20261212

Hinweis: Das ursprüngliche Projektdokument mit Kapiteln 1–9 war im PR-Head nicht versioniert und in den
bereitgestellten Unterlagen nicht enthalten. Diese Ergänzung dokumentiert ausschließlich den neuen Umsetzungsstand,
ohne den Inhalt der fehlenden Originaldatei zu rekonstruieren.

## 10. Umsetzungsstand
- C1–C7 aus dem ursprünglichen Arbeitsauftrag bleiben erhalten. Core-Version 29, kein Bundle-Update, keine Hilfevideos.
- Schnitt verarbeitet die tatsächliche Geoman-Ergebnisgeometrie (einschließlich Innenring); native Teilflächen werden
  zu einer verknüpften Geometrie zusammengeführt; Wiedereinhängen erst nach Abschluss des Geoman-Ereignisses.
  Ein echter PostgreSQL-Playwright-Test mit zwei Browsern bestätigt Innenring, genau eine verknüpfte Fläche,
  keinen Löschhinweis und Popup/Sperre bei der ESAS-Umbenennung. Ein weiterer echter Zweibrowser-Test
  bestätigt zudem einen Schnitt mit zwei getrennten Teilflächen als MultiPolygon sowie den Popup-Erhalt
  direkt beim Schnitt.
- Bereits beschriftete native Objekte werden unter Erhalt ihrer Eigenschaften direkt geändert. Fallback für native
  Neuerstellung über den Originalimport; Popup, Sperre und serialisierbare Optionen werden übernommen.
- Schreibende Kontextmenüeinträge verwenden das bestehende serverseitige Einsatzboard-Bearbeitungsrecht.
- HTTP-Integration A07, A15 (Archivierung/Reset/Initialsetup), A17 lokal mit PostgreSQL 16.16 + PostGIS 3.7 bestanden.
- Lokaler isolierter Browser-Test mit gecachtem Bundle und simuliertem ESAS-Lesemodell: Schnitt, zweiter Browser,
  Popup/Sperre bei Umbenennung bestanden.
- A15 Sicherung/Rücksicherung: realer PostgreSQL-Restore-Test lokal bestanden (persistenter ext4-Paketspeicher).
- A07: lesende Stabsstelle ohne ESAS-Anlegen/Verknüpfen im Browser bestanden.
- A18: automatische/manuelle Exporte mit Verknüpfungen als Browser-Regressionstest lokal bestanden;
  zusätzlich WMS-Ebenen, Startansicht-Bedienelement, Wetter-/Pegel-Schalter, Hover nachgewiesen.
  Automatische Sicherung und Verknüpfungsimport koordinieren die Verwendung des nativen Dialogs.
- Codex-Fortschreibung: native Benutzergruppen vor ergänzendem Import per Savepoint sichern und mit
  ihren gruppierten Objekten samt Sichtbarkeit, Popup und vollständiger Flächengeometrie wiederherstellen.
  Beim Schnitt Gruppenmitgliedschaft über native Gruppenaktion registrieren. Die beiden neuen
  PostgreSQL-Playwright-Regressionstests (sichtbare/ausgeblendete Gruppe, Schnitt) bestanden.
- Native URL-Intervallimporte bleiben bei ergänzendem Import unter ihrer ursprünglichen Gruppen-ID
  einmalig registriert; ID-Lücken vorübergehend mit eigenen leeren Platzhaltern auffüllen und diese nativ entfernen.
  Browser-Test mit gelöschter Zwischen-Gruppe, einem Abruf und anschließender Löschung ohne weitere Abrufe bestanden.
  Nicht durch den nativen Savepoint darstellbare Gruppen werden nicht automatisch durch einen Import zerstört.
- Gesamter Lagekarte-Playwright-Lauf vor dem zusätzlichen Intervall-/MultiPolygon-Nachweis: 12/12 bestanden.
- Dokumentgeneratoren für Hilfe/Versionsübersicht ausgeführt; Inventar- und Buildprüfung bestanden.
- A11/A12: unabhängige Original-Lagekarte nicht geprüft. Aktualisiertes Prüfpaket aus tatsächlichem
  PostgreSQL-Playwright-Originalexport mit und ohne esasLink für den Anwender bereitgestellt.
- Punkt-Symbole mit vorhandener nativer Beschriftung: Beschriftung am Hilfsmarker ändern; Symbol und Drehung bleiben.
  Browser-Regressionstest bestanden. Bei Symbolen ohne native Beschriftung bleibt die Einschränkung bestehen.
- Lasttests nur nach ausdrücklicher Freigabe. Hilfevideos 03/09 bleiben unverändert und werden später nachgezogen.
- PR bleibt Entwurf; Merge dem Anwender vorbehalten.
