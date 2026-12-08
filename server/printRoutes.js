// server/printRoutes.js  (ESM)
import express from "express";
import { randomUUID } from "node:crypto";
import { createOperationalProtocolDocuments } from "./services/operationalProtocolDocuments.mjs";
import { actorOf, expectedRevision, expectedScope } from "./routes/operationalHttp.mjs";
import fs from "fs/promises";
import fss from "fs";
import path from "path";

import puppeteer from "puppeteer";
import { createProtocolPdfBrowser } from "./utils/protocolPdfBrowser.mjs";

import { sheetHtml } from "./utils/protocolSheetHtml.mjs";
import { createScanSheet, measureScanSheets, scanPrintEnabled, PRINT_CONTENT_WIDTH_PX } from "./services/scan/scanSheets.mjs";

import { User_authMiddleware, User_requireAdmin } from "./User_auth.mjs";
import { MELDUNG_PDF_DIR, SERVER_PRINT_PDF_DIR, ALL_PROTOCOL_PDF_DIRS, ensurePdfDirectories } from "./utils/pdfPaths.mjs";
import { buildPrintSheetList, createPrintCopiesStore } from "./utils/printCopiesConfig.mjs";

await ensurePdfDirectories(ALL_PROTOCOL_PDF_DIRS);

const SECURE_COOKIES = process.env.KANBAN_COOKIE_SECURE === "1";

// immer mindestens eine Zusatzkopie
const EXTRA_COPIES = 1;
const EXTRA_COPY_LABEL = "Archiv";
// Druckanzahl automatisch (je Empfänger) oder fix – Adminpanel → "Protokolldruck"
const printCopiesStore = createPrintCopiesStore();

const router = express.Router();
router.use(User_authMiddleware({ secureCookies: SECURE_COOKIES }));

const TRUTHY_PATTERN = /^(1|true|ja|yes|on)$/i;
function truthyFlag(value) {
  if (value === true) return true;
  if (value === false) return false;
  if (typeof value === "number") return !Number.isNaN(value) && value !== 0;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return false;
    return TRUTHY_PATTERN.test(trimmed);
  }
  return false;
}

// ---------- Render ----------
export const withProtocolPdfPage = createProtocolPdfBrowser(() => puppeteer.launch({
  headless: true,
  args: ["--no-sandbox", "--font-render-hinting=none"],
  executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || undefined
}));
export async function renderBundlePdf(item, recipients, nr, { outputDir = MELDUNG_PDF_DIR, singleCopy = false } = {}) {
  let list;
  if (nr === "blank" || singleCopy) {
    // Leerformular bzw. singleCopy (Einzeldruck Nicht-MS): genau die übergebenen Blätter, keine Archivkopie
    list = [...recipients];
  } else {
    // Mehrkopien-Druck: Anzahl automatisch (Empfänger + Archiv) oder fix laut Adminpanel
    const copiesConfig = await printCopiesStore.load();
    list = buildPrintSheetList(recipients, copiesConfig, { archiveLabel: EXTRA_COPY_LABEL, extraCopies: EXTRA_COPIES });
  }

  const outName = `protokoll_${nr ?? "neu"}_${Date.now()}_${randomUUID()}.pdf`;
  const outPath = path.join(outputDir, outName);

  await fs.mkdir(outputDir, { recursive: true });

  // Meldezettel-Scan (optional, Adminpanel): Passmarken + QR-Code je Blatt, Feldpositionen werden gemessen
  const scanKind = nr === "blank" ? "blank" : "entry";
  const scanNr = scanKind === "entry" ? Number(nr) : null;
  const withScan = (scanKind === "blank" || Number.isSafeInteger(scanNr) && scanNr > 0) && await scanPrintEnabled(scanKind);
  const scanSheets = withScan ? await Promise.all(list.map(() => createScanSheet({ kind: scanKind, nr: scanNr }))) : [];

  await withProtocolPdfPage(async page => {
    const pagesHtml = list.map((r, i) => sheetHtml(item, r, nr, scanSheets[i] || null)).join('<div class="pb"></div>');
    // Mit Scan in Druckbreite rendern, damit die gemessenen Positionen dem PDF entsprechen
    await page.setViewport(withScan
      ? { width: PRINT_CONTENT_WIDTH_PX, height: 1077, deviceScaleFactor: 1 }
      : { width: 1240, height: 1754, deviceScaleFactor: 2 });
    await page.setContent(pagesHtml, { waitUntil: "load" });
    if (withScan) await measureScanSheets(page, scanSheets, { item, recipients: list });
    await page.pdf({
      path: outPath,
      format: "A4",
      printBackground: true,
      margin: { top: "6mm", right: "6mm", bottom: "6mm", left: "6mm" }
    });
  });
  return { fileName: outName, pageCount: list.length };
}

