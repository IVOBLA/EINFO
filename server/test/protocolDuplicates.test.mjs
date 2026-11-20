import test from "node:test";
import assert from "node:assert/strict";
import {
  getDuplicateWindowMinutes,
  sanitizeClientRequestId,
  normalizeAnvonForCompare,
  findByClientRequestId,
  findContentDuplicate,
} from "../utils/protocolDuplicates.mjs";

const T0 = Date.parse("2026-11-19T14:09:48.911Z"); // NR 63 im Testlauf

const entry = (nr, tsOffsetMs, extra = {}) => ({
  nr,
  id: `id-${nr}`,
  anvon: "Von: LTSTB, S4",
  infoTyp: "Auftrag",
  information: "Anforderung Grossraumpumpe, Hochwasserschutz, Tauchpumpen",
  uebermittlungsart: { kanalNr: "", ein: true, aus: false },
  history: [{ ts: T0 + tsOffsetMs, action: "create", by: "MS1" }],
  meta: { createdByRole: "MS" },
  ...extra,
});

const candidate = (extra = {}) => {
  const { nr, id, history, meta, ...rest } = entry(0, 0, extra);
  return rest;
};

test("Zeitfenster: Standard 10 Minuten, 0 deaktiviert, ungültig -> Standard", () => {
  assert.equal(getDuplicateWindowMinutes({}), 10);
  assert.equal(getDuplicateWindowMinutes({ PROTOCOL_DUPLICATE_WINDOW_MIN: "0" }), 0);
  assert.equal(getDuplicateWindowMinutes({ PROTOCOL_DUPLICATE_WINDOW_MIN: "30" }), 30);
  assert.equal(getDuplicateWindowMinutes({ PROTOCOL_DUPLICATE_WINDOW_MIN: "abc" }), 10);
});

test("clientRequestId wird bereinigt", () => {
  assert.equal(sanitizeClientRequestId("a1b2-c3:d4.e5_f6"), "a1b2-c3:d4.e5_f6");
  assert.equal(sanitizeClientRequestId("  "), "");
  assert.equal(sanitizeClientRequestId("<script>"), "");
  assert.equal(sanitizeClientRequestId("x".repeat(101)), "");
  assert.equal(sanitizeClientRequestId(undefined), "");
});

test("An/Von-Vergleich ignoriert (mehrfache) Präfixe", () => {
  assert.equal(normalizeAnvonForCompare("Von: Von: Von: Florian Gnesau"), "florian gnesau");
  assert.equal(normalizeAnvonForCompare("Florian Gnesau"), "florian gnesau");
  assert.equal(normalizeAnvonForCompare("An: S3"), "s3");
});

test("Idempotenz: gleiche clientRequestId findet den bereits angelegten Eintrag", () => {
  const all = [entry(63, 0, { meta: { clientRequestId: "req-1" } })];
  assert.equal(findByClientRequestId(all, "req-1")?.nr, 63);
  assert.equal(findByClientRequestId(all, "req-2"), null);
  assert.equal(findByClientRequestId(all, ""), null);
});

test("Testlauf NR 65/66 (13 ms Abstand): zweite Anlage wird als Dublette erkannt", () => {
  const all = [entry(65, 0)];
  const dup = findContentDuplicate(all, candidate(), { now: T0 + 13, windowMinutes: 10 });
  assert.equal(dup?.nr, 65);
});

test("Testlauf NR 63 -> 64 (9 s) und 127 -> 128 (21 s): Dublette erkannt", () => {
  const all = [entry(63, 0)];
  assert.equal(findContentDuplicate(all, candidate(), { now: T0 + 9_000, windowMinutes: 10 })?.nr, 63);
  assert.equal(findContentDuplicate(all, candidate(), { now: T0 + 21_000, windowMinutes: 10 })?.nr, 63);
});

test("Dublette auch bei Leerraum-/Groß-Kleinunterschied und doppeltem Präfix", () => {
  const all = [entry(63, 0)];
  const c = candidate({
    anvon: "Von: Von: LTSTB, S4",
    information: "  anforderung grossraumpumpe,   Hochwasserschutz, Tauchpumpen ",
  });
  assert.equal(findContentDuplicate(all, c, { now: T0 + 5_000, windowMinutes: 10 })?.nr, 63);
});

test("Testlauf NR 34/76: gleicher Text, anderer Absender, 3 h später -> KEINE Dublette", () => {
  const all = [entry(34, 0, { anvon: "Von: Florian Feldkrichen", infoTyp: "Information", information: "Nagele handschriftlich" })];
  const c = candidate({ anvon: "Von: Florian Gnesau", infoTyp: "Information", information: "Nagele handschriftlich" });
  assert.equal(findContentDuplicate(all, c, { now: T0 + 3 * 3600_000, windowMinutes: 10 }), null);
  // selbst innerhalb des Fensters: anderer Absender => keine Dublette
  assert.equal(findContentDuplicate(all, c, { now: T0 + 1_000, windowMinutes: 10 }), null);
});

test("Keine Dublette bei anderer Richtung, anderem Typ, außerhalb des Fensters oder leerem Text", () => {
  const all = [entry(63, 0)];
  const now = T0 + 60_000;
  assert.equal(findContentDuplicate(all, candidate({ uebermittlungsart: { kanalNr: "", ein: false, aus: true } }), { now, windowMinutes: 10 }), null);
  assert.equal(findContentDuplicate(all, candidate({ infoTyp: "Information" }), { now, windowMinutes: 10 }), null);
  assert.equal(findContentDuplicate(all, candidate(), { now: T0 + 11 * 60_000, windowMinutes: 10 }), null);
  assert.equal(findContentDuplicate(all, candidate({ information: "   " }), { now, windowMinutes: 10 }), null);
  assert.equal(findContentDuplicate(all, candidate(), { now, windowMinutes: 0 }), null);
});

test("Mehrere Treffer: jüngster Eintrag wird gemeldet", () => {
  const all = [entry(63, 0), entry(64, 9_000), entry(65, 23_000)];
  assert.equal(findContentDuplicate(all, candidate(), { now: T0 + 30_000, windowMinutes: 10 })?.nr, 65);
});
