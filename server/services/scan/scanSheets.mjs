// server/services/scan/scanSheets.mjs
//
// Druckseite des Meldezettel-Scans: QR-Code je Blatt erzeugen, nach dem Rendern die Feldpositionen messen
// und je Blatt-ID speichern. Wird von printRoutes.renderBundlePdf und vom Scan-Dienst (Leerformular neu
// vermessen) verwendet.
import QRCode from "qrcode";
import path from "node:path";
import { DATA_ROOT } from "../../utils/pdfPaths.mjs";
import { BLANK_SHEET_ID, encodeScanPayload, measureScanSheetsInBrowser, newSheetId, PRINTABLE_PAGE_HEIGHT_PX } from "../../utils/scanForm.mjs";
import { createScanLayoutStore } from "./scanLayoutStore.mjs";
import { createScanConfigStore } from "../../utils/scanConfig.mjs";

// Breite des bedruckbaren Bereichs (A4 210 mm − 2 × 6 mm Rand) in CSS-Pixeln. Gemessen wird in dieser Breite,
// damit die Positionen dem Layout im PDF entsprechen.
export const PRINT_CONTENT_WIDTH_PX = Math.round(((210 - 12) / 25.4) * 96);
export const SCAN_DIR = path.join(DATA_ROOT, "scan");

let defaultLayoutStore = null;
export function scanLayoutStore() {
  defaultLayoutStore ??= createScanLayoutStore({ dir: path.join(SCAN_DIR, "layouts") });
  return defaultLayoutStore;
}

const scanConfigStore = createScanConfigStore();
/** Druck mit Passmarken? Fehler beim Lesen der Einstellung dürfen den Druck nicht verhindern. */
export async function scanPrintEnabled(kind, { load = () => scanConfigStore.load() } = {}) {
  try {
    const cfg = await load();
    return kind === "blank" ? cfg.print.blank : cfg.print.entries;
  } catch (err) {
    console.warn("[scan] Einstellung nicht lesbar – Druck ohne Passmarken:", err?.message || err);
    return false;
  }
}

/** Blatt-ID und QR-Code für ein Blatt. Leerformular: feste ID, kein QR-Code. */
export async function createScanSheet({ kind, nr = null }) {
  if (kind === "blank") return { sheetId: BLANK_SHEET_ID, qrSvg: null, kind, nr: null };
  const sheetId = newSheetId();
  const qrSvg = await QRCode.toString(encodeScanPayload({ kind, nr, sheetId }), { type: "svg", margin: 1, errorCorrectionLevel: "L" });
  return { sheetId, qrSvg, kind, nr };
}

/**
 * Nach page.setContent: Feldpositionen aller Blätter messen und speichern.
 * @returns gemessene Layouts (in Blattreihenfolge)
 */
export async function measureScanSheets(page, sheets, { item, recipients, store = scanLayoutStore() }) {
  const measured = await page.evaluate(measureScanSheetsInBrowser);
  const layouts = [];
  for (let i = 0; i < measured.length; i++) {
    const m = measured[i], sheet = sheets.find((s) => s?.sheetId === m.sheetId);
    if (!sheet) continue;
    const scannable = m.height <= PRINTABLE_PAGE_HEIGHT_PX && ["tl", "tr", "bl", "br"].every((k) => Array.isArray(m.marks[k]));
    const layout = {
      sheetId: m.sheetId, kind: sheet.kind, nr: sheet.nr, recipient: String(recipients?.[i] ?? ""),
      revision: Number.isSafeInteger(item?.revision) ? item.revision : null,
      // Identität der gedruckten Meldung: Protokollnummern beginnen je Arbeitsbereich neu – ohne diese Prüfung
      // könnte ein alter Ausdruck einer fremden Meldung mit gleicher Nummer zugeordnet werden.
      entryId: sheet.kind === "entry" && item?.id != null ? String(item.id) : null,
      width: m.width, height: m.height, marks: m.marks, qr: m.qr, hasQr: !!m.hasQr, title: m.title, fields: m.fields, scannable,
    };
    await store.save(layout);
    layouts.push(layout);
  }
  store.prune().catch(() => {});
  return layouts;
}

/**
 * Leerformular neu vermessen (wenn das Layout eines älteren Leerformular-Ausdrucks fehlt – das Layout des
 * Leerformulars ist für alle Ausdrucke derselben ESAS-Version gleich).
 * @param renderPage withProtocolPdfPage aus printRoutes.js (gemeinsamer Browser)
 */
export async function measureBlankLayout(renderPage, { store = scanLayoutStore() } = {}) {
  const { sheetHtml } = await import("../../utils/protocolSheetHtml.mjs");
  const sheet = await createScanSheet({ kind: "blank" });
  return renderPage(async (page) => {
    await page.setViewport({ width: PRINT_CONTENT_WIDTH_PX, height: 1077, deviceScaleFactor: 1 });
    await page.setContent(sheetHtml({ infoTyp: "__blank__" }, "", "blank", sheet), { waitUntil: "load" });
    const [layout] = await measureScanSheets(page, [sheet], { item: {}, recipients: [""], store });
    return layout || null;
  });
}
