// Nachspielen des Übungslaufs gegen einen lokal gestarteten Testserver:  npm run test:testlauf
import { defineConfig } from "@playwright/test";
import base from "./playwright.config.mjs";
import { testlaufConfig } from "./support/testlauf-config.mjs";

export default defineConfig(testlaufConfig(base));
