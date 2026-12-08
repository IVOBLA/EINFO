// Groß-/Kleinschreibung für die Browser-Spracherkennung (Chrome/Edge liefern Deutsch weitgehend klein)
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildIndex } from "../src/utils/wordlist.js";
import { fixSpeechCasing, lookupCase } from "../src/utils/speechCasing.js";

const index = buildIndex(["Beginn", "Bezeichnung", "Maßnahmen", "Buch", "kurze", "Kurze", "Essen", "essen", "wird", "Wird",
  "verwendet", "Fahrzeuge", "zwei", "Sandsäcke", "bitte", "Bitte", "informieren", "Brand", "Text", "Textes"]);

test("Wortliste: Schreibweisen", () => {
  assert.equal(lookupCase(index, "beginn"), "upper");
  assert.equal(lookupCase(index, "verwendet"), "lower");
  assert.equal(lookupCase(index, "essen"), "both");
  assert.equal(lookupCase(index, "geschäftsbuch"), null);
});

test("Satzanfang, Hauptwörter, Zusammensetzungen, Stabsfunktionen", () => {
  assert.equal(
    fixSpeechCasing("kurze bezeichnung sonst wird der beginn des meldetextes verwendet und die maßnahmen des geschäftsbuch", index, { sentenceStart: true }),
    "Kurze Bezeichnung sonst wird der Beginn des Meldetextes verwendet und die Maßnahmen des Geschäftsbuch");
  assert.equal(fixSpeechCasing("zwei fahrzeuge. bitte s3 und ltstb informieren", index, { sentenceStart: false }),
    "zwei Fahrzeuge. Bitte S3 und LtStb informieren");
  assert.equal(fixSpeechCasing("zum essen und wir essen", index), "zum Essen und wir essen", "beide Schreibweisen: groß nur nach Artikel");
  assert.equal(fixSpeechCasing("Wird", index), "Wird", "beide Schreibweisen ohne Artikel: bleibt wie erkannt");
  assert.equal(fixSpeechCasing("Verwendet", index), "verwendet", "nur klein in der Wortliste");
});

test("Ohne Wortliste nur Satzanfänge; Abkürzungen und Zahlen bleiben", () => {
  assert.equal(fixSpeechCasing("brand in der halle. zwei verletzte", null, { sentenceStart: true }), "Brand in der halle. Zwei verletzte");
  assert.equal(fixSpeechCasing("kfz FF-Feldkirchen B93 km 12", index), "kfz FF-Feldkirchen B93 km 12");
});
