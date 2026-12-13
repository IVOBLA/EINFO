# Fortschreibung Kapitel 10 – Lagekarte ↔ Einsatzboard
Stand 13.12.2026 · PR #1012 · Branch claude/lagekarte-bidirektional-20261212

Hinweis: Das ursprüngliche Projektdokument mit Kapiteln 1–9 war im PR-Head nicht versioniert und in den
bereitgestellten Unterlagen nicht enthalten. Diese Ergänzung dokumentiert ausschließlich den neuen Umsetzungsstand,
ohne den Inhalt der fehlenden Originaldatei zu rekonstruieren.

## 10. Umsetzungsstand
- C1–C7 aus dem ursprünglichen Arbeitsauftrag bleiben erhalten. Core-Version 29, kein Bundle-Update, keine Hilfevideos.
- Schnitt verarbeitet die tatsächliche Geoman-Ergebnisgeometrie (einschließlich Innenring); native Teilflächen werden
  zu einer verknüpften Geometrie zusammengeführt; kein Löschhinweis.
- Bereits beschriftete native Objekte werden unter Erhalt ihrer Eigenschaften direkt geändert. Fallback für native
  Neuerstellung über den Originalimport; Popup, Sperre und serialisierbare Optionen werden übernommen.
- Schreibende Kontextmenüeinträge verwenden das bestehende serverseitige Einsatzboard-Bearbeitungsrecht.
- HTTP-Integration A07, A15 (Archivierung/Reset/Initialsetup), A17 lokal mit PostgreSQL 16.16 + PostGIS 3.7 bestanden.
- Lokaler isolierter Browser-Test mit gecachtem Bundle und simuliertem ESAS-Lesemodell: Schnitt, zweiter Browser,
  Popup/Sperre bei Umbenennung bestanden. Echte PostgreSQL-Playwright- und Sicherungsnachweise über CI ergänzen.
- A15 Sicherung/Rücksicherung: zusätzlicher Nachweis im bestehenden realen Restore-Test implementiert.
- A18: automatische/manuelle Exporte mit Verknüpfungen als Browser-Regressionstest ergänzt.
- Dokumentgeneratoren für Hilfe/Versionsübersicht ausgeführt; Inventar- und Buildprüfung bestanden.
- A11/A12: unabhängige Original-Lagekarte nicht geprüft, Prüfpaket für den Anwender bereitgestellt.
- Punkt-Symbole mit vorhandener nativer Beschriftung: Beschriftung am Hilfsmarker ändern; Symbol und Drehung bleiben.
  Bei Symbolen ohne native Beschriftung bleibt die Einschränkung bestehen.
- Lasttests nur nach ausdrücklicher Freigabe. Hilfevideos 03/09 bleiben unverändert und werden später nachgezogen.
- PR bleibt Entwurf; Merge dem Anwender vorbehalten.
