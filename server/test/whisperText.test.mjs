import test from "node:test";
import assert from "node:assert/strict";
import { cleanWhisperText } from "../utils/whisperText.js";

test("Phantomtexte bei Stille werden verworfen", () => {
  for (const t of ["Danke.", " [MUSIK] ", "Danke. [MUSIK]", "(Musik)", "♪ ♪", "Danke. Danke. Danke.",
    "Untertitel im Auftrag des ZDF, 2020", "Untertitelung des ZDF für funk, 2017", "Vielen Dank fürs Zuschauen!",
    "Untertitel der Amara.org-Community", "Vielen Dank."]) {
    assert.equal(cleanWhisperText(t), "", t);
  }
});

test("Echter Text bleibt erhalten, Markierungen werden entfernt", () => {
  assert.equal(cleanWhisperText("  Brand in   Feldkirchen \n"), "Brand in Feldkirchen");
  assert.equal(cleanWhisperText("[MUSIK] Zwei Fahrzeuge vor Ort."), "Zwei Fahrzeuge vor Ort.");
  assert.equal(cleanWhisperText("Danke für die Rückmeldung, Pumpe läuft."), "Danke für die Rückmeldung, Pumpe läuft.");
  assert.equal(cleanWhisperText("Ja."), "Ja.");
});
