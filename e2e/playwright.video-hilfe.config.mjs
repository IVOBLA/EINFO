import { defineConfig } from "@playwright/test";
import base from "./playwright.config.mjs";

// Recording a tutorial must never write to a real server or a reused test DB.
if (process.env.GITHUB_ACTIONS !== "true" ||
    process.env.E2E_CORE_SQL !== "1" || process.env.E2E_CI_CONTACTS_DB !== "1" ||
    process.env.E2E_BASE_URL || process.env.E2E_DATA_DIR ||
    process.env.E2E_REUSE === "1" || process.env.E2E_NO_SERVER === "1" ||
    process.env.E2E_PERF_FIXTURE === "1" || process.env.E2E_LOCAL_LOAD === "1" ||
    process.env.E2E_CREDENTIALS_FILE || process.env.E2E_PROVISION === "0") {
  throw new Error("Videohilfe ausschließlich im frischen isolierten SQL-CI-Testserver aufzeichnen.");
}

export default defineConfig({
  ...base,
  testDir: "./video-hilfe",
  testIgnore: [],
  timeout: 360_000,
  reporter: [["list"]],
  outputDir: "test-results/video-hilfe",
  use: {
    ...base.use,
    viewport: { width: 1920, height: 1080 },
    trace: "off",
    screenshot: "off",
  },
});
