// Meldezettel-Scan: Blätter wie beim Druck rendern, „von Hand“ ausfüllen, als 300-dpi-Bild aufnehmen
// (auch gedreht und leicht schief) und wieder einlesen.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import puppeteer from "puppeteer";
import { sheetHtml } from "../utils/protocolSheetHtml.mjs";
import { createScanSheet, measureScanSheets, PRINT_CONTENT_WIDTH_PX } from "../services/scan/scanSheets.mjs";
import { recognizeScan } from "../services/scan/recognize.mjs";
import { recognizeInWorker } from "../services/scan/scanWork.mjs";
import { decodeImage, encodePng, rotate, homography, warpRect } from "../services/scan/imageOps.mjs";
import { parseScanPayload, encodeScanPayload } from "../utils/scanForm.mjs";
import PDFDocument from "pdfkit";
import { pdfToPngPages, isPdf } from "../services/scan/pdfPages.mjs";

let browser = null;
const skip = { skip: false };
before(async () => {
  try {
    browser = await puppeteer.launch({ headless: true, args: ["--no-sandbox"], executablePath: process.env.SCAN_TEST_CHROME || process.env.PUPPETEER_EXECUTABLE_PATH || undefined });
  } catch (err) {
    skip.skip = `Kein Browser für Puppeteer: ${err.message}`;
  }
});
after(async () => { await browser?.close(); });

const memoryStore = () => {
  const map = new Map();
  return { map, save: async (l) => { map.set(l.sheetId, l); }, prune: async () => 0 };
};

// Handschrift simulieren: Text in Handschrift-ähnlicher Schrift, Kreuze als zwei Striche
async function writeByHand(page, texts, crosses, ink = "#1a237e") {
  await page.evaluate((texts, crosses, ink) => {
    for (const [key, value] of Object.entries(texts)) {
      const el = document.querySelector(`[data-scan="${key}"]`);
      const span = document.createElement("span");
      span.textContent = value;
      span.style.cssText = `font:italic 15px 'Comic Sans MS',cursive;color:${ink};`;
      el.appendChild(span);
    }
    for (const key of crosses) {
      const el = document.querySelector(`[data-scan="${key}"]`);
      el.style.overflow = "visible";
      el.insertAdjacentHTML("beforeend",
        `<svg viewBox="0 0 10 10" style="position:absolute;left:-1px;top:-1px;width:calc(100% + 2px);height:calc(100% + 2px)">
         <path d="M1 1 L9 9 M9 1 L1 9" stroke="${ink}" stroke-width="1.6"/></svg>`);
    }
  }, texts, crosses, ink);
}

// A4-Seite mit 6 mm Rand wie im PDF, als 300-dpi-Bild
async function renderSheet(item, nr, recipient, scanKind) {
  const page = await browser.newPage();
  const sheet = await createScanSheet({ kind: scanKind, nr: scanKind === "entry" ? nr : null });
  await page.setViewport({ width: PRINT_CONTENT_WIDTH_PX, height: 1077, deviceScaleFactor: 1 });
  await page.setContent(sheetHtml(item, recipient, scanKind === "blank" ? "blank" : nr, sheet), { waitUntil: "load" });
  const store = memoryStore();
  const [layout] = await measureScanSheets(page, [sheet], { item, recipients: [recipient], store });
  return { page, layout, sheet };
}

async function photograph(page) {
  const a4 = { w: Math.round((210 / 25.4) * 96), h: Math.round((297 / 25.4) * 96) };
  const margin = Math.round((6 / 25.4) * 96);
  await page.evaluate((m) => { document.body.style.margin = `${m}px`; }, margin);
  await page.setViewport({ width: a4.w, height: a4.h, deviceScaleFactor: 300 / 96 });
  return Buffer.from(await page.screenshot({ type: "png", clip: { x: 0, y: 0, width: a4.w, height: a4.h } }));
}

// leicht schief eingezogenes Blatt (Drehung um wenige Grad um die Bildmitte)
function skew(img, degrees) {
  const a = (degrees * Math.PI) / 180, cx = img.w / 2, cy = img.h / 2;
  const pts = [[0, 0], [img.w, 0], [img.w, img.h], [0, img.h]];
  const rot = pts.map(([x, y]) => [cx + (x - cx) * Math.cos(a) - (y - cy) * Math.sin(a), cy + (x - cx) * Math.sin(a) + (y - cy) * Math.cos(a)]);
  const H = homography(pts, rot);
  return warpRect(img, H, [0, 0, img.w, img.h], 1);
}

