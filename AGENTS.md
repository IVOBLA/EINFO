# AGENTS.md – verbindliche Regeln für Änderungen an ESAS/EINFO

Gilt für alle Mitwirkenden und Agenten (Claude, Codex usw.). Sprache der Oberfläche und Dokumentation:
österreichisches Deutsch (z. B. „Jänner“, „heuer“ nur in Zitaten). Fachbegriffe nach SKKM-Richtlinie und ÖBFV E-31.

## Arbeitsweise

- Genau ein offener PR je Arbeitsauftrag; nie direkt auf `main` committen, kein selbstständiger Merge.
- Nach jedem Commit CI abwarten und Codex-Review anfordern; Findings und Testfehler im selben PR beheben.
- PR-Beschreibung und Fortschritt der Arbeitspakete nach jedem Commit aktualisieren.
- Keine Lasttests (CI-Lastmatrix, Nachtlast, lokale Lastläufe) ohne ausdrückliche Freigabe des Anwenders starten;
  das Label `ap-backup-load-ready` nie selbst setzen.
- Bestehende Funktionen nicht erneut implementieren; Repository-Pattern und DRY beachten.
- Geänderte Anforderungen in `docs/ANFORDERUNGEN_AENDERUNGEN.md` festhalten.

## Dokumentationspflicht (im selben PR wie die Funktion)

1. **Bedienungsanleitungen:** Jede funktionale oder sichtbare Änderung in der zugehörigen Quelle unter
   `docs/hilfe/*.md` nachziehen (Bezeichnungen exakt wie in der Oberfläche, Rollenrechte, Verhalten im Normalbetrieb,
   bei aktivem und nach beendetem Stab). Entfernte Funktionen aus den Anleitungen entfernen.
2. **Nie nur PDF/DOCX ändern.** DOCX und PDF werden ausschließlich erzeugt:
   `npm install --no-save docx && node docs/build_hilfe.mjs` (LibreOffice nötig). Der Versions- und
   Dokumentationsstand („Version x, Stand MM/JJJJ“) ist in allen Hilfen gleich.
3. **Neue Seite:** braucht einen i-Button (`CornerHelpLogout helpHref="/Hilfe_….pdf"`) und eine eigene oder
   erweiterte Anleitung unter `docs/hilfe/`.
4. **Adminpanel:**
   - Jedes neue bedienbare Element (input, select, textarea, button, summary, a) erhält `data-help="<panel>.<name>"`
     und einen Eintrag in `client/src/components/admin/adminHelpControls.js` (Zweck, Wirkung, ggf. Bereich,
     Standard, Abhängigkeiten, Betrieb, Grund für Deaktivierung, Warnung).
   - Jeder neue Abschnitt (`AdminSection`, `BackupDetail`) erhält `helpId` und eine ausführliche Panel-Hilfe in
     `adminHelpPanels.js` mit allen neun Abschnitten (Zweck … Sicherheit).
   - Danach `node client/scripts/checkAdminHelp.mjs --inventory` und `node docs/build_hilfe.mjs Admin` ausführen
     (das Admin-Handbuch übernimmt die Panel-Hilfen automatisch).
5. **Versionsübersicht:** Geänderte oder neue Funktionen in
   `docs/versionsuebersicht/ESAS_Was_ist_neu_seit_Version_1_4.md` nachführen – **nur fachliche Änderungen**
   (keine technischen Details wie Datenbank, Installation, Tests; diese gehören in `docs/AENDERUNGEN_SEIT_V1_4.md`),
   keine Doppeleinträge, offene Punkte gesondert kennzeichnen und `node docs/build_versionsuebersicht.mjs` ausführen.
6. **Technische Dokumentation:** `docs/INSTALLATION.md` (danach `node docs/build_handbuch.mjs`),
   `API_DOKUMENTATION.md`, `docs/postgresql-full-restore.md`, `docs/notfallwiederherstellung.md` usw. aktuell halten.
   Keine Aussage dokumentieren, die nicht dem Code entspricht (Beispiel: vor einer Rücksicherung wird keine
   automatische Sicherung erstellt).

## Automatische Prüfungen (CI, Job „client“)

- `node client/scripts/checkAdminHelp.mjs --check-inventory` – 100 % Hoverhelp, alle Pflicht-Panels, keine
  verwaisten Texte, Inventar aktuell.
- `node docs/checkDocsBuild.mjs` – alle Hilfen und die Versionsübersicht nach der letzten Änderung neu erzeugt
  (`docs/generated-docs.json`), Hilfelinks der Anwendung gültig, einheitlicher Dokumentationsstand.
- `node --test client/test/adminHelp.test.mjs` – Hoverhelp-Logik und Positionierung.
