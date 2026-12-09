// Leeres Meldeformular: keine vorgedruckte Bestätigung durch den LtStb
import { test } from "node:test";
import assert from "node:assert/strict";
import { sheetHtml } from "../utils/protocolSheetHtml.mjs";

test("Leerformular: Bestätigungszeile ohne LtStb, mit Linie zum Abzeichnen", () => {
  for (const scan of [null, { sheetId: "leerformular", qrSvg: null }]) {
    const html = sheetHtml({ infoTyp: "__blank__" }, "", "blank", scan);
    assert.doesNotMatch(html, /Leiter Stab/);
    assert.match(html, /Bestätigt durch: <span class="ea-sign"><\/span>/);
  }
});

test("Gedruckte Meldung ohne Bestätigung: Hinweis auf LtStb bleibt", () => {
  const html = sheetHtml({ infoTyp: "Auftrag", information: "x" }, "S2", 5, null);
  assert.match(html, /Bestätigt durch: LtStb \(Leiter Stab\)/);
});
