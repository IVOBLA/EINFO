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

import { directCommunicationText } from "./utils/directCommunication.mjs";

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

const CONFIRM_ROLE_INFO = {
  LTSTB: { label: "LtStb", description: "Leiter Stab" },
  LTSTBSTV: { label: "LtStbStv", description: "Stellv. Leiter Stab" },
  S3: { label: "S3", description: null }
};
const DEFAULT_CONFIRM_TEXT = (() => {
  const info = CONFIRM_ROLE_INFO.LTSTB;
  if (!info) return "LtStb (Leiter Stab)";
  return info.description ? `${info.label} (${info.description})` : info.label;
})();

const INTERNAL_RECIPIENT_IDS = new Set(["EL", "LTSTB", "LTSTBSTV", "S1", "S2", "S3", "S4", "S5", "S6"]);
const TRUTHY_PATTERN = /^(1|true|ja|yes|on)$/i;

function canonicalRoleId(raw) {
  return String(raw ?? "").trim().toUpperCase();
}

function confirmRoleDisplay(raw) {
  const role = canonicalRoleId(raw);
  const info = CONFIRM_ROLE_INFO[role];
  if (!info) return role || DEFAULT_CONFIRM_TEXT;
  return info.description ? `${info.label} (${info.description})` : info.label;
}

function formatConfirmTimestamp(value) {
  if (value === null || value === undefined) return "";
  if (Number.isFinite(value)) {
    const d = new Date(value);
    if (!Number.isNaN(d.valueOf())) return d.toLocaleString("de-DE");
  }
  const numeric = Number(value);
  if (Number.isFinite(numeric)) {
    const d = new Date(numeric);
    if (!Number.isNaN(d.valueOf())) return d.toLocaleString("de-DE");
  }
  const d = new Date(value);
  if (!Number.isNaN(d.valueOf())) return d.toLocaleString("de-DE");
  return "";
}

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