test("QR-Inhalt: Leerformular und gedruckte Meldung", () => {
  assert.deepEqual(parseScanPayload(encodeScanPayload({ kind: "blank", sheetId: "abcdefghijkl" })), { kind: "blank", nr: null, sheetId: "abcdefghijkl" });
  assert.deepEqual(parseScanPayload(encodeScanPayload({ kind: "entry", nr: 42, sheetId: "abcdefghijkl" })), { kind: "entry", nr: 42, sheetId: "abcdefghijkl" });
  assert.equal(encodeScanPayload({ kind: "entry", nr: 4711, sheetId: "abcdefghijkl" }), "MZ2/E/4711/ABCDEFGHIJKL", "kompakt, nur Alphanumerik-Zeichen");
  assert.deepEqual(parseScanPayload("EINFO-MZ1|E|42|abcdefghijkl"), { kind: "entry", nr: 42, sheetId: "abcdefghijkl" }, "ältere Ausdrucke");
  for (const bad of ["", "MZ2/E/0/ABCDEFGHIJKL", "MZ2/E/5/KURZ", "MZ2|E|5|ABCDEFGHIJKL", "EINFO-MZ1|E|0|abcdefghijkl", "EINFO-MZ1|B|5|abcdefghijkl", "EINFO-MZ1|E|5|kurz", "fremd|E|5|abcdefghijkl", null])
    assert.equal(parseScanPayload(bad), null, String(bad));
});

test("Fall A: ausgefülltes Leerformular – Ankreuzfelder und Handschrift, auch kopfüber und schief", skip, async (t) => {
  if (skip.skip) return t.skip(skip.skip);
  const { page, layout } = await renderSheet({ infoTyp: "__blank__" }, null, "", "blank");
  assert.equal(layout.scannable, true, "Leerformular passt auf eine Seite");
  assert.equal(layout.sheetId, "leerformular", "feste Blatt-ID");
  assert.equal(layout.hasQr, false, "Leerformular ohne QR-Code");
  assert.equal(await page.evaluate(() => document.querySelector("[data-scan-qr] svg")), null);
  await writeByHand(page, { datum: "08.12.2026", zeit: "10:15", information: "Keller in der Bahnhofstraße 7 überflutet", anvon: "FF Feldkirchen" },
    ["typ.Auftrag", "richtung.ein", "ergehtAn.S3", "m1.done"]);
  const png = await photograph(page);
  await page.close();
  const loadLayout = async (p) => (p.sheetId === layout.sheetId ? layout : null);

  const variants = {
    normal: png,
    kopfueber: encodePng(rotate(decodeImage(png), 2)),
    quer90: encodePng(rotate(decodeImage(png), 1)),
    quer270: encodePng(rotate(decodeImage(png), 3)),
    schief: encodePng(skew(decodeImage(png), 1.5)),
  };
  for (const [name, buf] of Object.entries(variants)) {
    const r = await (name === "normal" ? recognizeInWorker : recognizeScan)(buf, { loadLayout });
    assert.equal(r.payload.kind, "blank", name);
    assert.equal(r.fields["typ.Auftrag"].checked, true, `${name}: Auftrag`);
    assert.equal(r.fields["typ.Information"].checked, false, `${name}: Information`);
    assert.equal(r.fields["typ.Lagemeldung"].checked, false, `${name}: Lagemeldung`);
    assert.equal(r.fields["richtung.ein"].checked, true, `${name}: Eingang`);
    assert.equal(r.fields["richtung.aus"].checked, false, `${name}: Ausgang`);
    assert.equal(r.fields["ergehtAn.S3"].checked, true, `${name}: S3`);
    assert.equal(r.fields["ergehtAn.S2"].checked, false, `${name}: S2`);
    assert.equal(r.fields["m1.done"].checked, true, `${name}: erledigt 2`);
    assert.equal(r.fields["m0.done"].checked, false, `${name}: erledigt 1`);
    for (const key of ["datum", "zeit", "information", "anvon"]) assert.equal(r.fields[key].ink, true, `${name}: ${key} beschrieben`);
    for (const key of ["kanal", "rueckmeldung1", "ergehtAnText", "m0.massnahme"]) assert.equal(r.fields[key].ink, false, `${name}: ${key} leer`);
    assert.ok(r.fields.information.crop.length > 1000, "Ausschnitt als PNG");
    if (name === "kopfueber") assert.equal(r.rotation, 180);
  }
});

