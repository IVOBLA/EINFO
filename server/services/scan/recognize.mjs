// server/services/scan/recognize.mjs
//
// Auswertung einer eingescannten Seite:
//   1. Passmarken in den Bildecken finden
//   2. Lage des Blatts (0/90/180/270°) über den QR-Code bestimmen und QR-Inhalt lesen
//   3. Gespeichertes Layout des Blatts laden (Feldpositionen) und Homographie Layout → Bild berechnen
//   4. Ankreuzfelder auswerten, Textfelder auf Handschrift prüfen und als entzerrte Ausschnitte liefern
// Ohne KI: Handschrift wird nicht gelesen, nur erkannt („Tinte vorhanden“) und als Bild angeboten.
import jsQR from "jsqr";
import {
  applyHomography, darkRatio, decodeImage, encodePng, findCornerMarks, homography, otsuThreshold, toRgba, warpRect,
} from "./imageOps.mjs";
import { parseScanPayload, SCAN_FIELDS, SCAN_MARK_MM, SCAN_QR_MM } from "../../utils/scanForm.mjs";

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

// Geometrie der oberen Markenzeile (siehe protocolSheetHtml.mjs): QR-Code links neben der rechten Marke.
// Abstände in mm, Druckbreite 198 mm – nur zur groben Suche des QR-Codes, die Felder kommen aus dem Layout.
const PRINT_WIDTH_MM = 198, QR_GAP_MM = 3;
const MARK_DISTANCE_MM = PRINT_WIDTH_MM - SCAN_MARK_MM;
const QR_U = (PRINT_WIDTH_MM - SCAN_MARK_MM - QR_GAP_MM - SCAN_QR_MM / 2 - SCAN_MARK_MM / 2) / MARK_DISTANCE_MM;
const QR_V = (SCAN_QR_MM / 2 - SCAN_MARK_MM / 2) / MARK_DISTANCE_MM;
const QR_WINDOW = (SCAN_QR_MM * 2.2) / MARK_DISTANCE_MM;

const fail = (message, code) => Object.assign(new Error(message), { status: 422, code });

// Bildecken im Uhrzeigersinn; Drehung r ordnet sie den logischen Ecken des Blatts zu
const IMAGE_CORNERS = ["tl", "tr", "br", "bl"];
const assignCorners = (marks, r) => Object.fromEntries(["tl", "tr", "br", "bl"].map((logical, i) => [logical, marks[IMAGE_CORNERS[(i + r) % 4]]]));

/** QR-Code im erwarteten Bereich neben der rechten oberen Marke lesen (Ausschnitt in Blattrichtung gedreht) */
function readQrNear(img, c) {
  const [tlx, tly] = c.tl, [trx, try_] = c.tr;
  const ex = [trx - tlx, try_ - tly];
  // Senkrechte Richtung: zur unteren linken Marke hin
  let ey = [-ex[1], ex[0]];
  const toBl = [c.bl[0] - tlx, c.bl[1] - tly];
  if (ey[0] * toBl[0] + ey[1] * toBl[1] < 0) ey = [-ey[0], -ey[1]];
  const centre = [tlx + ex[0] * QR_U + ey[0] * QR_V, tly + ex[1] * QR_U + ey[1] * QR_V];
  const len = Math.hypot(ex[0], ex[1]), side = QR_WINDOW * len;
  const N = Math.max(120, Math.min(600, Math.round(side)));
  const ux = [ex[0] / len, ex[1] / len], uy = [ey[0] / len, ey[1] / len];
  const out = new Uint8Array(N * N);
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const a = ((i + 0.5) / N - 0.5) * side, b = ((j + 0.5) / N - 0.5) * side;
      const x = Math.round(centre[0] + ux[0] * a + uy[0] * b), y = Math.round(centre[1] + ux[1] * a + uy[1] * b);
      out[j * N + i] = x >= 0 && y >= 0 && x < img.w && y < img.h ? img.data[y * img.w + x] : 255;
    }
  }
  const code = jsQR(toRgba({ w: N, h: N, data: out }), N, N, { inversionAttempts: "dontInvert" });
  return code?.data ?? null;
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

  let payload = null, rotation = 0, corners = null;
  for (let r = 0; r < 4 && !payload; r++) {
    const c = assignCorners(marks, r);
    const text = readQrNear(img, c);
    const parsed = parseScanPayload(text);
    if (parsed) { payload = parsed; rotation = r; corners = c; }
    else if (text) throw fail("QR-Code gehört nicht zu einem ESAS-Meldezettel", "FOREIGN_QR");
  }
  if (!payload) throw fail("QR-Code nicht lesbar – Seite sauber und gerade einlegen und erneut scannen", "NO_QR");

  const layout = await loadLayout(payload);
  if (!layout) throw fail("Blatt unbekannt – die Feldpositionen dieses Ausdrucks sind nicht mehr vorhanden. Meldung neu drucken.", "NO_LAYOUT");
  if (!layout.scannable) throw fail("Dieses Blatt ist länger als eine Seite und kann nicht ausgewertet werden", "NOT_SCANNABLE");

  const order = ["tl", "tr", "br", "bl"];
  const H = homography(order.map((k) => layout.marks[k]), order.map((k) => corners[k]));
  const threshold = otsuThreshold(img);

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
