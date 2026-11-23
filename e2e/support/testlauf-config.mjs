// Gemeinsame Playwright-Einstellungen für das Nachspielen des Übungslaufs ESAS v1.4:
// EIN Worker je aktiver Stelle (MS, LtStb, S1–S5) → alle laufen gleichzeitig und unsynchron.
// Danach (Projekt-Abhängigkeit) wertet ein einzelner Test das Gesamtergebnis aus.
// Nur Stellen, die im echten Übungslauf aktiv im System gearbeitet haben (Auswertung der Historie/Logs): MS, Leiter Stab, S1–S5.
// Nicht dabei: Admin (nur Einrichtung), S6, LtStb-Stv (haben nie angemeldet gearbeitet).
export const ROLLEN = ["MS", "LTSTB", "S1", "S2", "S3", "S4", "S5"];

export function testlaufConfig(base) {
  return {
    ...base,
    testIgnore: undefined,
    fullyParallel: true,
    workers: ROLLEN.length,
    timeout: 900_000,
    projects: [
      { name: "rollen", testMatch: /03b-testlauf-rollen\.spec\.mjs/ },
      { name: "auswertung", testMatch: /03c-testlauf-auswertung\.spec\.mjs/, dependencies: ["rollen"] },
    ],
  };
}
