// client/test/adminHelp.test.mjs – AP8: Hoverhelp des Adminpanels (läuft in der CI, Job "client")
import test from "node:test";
import assert from "node:assert/strict";
import { checkAdminHelp } from "../scripts/checkAdminHelp.mjs";
import { controlHelpFor, controlsOfPanel, PANEL_HELP } from "../src/components/admin/adminHelpTexts.js";
import { placeFloating } from "../src/components/admin/adminHelpPosition.js";

test("jedes Adminpanel-Control und jedes Panel hat eine Hilfe (100 %)", () => {
  const { errors, stats } = checkAdminHelp();
  assert.deepEqual(errors, []);
  assert.equal(stats.controlsWithHelp, stats.controls);
  assert.ok(stats.controls > 400, "Inventar unvollständig gescannt");
});

test("dynamische Schlüssel fallen auf den Präfix-Rückfall zurück", () => {
  assert.equal(controlHelpFor("weathersettings.thresholds").title, "Schwellwerte");
  assert.equal(controlHelpFor("pegelsettings.unbekannt").title, "Pegel-Einstellung");
  assert.equal(controlHelpFor("gibt.es.nicht"), null);
  assert.match(controlHelpFor("chatbot-behavior.ragTopK").range, /1–100/);
});

test("Panel-Hilfe listet die Bedienelemente des Panels", () => {
  assert.ok(controlsOfPanel("backup-external").some(([k]) => k.startsWith("backup-gpg.")));
  assert.ok(controlsOfPanel("users").length >= 5);
  assert.ok(PANEL_HELP["mail-rules"].funktion.includes("Mindestpunktzahl"));
});

test("Hilfe wird nie abgeschnitten: Platzierung bleibt im sichtbaren Bereich", () => {
  const vp = { width: 400, height: 300 };
  const below = placeFloating({ left: 10, top: 20, width: 20, height: 20, bottom: 40 }, { width: 300, height: 100 }, vp);
  assert.equal(below.placement, "bottom");
  assert.ok(below.left >= 8 && below.left + 300 <= 392);
  const above = placeFloating({ left: 380, top: 260, width: 20, height: 20, bottom: 280 }, { width: 300, height: 100 }, vp);
  assert.equal(above.placement, "top");
  assert.ok(above.top >= 8);
  const tall = placeFloating({ left: 10, top: 140, width: 20, height: 20, bottom: 160 }, { width: 300, height: 1000 }, vp);
  assert.ok(tall.maxHeight <= 300 && tall.maxHeight >= 80, "zu hohe Hilfe wird scrollbar begrenzt");
});
