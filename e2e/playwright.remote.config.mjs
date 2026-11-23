// Konfiguration für den Lauf von einem ENTFERNTEN Testclient (z. B. Windows-PC) gegen eine laufende ESAS-Instanz.
// Es wird KEIN lokaler Server gestartet und KEIN Client gebaut → auf dem Testclient genügt der Ordner e2e/
// (npm install + Chrome). Aufruf: npm run test:remote   (Performance separat: npm run test:remote:perf)
import { defineConfig } from "@playwright/test";
import base from "./playwright.config.mjs";
import { REMOTE_BASE_URL } from "./support/credentials.mjs";

const url = process.env.E2E_BASE_URL || REMOTE_BASE_URL;
if (!url) throw new Error("Keine Ziel-URL: remoteBaseUrl in config/credentials.json setzen oder E2E_BASE_URL angeben.");

// Die Worker erben diese Variablen (support/helpers.mjs liest E2E_BASE_URL beim Laden).
process.env.E2E_BASE_URL = url;
process.env.E2E_REMOTE = "1";
// Über das Internet/WLAN sind die Latenzen höher: Budgets großzügiger, kleinerer Bestand (schreibt in das Zielsystem!).
process.env.E2E_PERF_FACTOR ??= "3";
process.env.E2E_PERF_N ??= "100";
process.env.E2E_PERF_CLIENTS ??= "5";

export default defineConfig({
  ...base,
  webServer: undefined, // nie einen lokalen Server starten
  timeout: 90_000,
  expect: { timeout: 15_000 },
  outputDir: "test-results-remote",
  reporter: [["list"], ["./support/ergebnis-reporter.mjs", { outputFolder: "ergebnis-remote" }], ["html", { open: "never", outputFolder: "playwright-report-remote" }]],
  use: {
    ...base.use,
    baseURL: url,
    actionTimeout: 20_000,
    navigationTimeout: 30_000,
    ignoreHTTPSErrors: process.env.E2E_IGNORE_HTTPS === "1",
  },
});