test("Fall B: gedruckte Meldung – nur handschriftliche Ergänzungen in leeren Feldern", skip, async (t) => {
  if (skip.skip) return t.skip(skip.skip);
  const item = {
    id: "e-17", revision: 3, datum: "08.12.2026", zeit: "09:40", infoTyp: "Auftrag", anvon: "Von: S3", information: "Sandsäcke zur Tiebelbrücke",
    uebermittlungsart: { kanalNr: "Funk", ein: false, aus: true }, ergehtAn: ["S2", "S4"], massnahmen: [{ massnahme: "Transport", verantwortlich: "S4", done: false }],
  };
  const { page, layout } = await renderSheet(item, 17, "S4", "entry");
  assert.equal(layout.nr, 17);
  assert.equal(layout.entryId, "e-17", "Identität der Meldung wird mit dem Blatt gespeichert");
  assert.equal(layout.fields.information.empty, false);
  assert.ok(layout.fields.information.printedTextBottom > layout.fields.information.rect[1]);
  assert.equal(layout.fields.rueckmeldung1.empty, true);
  assert.equal(layout.fields["ergehtAn.S2"].checked, true);
  await writeByHand(page, { rueckmeldung1: "200 Stück geliefert 10:05", "m1.massnahme": "Nachschub anfordern" }, ["m0.done", "ergehtAn.S1"]);
  const png = await photograph(page);
  await page.close();
  const r = await recognizeScan(png, { loadLayout: async (p) => (p.sheetId === layout.sheetId ? layout : null) });
  assert.deepEqual([r.payload.kind, r.payload.nr], ["entry", 17]);
  assert.equal(r.fields.rueckmeldung1.ink, true);
  assert.equal(r.fields.rueckmeldung1.empty, true);
  assert.equal(r.fields["m1.massnahme"].ink, true);
  assert.equal(r.fields["m0.done"].checked, true);
  assert.equal(r.fields["ergehtAn.S1"].checked, true);
  assert.equal(r.fields["ergehtAn.S2"].printedChecked, true, "gedruckt angekreuzt");
  assert.equal(r.fields.information.empty, false, "gedruckter Text ist keine Ergänzung");
  assert.equal(r.fields.informationAddition, undefined, "unveränderter Drucktext erzeugt keine Ergänzung");
  const upside = await recognizeScan(encodePng(rotate(decodeImage(png), 2)), { loadLayout: async (p) => (p.sheetId === layout.sheetId ? layout : null) });
  assert.deepEqual([upside.payload.nr, upside.rotation, upside.fields["m0.done"].checked], [17, 180, true], "kopfüber über den QR-Code");
  for (const q of [1, 3]) {
    const quer = await recognizeScan(encodePng(rotate(decodeImage(png), q)), { loadLayout: async (p) => (p.sheetId === layout.sheetId ? layout : null) });
    assert.deepEqual([quer.payload.nr, quer.fields["m0.done"].checked, quer.fields.rueckmeldung1.ink], [17, true, true], `quer gedreht (${q * 90}°)`);
  }
});

test("Passmarken kosten keinen Platz: Blatt mit Marken ist nicht höher als ohne", skip, async (t) => {
  if (skip.skip) return t.skip(skip.skip);
  const page = await browser.newPage();
  await page.setViewport({ width: PRINT_CONTENT_WIDTH_PX, height: 1077, deviceScaleFactor: 1 });
  const height = async (scan) => {
    await page.setContent(sheetHtml({ infoTyp: "__blank__" }, "", "blank", scan), { waitUntil: "load" });
    return page.evaluate(() => document.querySelector(".sheet").getBoundingClientRect().height);
  };
  const plain = await height(null);
  const withMarks = await height(await createScanSheet({ kind: "blank" }));
  const entry = await createScanSheet({ kind: "entry", nr: 5 });
  // Compare identical content: a filled-out entry and a blank form have
  // different header text/heights even without scan marks.
  await page.setContent(sheetHtml({ infoTyp: "Auftrag" }, "S2", 5, null), { waitUntil: "load" });
  const plainEntry = await page.evaluate(() => document.querySelector(".sheet").getBoundingClientRect().height);
  await page.setContent(sheetHtml({ infoTyp: "Auftrag" }, "S2", 5, entry), { waitUntil: "load" });
  const withQr = await page.evaluate(() => document.querySelector(".sheet").getBoundingClientRect().height);
  await page.close();
  assert.ok(withMarks <= plain + 0.5, `Leerformular ${withMarks} ≤ ${plain}`);
  assert.ok(withQr <= plainEntry + 0.5, `Meldung mit QR ${withQr} ≤ ${plainEntry}`);
});

