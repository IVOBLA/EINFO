import test from "node:test";
import assert from "node:assert/strict";
import { cleanWhisperText } from "../utils/whisperText.js";

test("Phantomtexte bei Stille werden verworfen", () => {
  for (const t of ["Danke.", " [MUSIK] ", "Danke. [MUSIK]", "(Musik)", "♪ ♪", "Danke. Danke. Danke.",
    "Untertitel im Auftrag des ZDF, 2020", "Untertitelung des ZDF für funk, 2017", "Vielen Dank fürs Zuschauen!",
    "Untertitel der Amara.org-Community", "Vielen Dank.", "[BLANK_AUDIO]", "(leise Musik)", "*Applaus*"]) {
    assert.equal(cleanWhisperText(t), "", t);
  }
});

test("Echter Text bleibt erhalten, Markierungen werden entfernt", () => {
  assert.equal(cleanWhisperText("  Brand in   Feldkirchen \n"), "Brand in Feldkirchen");
  assert.equal(cleanWhisperText("[MUSIK] Zwei Fahrzeuge vor Ort."), "Zwei Fahrzeuge vor Ort.");
  assert.equal(cleanWhisperText("Danke für die Rückmeldung, Pumpe läuft."), "Danke für die Rückmeldung, Pumpe läuft.");
  assert.equal(cleanWhisperText("Ja."), "Ja.");
  // Inhalt in Klammern ist kein Geräusch und muss bleiben (Codex-Review)
  assert.equal(cleanWhisperText("Patient (45, bewusstlos) wird übergeben."), "Patient (45, bewusstlos) wird übergeben.");
  assert.equal(cleanWhisperText("Einsatzstelle [B 93] gesperrt *dringend*"), "Einsatzstelle [B 93] gesperrt *dringend*");
  assert.equal(cleanWhisperText("[BLANK_AUDIO] Pumpe läuft. (Hintergrundgeräusche)"), "Pumpe läuft.");
});

test("Geräuschbeschreibungen zwischen Sternchen und Einsatzgeräusche werden entfernt", () => {
  assert.equal(cleanWhisperText("wer ist des? *Hupen* betreff Geschäftsbuch."), "wer ist des? betreff Geschäftsbuch.");
  for (const t of ["*Hupen*", "*Telefon klingelt*", "*Sirene heult*", "*Martinshorn*", "[Sirene]", "(Hupen)", "(Funkrauschen)", "*Hupe* *Wind*"])
    assert.equal(cleanWhisperText(t), "", t);
  assert.equal(cleanWhisperText("Pumpe läuft *dringend* nachfüllen"), "Pumpe läuft *dringend* nachfüllen");
  assert.equal(cleanWhisperText("Sirene in Tiebel ausgelöst."), "Sirene in Tiebel ausgelöst.", "ohne Klammern ist es Inhalt");
  // Klammern mit weiteren Wörtern sind Inhalt (Codex-Review)
  assert.equal(cleanWhisperText("Pumpe (Motor defekt) austauschen."), "Pumpe (Motor defekt) austauschen.");
  assert.equal(cleanWhisperText("Lage ruhig (kein Wind)."), "Lage ruhig (kein Wind).");
  assert.equal(cleanWhisperText("Sirene (Sirene Nord ausgefallen) prüfen"), "Sirene (Sirene Nord ausgefallen) prüfen");
});
