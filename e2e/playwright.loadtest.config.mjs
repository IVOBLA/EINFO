import {defineConfig} from "@playwright/test";

export default defineConfig({
  testDir: "./tests",
  testMatch: "08-realistic-load.spec.mjs",
  outputDir: process.env.EINFO_TARGET_RUN ? process.env.EINFO_TARGET_RUN + "/discard" : undefined,
  workers: 1,
  retries: 0,
  reporter: "line",
  use: {trace: "off", screenshot: "off", video: "off"}
});
