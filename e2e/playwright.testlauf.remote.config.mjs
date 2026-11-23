// Nachspielen des Übungslaufs von einem entfernten Testclient gegen eine laufende Instanz:  npm run test:testlauf:remote
import { defineConfig } from "@playwright/test";
import remote from "./playwright.remote.config.mjs";
import { testlaufConfig } from "./support/testlauf-config.mjs";

export default defineConfig({ ...testlaufConfig(remote), outputDir: "test-results-remote", reporter: [["list"], ["./support/ergebnis-reporter.mjs", { outputFolder: "ergebnis-remote" }]] });
