import { defineConfig } from "@playwright/test";
import { randomUUID } from "node:crypto";
import os from "node:os";
import path from "node:path";

// Shared only with the fresh local test-server launcher and workers.
if (process.env.E2E_CORE_SQL !== "1" && process.env.E2E_REALISTIC_MODE && process.env.E2E_PERF_FIXTURE === "1") {
  process.env.E2E_JOURNAL_MANIFEST ??= path.join(os.tmpdir(), "einfo-journal-" + randomUUID() + ".txt");
}

const PORT = Number(process.env.E2E_PORT || 4141);
export const BASE_URL = process.env.E2E_BASE_URL || `http://localhost:${PORT}`;
// Gegen eine bereits laufende Instanz testen (z. B. Staging-NUC): E2E_BASE_URL=http://host:4000 E2E_NO_SERVER=1
const startServer = process.env.E2E_NO_SERVER !== "1";

export default defineConfig({
  testDir: "./tests",
  // Das Nachspielen (03b/03c) braucht einen Worker je Stelle → eigene Konfiguration (npm run test:testlauf)
  testIgnore: /03[bc]-testlauf/,
  globalSetup: "./support/global-setup.mjs",
  // Tests teilen sich EINEN Server/Datenbestand → Dateien nacheinander; Parallelität entsteht
  // bewusst INNERHALB der Tests (mehrere Browser-Kontexte = mehrere Stabsstellen).
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [["list"], ["./support/ergebnis-reporter.mjs", { outputFolder: "ergebnis" }], ["json", { outputFile: "test-results/report.json" }], ["html", { open: "never", outputFolder: "playwright-report" }]],
  outputDir: "test-results",
  use: {
    baseURL: BASE_URL,
    actionTimeout: 15_000,
    navigationTimeout: 20_000,
    locale: "de-AT",
    timezoneId: "Europe/Vienna",
    viewport: { width: 1500, height: 900 },
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    // Systemweiter Chrome (kein Browser-Download nötig). Alternativ: E2E_CHROME_PATH=/usr/bin/chromium
    channel: process.env.E2E_CHROME_PATH ? undefined : "chrome",
    launchOptions: process.env.E2E_CHROME_PATH ? { executablePath: process.env.E2E_CHROME_PATH } : {},
  },
  webServer: startServer
    ? {
        command: "node support/start-server.mjs",
        url: `${BASE_URL}/api/user/master/state`,
        reuseExistingServer: process.env.E2E_REUSE === "1",
        timeout: 240_000,
        ...(process.platform!=="win32"?{gracefulShutdown:{signal:"SIGTERM",timeout:45000}}:{}),
        stdout: "pipe",
        stderr: "pipe",
        env: { E2E_PORT: String(PORT) },
      }
    : undefined,
});
