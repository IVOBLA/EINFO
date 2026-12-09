// server/services/scan/pdfPages.mjs
//
// PDF (vom Scanner oder als Datei hochgeladen) → je Seite ein Graustufenbild für die Meldezettel-Erkennung.
// pdf.js (pdfjs-dist) rendert im Serverprozess mit @napi-rs/canvas – offline, ohne Browser und ohne Systempaket;
// damit funktionieren alle üblichen Scanner-PDFs (JPEG, Flate, Schwarz/Weiß mit CCITT oder JBIG2).
import { createRequire } from "node:module";
import path from "node:path";
import { encodePng } from "./imageOps.mjs";

// Zusatzdateien von pdf.js: WASM-Decoder (JBIG2 – Schwarz/Weiß-Scans, z. B. Kyocera „hochkomprimiertes PDF“;
// ohne sie lässt pdf.js diese Bildteile kommentarlos weg) und Standardschriften. Pfad mit abschließendem „/“.
const pdfjsDir = path.dirname(createRequire(import.meta.url).resolve("pdfjs-dist/package.json"));
const PDFJS_WASM_DIR = path.join(pdfjsDir, "wasm") + path.sep;
const PDFJS_FONT_DIR = path.join(pdfjsDir, "standard_fonts") + path.sep;

export const PDF_RENDER_DPI = 300;
export const PDF_MAX_PAGES = 30;

export const isPdf = (buffer) => Buffer.isBuffer(buffer) && buffer.length > 4 && buffer.subarray(0, 5).toString("latin1") === "%PDF-";

const fail = (message, status = 422) => Object.assign(new Error(message), { status });

let pdfjsPromise = null;
async function loadPdfjs() {
  // Legacy-Build: für Node gedacht (keine Browser-APIs nötig); Canvas über @napi-rs/canvas
  pdfjsPromise ||= import("pdfjs-dist/legacy/build/pdf.mjs");
  return pdfjsPromise;
}

/**
 * @param buffer PDF-Datei
 * @returns {Promise<Buffer[]>} PNG (Graustufen) je Seite, in Seitenreihenfolge
 */
export async function pdfToPngPages(buffer, { dpi = PDF_RENDER_DPI, maxPages = PDF_MAX_PAGES } = {}) {
  if (!isPdf(buffer)) throw fail("Keine PDF-Datei", 415);
  let pdfjs;
  try { pdfjs = await loadPdfjs(); } catch (err) { throw fail(`PDF-Umwandlung nicht verfügbar: ${err?.message || err}`, 500); }
  const task = pdfjs.getDocument({
    data: new Uint8Array(buffer), isEvalSupported: false, useSystemFonts: false, verbosity: 0,
    wasmUrl: PDFJS_WASM_DIR, standardFontDataUrl: PDFJS_FONT_DIR,
  });
  let doc;
  try {
    doc = await task.promise;
  } catch (err) {
    await task.destroy().catch(() => {});
    throw fail(`PDF nicht lesbar: ${err?.message || err}`);
  }
  try {
    if (doc.numPages > maxPages) throw fail(`PDF hat ${doc.numPages} Seiten – höchstens ${maxPages} je Datei`, 413);
    const pages = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const viewport = page.getViewport({ scale: dpi / 72 });
      const width = Math.ceil(viewport.width), height = Math.ceil(viewport.height);
      const canvasAndContext = doc.canvasFactory.create(width, height);
      const ctx = canvasAndContext.context;
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, width, height);
      await page.render({ canvas: canvasAndContext.canvas, canvasContext: ctx, viewport }).promise;
      const rgba = ctx.getImageData(0, 0, width, height).data;
      const gray = new Uint8Array(width * height);
      for (let i = 0, j = 0; j < gray.length; i += 4, j++) gray[j] = (rgba[i] * 299 + rgba[i + 1] * 587 + rgba[i + 2] * 114) / 1000;
      pages.push(encodePng({ w: width, h: height, data: gray }));
      doc.canvasFactory.destroy(canvasAndContext);
      page.cleanup();
    }
    return pages;
  } finally {
    await task.destroy();
  }
}
