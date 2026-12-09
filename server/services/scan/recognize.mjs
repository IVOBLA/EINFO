// server/services/scan/recognize.mjs
//
// Auswertung einer eingescannten Seite:
//   1. Passmarken (Winkel auf den Rahmenecken) in den Bildecken finden
//   2. QR-Code nahe einer der Ecken suchen: gefunden = gedruckte Meldung (die Ecke daneben ist „links oben“ →
//      Lage 0/90/180/270°). Kein QR-Code = Leerformular: Lage über den gedruckten Titel bestimmen
//   3. Gespeichertes Layout des Blatts laden (Feldpositionen) und Homographie Layout → Bild berechnen
//   4. Ankreuzfelder auswerten, Textfelder auf Handschrift prüfen und als entzerrte Ausschnitte liefern
// Ohne KI: Handschrift wird nicht gelesen, nur erkannt („Tinte vorhanden“) und als Bild angeboten.
import jsQR from "jsqr";
import {
  applyHomography, darkRatio, decodeImage, encodePng, findCornerMarks, homography, otsuThreshold, toRgba, warpRect,
} from "./imageOps.mjs";
import { BLANK_SHEET_ID, parseScanPayload, SCAN_FIELDS, SCAN_MARK_MM } from "../../utils/scanForm.mjs";

// Auflösung der Ausschnitte: ca. 200 dpi (CSS: 96 px je Zoll)
export const CROP_SCALE = 200 / 96;
// Vorschau der ganzen Seite: ca. 110 dpi
export const PAGE_SCALE = 110 / 96;
// Ankreuzfeld gilt als angekreuzt ab diesem Tintenanteil im Innenbereich (Rand ausgenommen)
export const BOX_THRESHOLD = 0.08;
const BOX_INSET = 0.24;
// Textfeld enthält Handschrift ab dieser Menge dunkler Pixel (bei 200 dpi, Rahmen ausgenommen): einzelne
// Staubkörner bleiben darunter, schon ein kurzes Wort im großen Informationsfeld liegt deutlich darüber.
export const INK_MIN_PIXELS = 100;
const TEXT_INSET_CSS = 5;

// QR-Code liegt im Kopfbereich links unter dem Titel, höchstens ca. 40 mm von der linken oberen Rahmenecke
// entfernt – gesucht wird in einem Quadrat dieser halben Kantenlänge um jede Ecke.
const QR_SEARCH_MM = 45;
// Leerformular: Lage über den Tintenanteil im Titel „MELDUNG/INFORMATION“ (fett gedruckt)
const TITLE_MIN_RATIO = 0.12;
// Leerformular: Tinte im QR-Bereich = Meldung mit unlesbarem QR-Code (nicht als Leerformular behandeln)
const QR_SLOT_MAX_RATIO = 0.12;

const fail = (message, code) => Object.assign(new Error(message), { status: 422, code });

// Bildecken im Uhrzeigersinn; Drehung r ordnet sie den logischen Ecken des Blatts zu
const IMAGE_CORNERS = ["tl", "tr", "br", "bl"];
const assignCorners = (marks, r) => Object.fromEntries(["tl", "tr", "br", "bl"].map((logical, i) => [logical, marks[IMAGE_CORNERS[(i + r) % 4]]]));

/** QR-Code im Quadrat um eine Marke lesen (jsQR erkennt jede Drehung) */
function readQrAround(img, [cx, cy], mmPx) {
  const half = Math.round(QR_SEARCH_MM * mmPx);
  const x0 = Math.max(0, Math.round(cx - half)), y0 = Math.max(0, Math.round(cy - half));
  const x1 = Math.min(img.w, Math.round(cx + half)), y1 = Math.min(img.h, Math.round(cy + half));
  const w = x1 - x0, h = y1 - y0;
  if (w < 40 || h < 40) return null;
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) out.set(img.data.subarray((y + y0) * img.w + x0, (y + y0) * img.w + x0 + w), y * w);
  const code = jsQR(toRgba({ w, h, data: out }), w, h, { inversionAttempts: "dontInvert" });
  return code?.data ?? null;
}

/** Lage über den QR-Code: Bildecke mit QR-Code = logisch „links oben“ */
function findQr(img, marks) {
  const mmPx = (marks.size || 0) / SCAN_MARK_MM || Math.min(img.w, img.h) / 210;
  for (const [i, corner] of IMAGE_CORNERS.entries()) {
    const text = readQrAround(img, marks[corner], mmPx);
    if (!text) continue;
    const payload = parseScanPayload(text);
    if (!payload) throw fail("QR-Code gehört nicht zu einem ESAS-Meldezettel", "FOREIGN_QR");
    const rotation = i; // logisch tl (Index 0) liegt an Bildecke i
    return { payload, rotation };
  }
  return null;
}

const ORDER = ["tl", "tr", "br", "bl"];
const homographyFor = (layout, corners) => homography(ORDER.map((k) => layout.marks[k]), ORDER.map((k) => corners[k]));

