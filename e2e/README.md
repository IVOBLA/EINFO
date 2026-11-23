# ESAS/EINFO – Playwright-Tests (verkürzter Testlauf)

Basis: Fehlerbilder und Anforderungen aus dem ersten Testlauf mit ESAS v1.4.

| Datei | Prio | Inhalt |
|---|---|---|
| `tests/01-protokolle-alle-stellen` | 1 | Jede Stelle (LtStb, LtStbStv, S1–S6, MS) legt Eingang + Ausgang über die Oberfläche an; Pflichtfelder, Doppelklick, Nur-Lesen, Bestätigung, Auto-Aufgaben |
| `tests/02-parallel-asynchron` | 1 | **Alle Stellen gleichzeitig, aber nicht synchron** (eigener Browser-Kontext, eigenes Tempo); nichts geht verloren, Nummern eindeutig/lückenlos, Übersicht nie leer (Regression „0 Protokolle") |
| `tests/03-simulation-verkuerzt` | 1 | Hochwasser-Verlauf verkürzt: MS → LtStb (bestätigt, Aufträge) → S2 (Einsatzstellen) → S1/S3–S6 (Aufgaben Neu → In Bearbeitung → Erledigt) |
| `tests/04-uebersichten` | 1 | Meldungsübersicht (Anzahl/Spalten/Sortierung/Suche/Offen-Alle/Priorität/Live-Update/Fehlertoleranz), Einsatzboard, Aufgaben-Board jeder Stelle |
| `tests/05-performance` | 2 | API-Latenz, Nutzlast, Schreiblast, UI-Hänger, 10 Clients parallel, langsames Netz; Messwerte in `perf-report.json` |

## Zugangsdaten zentral
Alle Benutzer/Rollen/Passwörter stehen **nur** in `config/credentials.json`.
Ohne Dateiänderung überschreiben: `E2E_CREDENTIALS_FILE=/pfad/eigene.json`, `E2E_USER_<KEY>`, `E2E_PASS_<KEY>`, `E2E_MASTER_KEY` (KEY = ADMIN, MS, LTSTB, LTSTBSTV, S1…S6, VIEWER).

## Ausführen
```bash
cd e2e && npm install        # einmalig
npx playwright test          # alles (startet isolierten Testserver, eigener Datenordner, Port 4141)
npx playwright test --grep @prio1
npx playwright test --grep @perf
```
- Der Testserver nutzt **nie** `server/data` (temporäres Server-Root, `support/start-server.mjs`); `server/dist` bleibt unangetastet (Client-Build nach `e2e/.build/dist`, neu bauen mit `E2E_REBUILD=1`).
- Browser: systemweiter Chrome (`channel: chrome`), alternativ `E2E_CHROME_PATH=/usr/bin/chromium`.
- Gegen laufende Instanz: `E2E_NO_SERVER=1 E2E_BASE_URL=http://host:4000` (Achtung: legt Testdaten/-benutzer an).
- Performance-Budgets skalieren: `E2E_PERF_FACTOR=2`, Bestandsgröße `E2E_PERF_N=600`, Clients `E2E_PERF_CLIENTS=20`.
