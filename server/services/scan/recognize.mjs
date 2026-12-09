// server/services/scan/recognize.mjs
//
// Auswertung einer eingescannten Seite:
//   1. Passmarken (Winkel auf den Rahmenecken) in den Bildecken finden
//   2. QR-Code nahe einer der Ecken suchen: gefunden = gedruckte Meldung (die Ecke daneben ist „rechts unten“ →
//      Lage 0/90/180/270°). Kein QR-Code = Leerformular: Lage über den gedruckten Titel bestimmen
//   3. Gespeichertes Layout des Blatts laden (Feldpositionen) und Homographie Layout → Bild berechnen
//   4. Ankreuzfelder auswerten, Textfelder auf Handschrift prüfen und als entzerrte Ausschnitte liefern
// Ohne KI: Handschrift wird nicht gelesen, nur erkannt („Tinte vorhanden“) und als Bild angeboten.
import jsQR from "jsqr";
import {
  applyHomography, darkRatio, decodeImage, encodePng, findCornerMarks, homography, inkMask, otsuThreshold, toRgba, warpRect,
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

// QR-Code liegt rechts in der Bestätigungszeile, ca. 10 mm von der rechten unteren Rahmenecke entfernt –
// gesucht wird in einem Quadrat dieser halben Kantenlänge um jede Ecke.
const QR_SEARCH_MM = 25;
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
  const crop = { w, h, data: out };
  const first = jsQR(toRgba(crop), w, h, { inversionAttempts: "dontInvert" });
  if (first?.data) return first.data;
  // Kleiner QR-Code (9 mm) bei unscharfem/verrauschtem Scan: Ausschnitt doppelt so groß (bilinear) und
  // schwarz/weiß (Otsu) – Modulgrenzen werden für jsQR eindeutig
  const big = upscale2(crop);
  const thr = otsuThreshold(big);
  for (let i = 0; i < big.data.length; i++) big.data[i] = big.data[i] < thr ? 0 : 255;
  return jsQR(toRgba(big), big.w, big.h, { inversionAttempts: "dontInvert" })?.data ?? null;
}

function upscale2(img) {
  const w = img.w * 2, h = img.h * 2, data = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const sy = Math.min(img.h - 1, Math.max(0, (y - 0.5) / 2)), y0 = Math.floor(sy), y1 = Math.min(img.h - 1, y0 + 1), fy = sy - y0;
    for (let x = 0; x < w; x++) {
      const sx = Math.min(img.w - 1, Math.max(0, (x - 0.5) / 2)), x0 = Math.floor(sx), x1 = Math.min(img.w - 1, x0 + 1), fx = sx - x0;
      const a = img.data[y0 * img.w + x0], b = img.data[y0 * img.w + x1], c = img.data[y1 * img.w + x0], d = img.data[y1 * img.w + x1];
      data[y * w + x] = Math.round((a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy);
    }
  }
  return { w, h, data };
}