/** Leerformular (ohne QR-Code): Lage, in der der fett gedruckte Titel an seiner Stelle liegt */
function blankOrientation(img, marks, layout, threshold) {
  if (!layout?.title) throw fail("Layout des Leerformulars unvollständig – Leerformular neu drucken", "NO_LAYOUT");
  const scores = [0, 1, 2, 3].map((r) => {
    try {
      const H = homographyFor(layout, assignCorners(marks, r));
      return { r, H, ink: darkRatio(warpRect(img, H, layout.title, 2), threshold).ratio };
    } catch { return { r, H: null, ink: 0 }; }
  }).sort((a, b) => b.ink - a.ink);
  const [best, second] = scores;
  if (!best.H || best.ink < TITLE_MIN_RATIO || best.ink < second.ink * 1.5) {
    throw fail("QR-Code nicht lesbar und kein Leerformular erkannt – Blatt gerade einlegen und erneut scannen", "NO_QR");
  }
  // Steht im QR-Bereich etwas, ist es eine gedruckte Meldung mit unlesbarem QR-Code
  if (layout.qr && darkRatio(warpRect(img, best.H, layout.qr, 2), threshold).ratio > QR_SLOT_MAX_RATIO) {
    throw fail("QR-Code nicht lesbar – Seite sauber und gerade einlegen und erneut scannen", "NO_QR");
  }
  return best.r;
}

/**
 * @param buffer   JPEG/PNG der Seite
 * @param loadLayout async (payload) => Layout (aus scanLayoutStore bzw. neu vermessenes Leerformular) oder null
 * @returns {payload, rotation, layout, threshold, fields:{key:{type,label,empty,printedChecked,checked?,ink?,ratio,crop}}, page}
 */
export async function recognizeScan(buffer, { loadLayout }) {
  const img = decodeImage(buffer);
  const marks = findCornerMarks(img);
  const missing = Object.entries(marks).filter(([, v]) => !v).map(([k]) => k);
  if (missing.length) {
    throw fail("Passmarken nicht gefunden – nur Meldezettel mit Passmarken (Druckeinstellung im Adminpanel) können ausgewertet werden", "NO_MARKS");
  }

  const threshold = otsuThreshold(img);
  let payload, rotation, layout;
  const qr = findQr(img, marks);
  if (qr) {
    ({ payload, rotation } = qr);
    layout = await loadLayout(payload);
    if (!layout) throw fail("Blatt unbekannt – die Feldpositionen dieses Ausdrucks sind nicht mehr vorhanden. Neu drucken.", "NO_LAYOUT");
  } else {
    // Kein QR-Code: Leerformular
    payload = { kind: "blank", nr: null, sheetId: BLANK_SHEET_ID };
    layout = await loadLayout(payload);
    if (!layout) throw fail("Layout des Leerformulars nicht verfügbar – Leerformular neu drucken", "NO_LAYOUT");
    rotation = blankOrientation(img, marks, layout, threshold);
  }
  if (!layout.scannable) throw fail("Dieses Blatt ist länger als eine Seite und kann nicht ausgewertet werden", "NOT_SCANNABLE");
  const corners = assignCorners(marks, rotation);
  const H = homographyFor(layout, corners);

  // Plausibilität: die Seitenverhältnisse der Marken müssen zum Layout passen (falsches Layout / zerknittert)
  const [ax, ay] = applyHomography(H, layout.width / 2, layout.height / 2);
  if (!Number.isFinite(ax) || !Number.isFinite(ay) || ax < 0 || ay < 0 || ax > img.w || ay > img.h) {
    throw fail("Blatt konnte nicht entzerrt werden", "BAD_GEOMETRY");
  }

  const fields = {};
  for (const [key, def] of Object.entries(SCAN_FIELDS)) {
    const f = layout.fields?.[key];
    if (!f) continue;
    const [x, y, w, h] = f.rect;
    if (def.type === "box") {
      const crop = warpRect(img, H, f.rect, CROP_SCALE);
      const { ratio } = darkRatio(crop, threshold, BOX_INSET);
      fields[key] = { type: "box", label: def.label, printedChecked: !!f.checked, checked: ratio >= BOX_THRESHOLD, ratio };
      continue;
    }
    const crop = warpRect(img, H, f.rect, CROP_SCALE);
    const inner = warpRect(img, H, [x + TEXT_INSET_CSS, y + TEXT_INSET_CSS, Math.max(1, w - 2 * TEXT_INSET_CSS), Math.max(1, h - 2 * TEXT_INSET_CSS)], CROP_SCALE);
    const ink = darkRatio(inner, threshold);
    fields[key] = {
      type: "text", label: def.label, empty: !!f.empty,
      ink: ink.dark >= INK_MIN_PIXELS, ratio: ink.ratio, dark: ink.dark,
      crop: encodePng(crop),
    };
  }
  const page = encodePng(warpRect(img, H, [0, 0, layout.width, layout.height], PAGE_SCALE));
  return { payload, rotation: rotation * 90, layout, threshold, fields, page };
}
