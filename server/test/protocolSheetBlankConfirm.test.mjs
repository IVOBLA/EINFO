// Bestätigungszeile im Druck: ohne Bestätigung nur „Bestätigt durch:“ mit Linie – kein vorgedruckter LtStb
import { test } from "node:test";
import assert from "node:assert/strict";
import { sheetHtml } from "../utils/protocolSheetHtml.mjs";

const SIGN = /Bestätigt durch: <span class="ea-sign"><\/span>/;

test("Leerformular: Bestätigungszeile ohne LtStb, mit Linie zum Abzeichnen", () => {
  for (const scan of [null, { sheetId: "leerformular", qrSvg: null }]) {
    const html = sheetHtml({ infoTyp: "__blank__" }, "", "blank", scan);
    assert.doesNotMatch(html, /Leiter Stab/);
    assert.match(html, SIGN);
  }
});

test("Gedruckte Meldung ohne Bestätigung (Druck aus der Meldestelle): nur „Bestätigt durch:“", () => {
  const html = sheetHtml({ infoTyp: "Auftrag", information: "x" }, "S2", 5, null);
  assert.doesNotMatch(html, /Leiter Stab/);
  assert.match(html, SIGN);
});

test("Bestätigte Meldung: Bestätigung wird gedruckt", () => {
  const html = sheetHtml({ infoTyp: "Auftrag", otherRecipientConfirmation: { confirmed: true, by: "Huber", byRole: "LTSTB", at: Date.UTC(2026, 11, 9, 7, 30) } }, "S2", 5, null);
  assert.match(html, /Bestätigt durch: Huber \(Leiter Stab\)/);
  assert.doesNotMatch(html, /ea-sign"><\/span>/);
});

test("Manuell abgezeichnet / direkt kommuniziert: Text statt Linie", () => {
  const ms = sheetHtml({ infoTyp: "Auftrag", msManualLtStbConfirmation: { confirmed: true, by: "Meier", at: Date.UTC(2026, 11, 9, 7, 30) } }, "S2", 5, null);
  assert.match(ms, /Der Benutzer Meier bestätigt, dass der LtStb manuell abgezeichnet hat!/);
  assert.doesNotMatch(ms, /class="ea-sign"/);
});