// ---------- Routes ----------
// WICHTIG: Spezifische Routen (/blank/...) MÜSSEN vor den parametrisierten (/:nr/...) stehen,
// sonst wird "blank" als :nr interpretiert (-> NOT_FINALIZED).
router.post("/blank/print", User_requireAdmin, async (req, res) => {
  try {
    const { fileName, pageCount } = await renderBundlePdf({ infoTyp: "__blank__" }, [""], "blank", { outputDir: MELDUNG_PDF_DIR });
    res.json({
      ok: true,
      file: fileName,
      fileUrl: `/api/protocol/blank/print/file/${encodeURIComponent(fileName)}`,
      pages: pageCount
    });
  } catch (e) {
    if (e.status === 503) return res.status(503).json({ ok: false, error: e.message });
    console.error("[print-blank] error:", e);
    res.status(500).json({ ok: false, error: e?.message || String(e) });
  }
});

router.get("/blank/print/file/:file", User_requireAdmin, async (req, res) => {
  try {
    // Dateiname aus renderBundlePdf: protokoll_blank_<zeit>_<uuid>.pdf (ältere Form ohne UUID weiterhin erlaubt)
    if (!/^protokoll_blank_[0-9]+(?:_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})?\.pdf$/.test(req.params.file)) return res.status(404).end();
    sendPdf(res, req.params.file);
  } catch (e) {
    console.error("[print-file-blank] unexpected error", e);
    res.status(500).end();
  }
});

router.post("/:nr/print", express.json(), async (req, res) => {
  try {
    const nr = req.params.nr;
    const scope = expectedScope(req),actor = actorOf(req),revision = expectedRevision(req, true);
    const scopeRaw = typeof req.body?.scope === "string" ? req.body.scope.trim().toLowerCase() : "";
    const outputDir = truthyFlag(req.body?.serverPrint) || ["server", "protocol", "meldung"].includes(scopeRaw) ? SERVER_PRINT_PDF_DIR : MELDUNG_PDF_DIR;
    return res.json(await req.operationalPrint.print({ scope, nr: Number(nr), actor, expectedRevision: revision, recipients: req.body?.recipients, outputDir }));
  } catch (e) {
    if (e.status) return res.status(e.status).json({ ok: false, error: e.message });
    console.error("[print] error:", e);
    if (e?.code === "EINFO_DATABASE_UNAVAILABLE") return res.status(503).json({ ok: false, error: "Druckanzahl-Konfiguration nicht verfügbar" });
    res.status(500).json({ ok: false, error: e?.message || String(e) });
  }
});

// ---- Single-copy print for non-MS roles (no DuMeBest required) ----
router.post("/:nr/print-single", express.json(), async (req, res) => {
  try {
    const nr = req.params.nr;
    return res.json(await req.operationalPrint.print({ scope: expectedScope(req), nr: Number(nr), actor: actorOf(req),
      expectedRevision: expectedRevision(req, true), mode: "single", outputDir: MELDUNG_PDF_DIR }));
  } catch (e) {
    if (e.status) return res.status(e.status).json({ ok: false, error: e.message });
    console.error("[print-single] error:", e);
    res.status(500).json({ ok: false, error: e?.message || String(e) });
  }
});

function resolveCandidatePaths(rawName) {
  const safeName = path.basename(String(rawName || ""));
  const candidateDirs = ALL_PROTOCOL_PDF_DIRS.length ? ALL_PROTOCOL_PDF_DIRS : [MELDUNG_PDF_DIR];
  return {
    safeName,
    candidates: candidateDirs.map((dir) => path.join(dir, safeName))
  };
}

function sendPdf(res, name) {
  const { safeName, candidates } = resolveCandidatePaths(name);
  const filePath = candidates.find((candidate) => fss.existsSync(candidate));
  if (!filePath) {
    res.status(404).end();
    return;
  }
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `inline; filename="${safeName}"`);
  res.sendFile(filePath, (err) => {
    if (!err) return;
    console.error("[print-file] error while sending", safeName, err);
    if (err.code === "ENOENT") {
      if (!res.headersSent) res.status(404).end();
      return;
    }
    if (!res.headersSent) res.status(500).end();
  });
}

router.get("/:nr/print/file/:file", async (req, res) => {
  try {
    actorOf(req);
    const raw = req.query.coreScope;
    if (typeof raw !== "string") return res.status(428).end();
    // Validate the query scope exactly like a mutation header, with no fallback
    // to the current GZ when an old print URL is reused after a start/reset.
    const scope = expectedScope({ get: () => raw });
    await req.operationalPrint.verifyFile({ scope, nr: Number(req.params.nr), fileName: req.params.file });
    sendPdf(res, req.params.file);
  } catch (e) {
    if (e.status) return res.status(e.status).end();
    console.error("[print-file] unexpected error", e);
    res.status(500).end();
  }
});

// Einhängen
export function attachPrintRoutes(app, base = "/api/protocol", { domain } = {}) {
  if (!domain) throw new TypeError("Operational print domain required");
  const documents = createOperationalProtocolDocuments({ domain, renderBundlePdf });
  app.use(base, (req, _res, next) => {req.operationalPrint = documents;next();}, router);
}
export default attachPrintRoutes;