test("Leerformular mit Tinte im QR-Bereich wird nicht als Leerformular gedeutet", skip, async (t) => {
  if (skip.skip) return t.skip(skip.skip);
  const { page, layout } = await renderSheet({ infoTyp: "__blank__" }, null, "", "blank");
  // QR-Bereich zuschmieren (simuliert eine Meldung, deren QR-Code unlesbar ist)
  await page.evaluate(() => { const q = document.querySelector("[data-scan-qr]"); q.style.background = "#000"; });
  const png = await photograph(page);
  await page.close();
  await assert.rejects(recognizeScan(png, { loadLayout: async () => layout }), { code: "NO_QR" });
});

test("Unbekanntes Blatt und Seite ohne Passmarken werden verständlich abgelehnt", skip, async (t) => {
  if (skip.skip) return t.skip(skip.skip);
  const { page } = await renderSheet({ infoTyp: "__blank__" }, null, "", "blank");
  const png = await photograph(page);
  await page.close();
  await assert.rejects(recognizeScan(png, { loadLayout: async () => null }), { code: "NO_LAYOUT" });
  const blankPage = encodePng({ w: 800, h: 1100, data: new Uint8Array(800 * 1100).fill(255) });
  await assert.rejects(recognizeScan(blankPage, { loadLayout: async () => null }), { code: "NO_MARKS" });
});

test("Blatt ohne Passmarken: der dünne Formularrahmen gilt nicht als Winkel", skip, async (t) => {
  if (skip.skip) return t.skip(skip.skip);
  const page = await browser.newPage();
  await page.setViewport({ width: PRINT_CONTENT_WIDTH_PX, height: 1077, deviceScaleFactor: 1 });
  await page.setContent(sheetHtml({ infoTyp: "Auftrag", information: "Text" }, "S2", 5, null), { waitUntil: "load" });
  const png = await photograph(page);
  await page.close();
  await assert.rejects(recognizeScan(png, { loadLayout: async () => null }), { code: "NO_MARKS" });
});

// Handyfoto nachstellen: Blatt kleiner und perspektivisch verzerrt auf dunklem Tisch, graues Papier mit
// Helligkeitsverlauf, Unschärfe und Rauschen
function asPhoto(sheet) {
  const W = Math.round(sheet.w * 0.55), Hh = Math.round(sheet.h * 0.6);
  const out = { w: W, h: Hh, data: new Uint8Array(W * Hh) };
  const dst = [[0.08 * W, 0.12 * Hh], [0.93 * W, 0.1 * Hh], [0.97 * W, 0.95 * Hh], [0.03 * W, 0.93 * Hh]];
  const Hinv = homography(dst, [[0, 0], [sheet.w, 0], [sheet.w, sheet.h], [0, sheet.h]]);
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648) - 0.5;
  for (let y = 0; y < Hh; y++) {
    for (let x = 0; x < W; x++) {
      const d = Hinv[6] * x + Hinv[7] * y + 1;
      const sx = (Hinv[0] * x + Hinv[1] * y + Hinv[2]) / d, sy = (Hinv[3] * x + Hinv[4] * y + Hinv[5]) / d;
      let v = 35; // Tisch
      if (sx >= 0 && sy >= 0 && sx < sheet.w - 1 && sy < sheet.h - 1) {
        v = sheet.data[Math.floor(sy) * sheet.w + Math.floor(sx)] * (0.62 + 0.1 * (x / W)); // graues Papier, Verlauf
      }
      out.data[y * W + x] = Math.max(0, Math.min(255, v + rnd() * 24));
    }
  }
  // leichte Unschärfe
  const o = new Uint8Array(out.data);
  for (let y = 1; y < Hh - 1; y++) for (let x = 1; x < W - 1; x++) {
    let sum = 0; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) sum += out.data[(y + dy) * W + x + dx];
    o[y * W + x] = sum / 9;
  }
  return { ...out, data: o };
}