// ---------- Helpers ----------
function esc(s) {
  return String(s ?? "").
  replace(/&/g, "&amp;").replace(/</g, "&lt;").
  replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
function yes(b) {return b ? "☑" : "☐";}
const fmt = (s) => String(s ?? "");
const sanitizeZu = (value) => typeof value === "string" ? value.trim() : "";
const sanitizeRecipient = (value) => typeof value === "string" ? value.trim() : "";
const parseAnvon = (raw) => {
  const s = String(raw || "").trim();
  if (/^an\s*:/i.test(s)) return { dir: "an", name: s.replace(/^an\s*:/i, "").trim() };
  if (/^von\s*:/i.test(s)) return { dir: "von", name: s.replace(/^von\s*:/i, "").trim() };
  return { dir: "", name: s };
};

function sheetHtml(item, recipient, nr) {
  const u = item?.uebermittlungsart || {};
  const { dir } = parseAnvon(item?.anvon || "");
  const mass = Array.isArray(item?.massnahmen) ? item.massnahmen : [];
  const ergehtSet = new Set(Array.isArray(item?.ergehtAn) ? item.ergehtAn : []);
  const EA = ["EL", "LtStb", "S1", "S2", "S3", "S4", "S5", "S6"];
  const displayNr = !nr || nr === "blank" ? "" : nr;
  const displayZu = nr === "blank" ? "" : sanitizeZu(item?.zu);
  const recipientLabel = sanitizeRecipient(recipient);
  const normalizedRecipient = canonicalRoleId(recipientLabel);
  const extraRecipient = sanitizeRecipient(item?.ergehtAnText);
  const displayOtherRecipient = extraRecipient || (
  !normalizedRecipient || !INTERNAL_RECIPIENT_IDS.has(normalizedRecipient) ? recipientLabel : "");
  const confirm = item?.otherRecipientConfirmation && typeof item.otherRecipientConfirmation === "object" ?
  item.otherRecipientConfirmation :
  null;
  const msManualConfirm = item?.msManualLtStbConfirmation && typeof item.msManualLtStbConfirmation === "object" ?
  item.msManualLtStbConfirmation :
  null;
  const confirmActive = !!confirm?.confirmed;
  const msManualActive = !confirmActive && !!msManualConfirm?.confirmed;
  const directText = !confirmActive && !msManualActive ? directCommunicationText(item?.directCommunication) : "";
  let confirmText = "";
  if (confirmActive) {
    // LtStb/primary confirmation
    const roleId = canonicalRoleId(confirm?.byRole);
    const roleInfo = CONFIRM_ROLE_INFO[roleId];
    const roleText = roleInfo?.description || roleInfo?.label || confirmRoleDisplay(confirm?.byRole);
    const name = fmt(confirm?.by).trim();
    let line = name;
    if (roleText) {
      line = line ? `${line} (${roleText})` : roleText;
    }
    const time = formatConfirmTimestamp(confirm?.at);
    confirmText = line ? `Bestätigt durch: ${line}` : "Bestätigt";
    if (time) {
      confirmText = `${confirmText} – ${time}`;
    }
  } else if (msManualActive) {
    // MS manual confirmation: "Der Benutzer <Name> bestätigt, dass der LtStb manuell abgezeichnet hat!"
    const name = fmt(msManualConfirm?.by).trim() || "Unbekannt";
    const time = formatConfirmTimestamp(msManualConfirm?.at);
    confirmText = `Der Benutzer ${name} bestätigt, dass der LtStb manuell abgezeichnet hat!`;
    if (time) {
      confirmText = `${confirmText} – ${time}`;
    }
  } else if (directText) {
    // E-Mail direkt aus dem Postfach einer Stabsstelle: "Durch S2 direkt kommuniziert 30.11.2026 13:05"
    confirmText = directText;
  } else {
    confirmText = `Bestätigt durch: ${DEFAULT_CONFIRM_TEXT}`;
  }
  const confirmHtml = confirmText ?
  `<div class="ea-confirm${confirmActive ? " ea-confirm--active" : ""}"><span class="ea-confirm-text">${esc(confirmText)}</span></div>` :
  "";
  const confirmSection = confirmHtml ? `<div class=\"cell\">${confirmHtml}</div>` : "";

  return `<!doctype html>
<html lang="de"><head><meta charset="utf-8"/>
<title>Protokoll ${nr}</title>
<style>
  @page { size: A4; margin: 6mm; }
  body { font-family: system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial, sans-serif; margin:0; padding:0; font-size:12px; }
  .sheet { border: 2px solid #111; border-radius: 10px; padding: 6px; }
  .header { display:grid; grid-template-columns: 9fr 3fr; }
  .title { font-weight: 800; font-size: 20px; letter-spacing:.4px; padding:8px; }
  .nrbox { border-left: 2px solid #111; display:flex; flex-direction:column; }
  .nrbox .section { border-bottom: 2px solid #111; }
  .nrbox .section:last-child { border-bottom:none; }
  .nrbox .lbl { font-size: 11px; color:#555; border-bottom:2px solid #111; padding:4px 8px; }
  .nrbox .val { font-size: 22px; text-align:center; padding:8px 8px; font-weight:800; min-height: 26px; }
  .nrbox .val-zu { font-size: 20px; }

  /* Grids */
  .row3 { display: grid; grid-template-columns: 6fr 4fr 3fr; column-gap: 6px; }
  .row  { display: grid; grid-template-columns: 1fr 1fr; column-gap: 6px; }

  .cell  { border-top: 2px solid #111; padding: 4px 5px; }
  .label { font-size: 11px; color: #555; margin-bottom: 3px; }
  .input { border:1px solid #999; border-radius:5px; padding:5px 7px; min-height: 26px; }

  .mh160 { min-height: 200px; }
  .info-field { min-height: 100mm; }
  .mh100 { min-height: 36px; }

  .tgrid { display:grid; grid-template-columns: 6fr 5fr 1fr; }
  .tgrid .cell { padding:4px 6px; font-size:12px; line-height:1.3; }
  .thead { background:#f1f5f9; font-weight:600; }
  .thead .cell { font-size:11px; text-transform:uppercase; letter-spacing:.4px; }
  .chk   { text-align:center; display:flex; align-items:center; justify-content:center; }
  .typ-list { display:flex; flex-direction:column; gap:4px; font-size:11px; line-height:1.2; }
  .typ-item { display:flex; align-items:center; gap:6px; }
  .typ-box { font-size:13px; }

  .pb    { page-break-after: always; }

  .vstack { display:flex; flex-direction:column; gap:6px; }

  /* Von + Priorität */
  .prio-badge { display:inline-block; background:#fff3cd; border:1px solid #e67e22;
                color:#c0392b; font-weight:700; font-size:10px; padding:1px 6px;
                border-radius:4px; letter-spacing:.3px; }

  .pre { white-space: pre-wrap; overflow-wrap: anywhere; }

  .ea-row   { display:grid; grid-template-columns: 1fr 260px; column-gap: 6px; align-items:center; }
  .ea-left  { display:flex; align-items:center; gap:6px; flex-wrap:wrap; font-size: 11px; }
  .ea-left span { display:inline-flex; align-items:center; gap:4px; }
  .ea-right { display:flex; align-items:center; gap:4px; font-size:11px; }
  .ea-input { min-width: 180px; width:100%; }
  .ea-confirm { margin-top:8px; font-size:12px; color:#4b5563; font-weight:600; }
  .ea-confirm-text { display:block; }
  .ea-confirm--active { color:#dc2626; }
</style></head><body>
<div class="sheet">
  <div class="header">
    <div class="title">MELDUNG/INFORMATION</div>
    <div class="nrbox">
      <div class="section">
        <div class="lbl">PROTOKOLL-NR</div>
        <div class="val">${esc(displayNr || "")}</div>
      </div>
      <div class="section">
        <div class="lbl">ZU</div>
        <div class="val val-zu">${esc(displayZu || "")}</div>
      </div>
    </div>
  </div>

  <!-- Obere Zeile: Datum | Uhrzeit | Typ -->
  <div class="row3 cell">
    <div>
      <div class="label">Datum</div>
      <div class="input">${esc(fmt(item?.datum))}</div>
    </div>
    <div>
      <div class="label">Uhrzeit</div>
      <div class="input">${esc(fmt(item?.zeit))}</div>
    </div>
    <div>
      <div class="label">Typ</div>
      <div class="typ-list">
        <span class="typ-item"><span class="typ-box">${yes((item?.infoTyp || "Information") === "Information")}</span> Information</span>
        <span class="typ-item"><span class="typ-box">${yes((item?.infoTyp || "Information") === "Auftrag")}</span> Auftrag</span>
        <span class="typ-item"><span class="typ-box">${yes((item?.infoTyp || "Information") === "Lagemeldung")}</span> Lagemeldung</span>
      </div>
    </div>
  </div>

  <!-- Zweite Zeile: Von | Kanal | Richtung (Typ steht oben drüber) -->
  <div class="row3 cell">
    <div>
      <div class="label">Von${item?.prioritaet ? ' &nbsp;<span class="prio-badge">PRIORITÄT</span>' : ''}</div>
      <div class="input">
        ${esc((item?.anvon || "").replace(/^(an|von)\s*:/i, "").trim())}
      </div>
    </div>

    <div>
      <div class="label">Kanal</div>
      <div class="input">${esc(fmt(u?.kanalNr))}</div>
    </div>

    <div>
      <div class="label">Richtung</div>
      <div class="vstack">
        <div>${yes(!!u?.ein)} Eingang</div>
        <div>${yes(!!u?.aus)} Ausgang</div>
      </div>
    </div>
  </div>

  <div class="cell">
    <div class="label">Information/Auftrag</div>
    <div class="input mh160 info-field pre">${esc(fmt(item?.information))}</div>
  </div>

  <!-- Rückmeldung wieder untereinander (volle Breite) -->
  <div class="cell">
    <div class="label">Rückmeldung 1</div>
    <div class="input mh100 pre">${esc(fmt(item?.rueckmeldung1))}</div>
  </div>

  <div class="cell">
    <div class="label">ergeht an:</div>
    <div class="ea-row">
      <div class="ea-left">
        ${EA.map((k) => `<span>${yes(ergehtSet.has(k))} ${k}</span>`).join("")}
      </div>
      <div class="ea-right">
        <span style="color:#555">Externer Empf.:</span>
        <span class="input ea-input">${esc(displayOtherRecipient)}</span>
      </div>
    </div>
  </div>

  <div class="cell">
    <div class="tgrid thead">
      <div class="cell" style="border-top:none">Maßnahme</div>
      <div class="cell" style="border-top:none">Verantwortlich</div>
      <div class="cell chk" style="border-top:none">Erledigt</div>
    </div>
    ${Array.from({ length: 5 }).map((_, i) => {
    const m = mass[i] || {};
    return `<div class="tgrid">
        <div class="cell">${esc(fmt(m.massnahme))}</div>
        <div class="cell">${esc(fmt(m.verantwortlich))}</div>
        <div class="cell chk">${yes(!!m.done)}</div>
      </div>`;
  }).join("")}
  </div>
  ${confirmSection}
</div>
</body></html>`;
}

// ---------- Render ----------
const withProtocolPdfPage = createProtocolPdfBrowser(() => puppeteer.launch({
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

  await withProtocolPdfPage(async page => {
    const pagesHtml = list.map((r) => sheetHtml(item, r, nr)).join('<div class="pb"></div>');
    await page.setViewport({ width: 1240, height: 1754, deviceScaleFactor: 2 });
    await page.setContent(pagesHtml, { waitUntil: "load" });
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
    if (!/^protokoll_blank_[0-9]+\.pdf$/.test(req.params.file)) return res.status(404).end();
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
