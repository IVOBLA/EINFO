import { LAUF_TIMEOUT_MS, personenVon } from "./laufzeit.mjs";

// Gemeinsame Playwright-Einstellungen für das Nachspielen des Übungslaufs ESAS v1.4:
// EIN Worker je PERSON (MS: 3 Personen, LtStb, S1–S5: je 1) → alle laufen gleichzeitig und unsynchron.
// Danach (Projekt-Abhängigkeit) wertet ein einzelner Test das Gesamtergebnis aus.
// Nur Stellen, die im echten Übungslauf aktiv im System gearbeitet haben (Auswertung der Historie/Logs): MS, Leiter Stab, S1–S5.
// Nicht dabei: Admin (nur Einrichtung), S6, LtStb-Stv (haben nie angemeldet gearbeitet).
export const ROLLEN = ["MS", "LTSTB", "S1", "S2", "S3", "S4", "S5"];

/** Eine Person = ein Worker: { key: Rolle, nr: 1-basiert, anzahl: Personen der Stelle, name: Anzeigename, z. B. "MS-2" } */
export const PERSONEN_LISTE = ROLLEN.flatMap((key) =>
  Array.from({ length: personenVon(key) }, (_, i) => ({ key, nr: i + 1, anzahl: personenVon(key), name: personenVon(key) > 1 ? `${key}-${i + 1}` : key })));

export function testlaufConfig(base) {
  return {
    ...base,
    testIgnore: undefined,
    fullyParallel: true,
    // Neun parallele Browser über die gesamte Übung. Die laufende Aufnahme
    // der DOM-Bäume und Bildschirmbilder belastet den gemeinsamen CI-Runner.
    // Aktionsspur und abschließende Fehlerbilder bleiben erhalten.
    ...(process.env.CI ? {use:{...base.use,trace:{mode:"retain-on-failure",screenshots:false,snapshots:false}}} : {}),
    workers: PERSONEN_LISTE.length,
    timeout: LAUF_TIMEOUT_MS, // aus Spielzeit + Wartephasen abgeleitet (support/laufzeit.mjs)
    projects: [
      { name: "rollen", testMatch: /03b-testlauf-rollen\.spec\.mjs/ },
      { name: "auswertung", testMatch: /03c-testlauf-auswertung\.spec\.mjs/, dependencies: ["rollen"] },
    ],
  };
}