test("Foto vom Handy: Blatt auf dunklem Tisch, schräg, graues Papier, heller Kugelschreiber", skip, async (t) => {
  if (skip.skip) return t.skip(skip.skip);
  const { page, layout } = await renderSheet({ infoTyp: "__blank__" }, null, "", "blank");
  await writeByHand(page, { datum: "09.12.2026", zeit: "10:01", anvon: "S2", information: "Der Text in Blockschrift" },
    ["typ.Information", "richtung.ein", "ergehtAn.S2", "ergehtAn.S6", "m0.done"], "#8aa0d8");
  const png = await photograph(page);
  await page.close();
  const r = await recognizeScan(encodePng(asPhoto(decodeImage(png))), { loadLayout: async () => layout });
  const checked = Object.entries(r.fields).filter(([, f]) => f.type === "box" && f.checked).map(([k]) => k).sort();
  assert.deepEqual(checked, ["ergehtAn.S2", "ergehtAn.S6", "m0.done", "richtung.ein", "typ.Information"]);
  for (const key of ["datum", "zeit", "anvon", "information"]) assert.equal(r.fields[key].ink, true, `${key} beschrieben`);
  for (const key of ["kanal", "rueckmeldung1", "m1.massnahme"]) assert.equal(r.fields[key].ink, false, `${key} leer`);
});

// PDF wie vom Scanner bzw. aus Scan-to-Mail: je Seite ein eingebettetes Bild (JPEG oder verlustfrei)
async function pdfOf(images) {
  const doc = new PDFDocument({ size: "A4", margin: 0, autoFirstPage: false });
  const chunks = [];
  doc.on("data", (c) => chunks.push(c));
  const done = new Promise((resolve) => doc.on("end", resolve));
  for (const img of images) { doc.addPage(); doc.image(img, 0, 0, { width: 595.28, height: 841.89 }); }
  doc.end();
  await done;
  return Buffer.concat(chunks);
}

test("PDF-Upload: jede Seite wird gerendert und wie ein Bild ausgewertet", skip, async (t) => {
  if (skip.skip) return t.skip(skip.skip);
  const { page, layout } = await renderSheet({ infoTyp: "__blank__" }, null, "", "blank");
  await writeByHand(page, { information: "Keller überflutet" }, ["typ.Auftrag", "richtung.aus"]);
  const png = await photograph(page);
  const jpeg = Buffer.from(await page.screenshot({ type: "jpeg", quality: 85, clip: { x: 0, y: 0, width: 794, height: 1123 } }));
  await page.close();
  const pdf = await pdfOf([jpeg, png]);
  assert.equal(isPdf(pdf), true);
  assert.equal(isPdf(png), false);
  const pages = await pdfToPngPages(pdf);
  assert.equal(pages.length, 2);
  for (const [i, p] of pages.entries()) {
    const img = decodeImage(p);
    assert.ok(Math.abs(img.w - 2480) <= 2 && Math.abs(img.h - 3508) <= 2, `Seite ${i + 1}: 300 dpi (${img.w}×${img.h})`);
    const r = await recognizeScan(p, { loadLayout: async () => layout });
    assert.equal(r.fields["typ.Auftrag"].checked, true, `Seite ${i + 1}: Auftrag`);
    assert.equal(r.fields["richtung.aus"].checked, true, `Seite ${i + 1}: Ausgang`);
    assert.equal(r.fields.information.ink, true, `Seite ${i + 1}: Information beschrieben`);
  }
  await assert.rejects(pdfToPngPages(Buffer.from("%PDF-1.4 kaputt")), { status: 422 });
});

test("PDF: übergroße Seite wird vor dem Rendern begrenzt bzw. abgelehnt", async () => {
  const sized = async (w, h) => {
    const doc = new PDFDocument({ size: [w, h], margin: 0 });
    const chunks = []; doc.on("data", (c) => chunks.push(c));
    const done = new Promise((resolve) => doc.on("end", resolve));
    doc.rect(0, 0, 10, 10).fill("#000"); doc.end(); await done;
    return Buffer.concat(chunks);
  };
  const [a2] = await pdfToPngPages(await sized(1191, 1684)); // A2: mit weniger als 300 dpi, aber gerendert
  const img = decodeImage(a2);
  assert.ok(img.w * img.h <= 40_000_000, `${img.w}×${img.h}`);
  await assert.rejects(pdfToPngPages(await sized(14400, 14400)), { status: 413 }); // 5 × 5 m
});

test("PDF: JBIG2-Decoder (Schwarz/Weiß-Scanner-PDFs) ist mitgeliefert", async () => {
  const fs = await import("node:fs");
  const { createRequire } = await import("node:module");
  const path = await import("node:path");
  const dir = path.dirname(createRequire(import.meta.url).resolve("pdfjs-dist/package.json"));
  assert.ok(fs.existsSync(path.join(dir, "wasm", "jbig2.wasm")), "pdfjs-dist/wasm/jbig2.wasm");
});

