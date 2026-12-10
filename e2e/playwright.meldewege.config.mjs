import {defineConfig} from "@playwright/test";
import base from "./playwright.video-hilfe.config.mjs";
// The CI-only isolation guard of the existing video config remains mandatory.
export default defineConfig({...base,testDir:"./meldewege",timeout: 900_000,outputDir:"test-results/meldewege-test",use:{...base.use,viewport:{width:1920,height:1080}}});