/** Lage über den QR-Code: Bildecke mit QR-Code = logisch „rechts unten“ */
function findQr(img, marks) {
  const mmPx = (marks.size || 0) / SCAN_MARK_MM || Math.min(img.w, img.h) / 210;
  for (const [i, corner] of IMAGE_CORNERS.entries()) {
    const text = readQrAround(img, marks[corner], mmPx);
    if (!text) continue;
    const payload = parseScanPayload(text);
    if (!payload) throw fail("QR-Code gehört nicht zu einem ESAS-Meldezettel", "FOREIGN_QR");
    const rotation = (i - 2 + 4) % 4; // logisch br (Index 2) liegt an Bildecke i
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

// ---------------------------------------------------------------------------
// Tinte relativ zum Papier: Auf Fotos ist das Papier grau und ungleichmäßig ausgeleuchtet, Kugelschreiber nur
// mittelgrau – eine Schwelle für das ganze Bild (Otsu, vom dunklen Tisch beeinflusst) übersieht die Schrift.
// Deshalb je Ausschnitt die örtliche Papierhelligkeit (Kacheln, 90. Perzentil, Maximum der Nachbarkacheln) und
// „dunkel“ = deutlich dunkler als das Papier dort.
function countInk(img) {
  const m = inkMask(img);
  let dark = 0;
  for (const v of m) dark += v;
  return { dark, ratio: m.length ? dark / m.length : 0 };
}

// Bei älteren Layouts ohne Textgrenze: ausschließlich einen klar getrennten, oben
// beginnenden Druckblock abgrenzen. Kein Raten bei mehrdeutigem Zeilenabstand.
export function legacyInformationBottom(inner) {
  const mask = inkMask(inner);
  const rows = [];
  for (let y = 0; y < inner.h; y++) {
    let n = 0;
    for (let x = 0; x < inner.w; x++) n += mask[y * inner.w + x];
    if (n >= 3 && n < inner.w * 0.55) rows.push(y);
  }
  if (!rows.length || rows[0] > 12 * CROP_SCALE) return null;
  const minGap = 12 * CROP_SCALE;
  for (let i = 1; i < rows.length; i++) {
    if (rows[i] - rows[i - 1] > minGap) return rows[i - 1] + Math.round(3 * CROP_SCALE);
  }
  return null;
}

// Zusätzlicher Ausschnitt, ohne den gedruckten Kerninhalt an die KI zu geben.
export function informationAddition(inner, field, legacyAllowed = true) {
  const { rect: [, y, , h], empty, printedTextBottom } = field;
  let top = 0;
  if (!empty) {
    if (Number.isFinite(printedTextBottom) && printedTextBottom >= y && printedTextBottom <= y + h) {
      top = Math.max(0, Math.ceil((printedTextBottom - y - TEXT_INSET_CSS + 3) * CROP_SCALE));
    } else {
      if (!legacyAllowed) return null;
      top = legacyInformationBottom(inner);
      if (top == null) return null;
    }
  }
  if (top >= inner.h) return null;
  const addition = { w: inner.w, h: inner.h - top, data: inner.data.slice(top * inner.w) };
  const ink = countInk(addition);
  if (ink.dark < INK_MIN_PIXELS) return null;
  return { type: "text", label: "Information/Auftrag – handschriftliche Ergänzung", empty: true,
    ink: true, ratio: ink.ratio, dark: ink.dark, crop: encodePng(addition) };
}

/**
 * Ankreuzfeld: das gedruckte Kästchen im Umfeld suchen (Foto/gewölbtes Papier: 1–2 mm Versatz möglich) und den
 * Tintenanteil in seinem Inneren (ohne Rand) liefern.
 */
function boxInk(img, H, rect) {
  const [x, y, w, h] = rect;
  const pad = Math.max(w, h) * 0.6;
  const win = warpRect(img, H, [x - pad, y - pad, w + 2 * pad, h + 2 * pad], CROP_SCALE);
  const m = inkMask(win);
  const bw = Math.max(3, Math.round(w * CROP_SCALE)), bh = Math.max(3, Math.round(h * CROP_SCALE));
  const center = [Math.round(pad * CROP_SCALE), Math.round(pad * CROP_SCALE)];
  const at = (px, py) => (px >= 0 && py >= 0 && px < win.w && py < win.h ? m[py * win.w + px] : 0);
  // Randlinie: je Kante die dunkelste von zwei benachbarten Pixelreihen (Randstärke, Unschärfe)
  const edge = (ox, oy) => {
    let hit = 0, n = 0;
    for (let i = 0; i < bw; i++) {
      hit += at(ox + i, oy) | at(ox + i, oy + 1); hit += at(ox + i, oy + bh - 1) | at(ox + i, oy + bh - 2); n += 2;
    }
    for (let j = 0; j < bh; j++) {
      hit += at(ox, oy + j) | at(ox + 1, oy + j); hit += at(ox + bw - 1, oy + j) | at(ox + bw - 2, oy + j); n += 2;
    }
    return hit / n;
  };
  let best = { score: edge(...center), ox: center[0], oy: center[1] };
  const maxOff = Math.round(pad * CROP_SCALE);
  for (let oy = 0; oy <= 2 * maxOff; oy++) {
    for (let ox = 0; ox <= 2 * maxOff; ox++) {
      const score = edge(ox, oy);
      const dist = Math.hypot(ox - center[0], oy - center[1]);
      if (score > best.score + 0.02 || (Math.abs(score - best.score) <= 0.02 && dist < Math.hypot(best.ox - center[0], best.oy - center[1]))) {
        best = { score, ox, oy };
      }
    }
  }
  if (best.score < 0.5) best = { ox: center[0], oy: center[1] };
  const ix = Math.floor(bw * BOX_INSET), iy = Math.floor(bh * BOX_INSET);
  let dark = 0, n = 0;
  for (let py = best.oy + iy; py < best.oy + bh - iy; py++) for (let px = best.ox + ix; px < best.ox + bw - ix; px++) { n++; dark += at(px, py); }
  return { ratio: n ? dark / n : 0 };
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
      const { ratio } = boxInk(img, H, f.rect);
      fields[key] = { type: "box", label: def.label, printedChecked: !!f.checked, checked: ratio >= BOX_THRESHOLD, ratio };
      continue;
    }
    const crop = warpRect(img, H, f.rect, CROP_SCALE);
    const inner = warpRect(img, H, [x + TEXT_INSET_CSS, y + TEXT_INSET_CSS, Math.max(1, w - 2 * TEXT_INSET_CSS), Math.max(1, h - 2 * TEXT_INSET_CSS)], CROP_SCALE);
    const ink = countInk(inner);
    if (key === "information" && payload.kind === "entry") {
      const addition = informationAddition(inner, f, layout.legacyInformationSingleBlock !== false);
      if (addition) fields.informationAddition = addition;
    }
    fields[key] = {
      type: "text", label: def.label, empty: !!f.empty,
      ink: ink.dark >= INK_MIN_PIXELS, ratio: ink.ratio, dark: ink.dark,
      crop: encodePng(crop),
    };
  }
  const page = encodePng(warpRect(img, H, [0, 0, layout.width, layout.height], PAGE_SCALE));
  return { payload, rotation: rotation * 90, layout, threshold, fields, page };
}
