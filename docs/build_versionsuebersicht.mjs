#!/usr/bin/env node
// docs/build_versionsuebersicht.mjs
//
// Erzeugt die Versionsübersicht „ESAS – Was ist neu seit Version 1.4“ aus der einzigen Quelle
//   docs/versionsuebersicht/ESAS_Was_ist_neu_seit_Version_1_4.md
// als
//   docs/versionsuebersicht/ESAS_Was_ist_neu_seit_Version_1_4.docx  (Weiterbearbeitung/Weitergabe)
//   docs/versionsuebersicht/ESAS_Was_ist_neu_seit_Version_1_4.pdf   (fertige Übersicht)
//   client/public/ESAS_Was_ist_neu_seit_Version_1_4.pdf               (Abruf in der Anwendung)
// Gestaltung wie die Vorlage vom 30.11.2026: Serifen-Überschriften, serifenlose Fließschrift, Datumszeile,
// wiederkehrende Kopfzeile mit dem Titel und Seitenzahl „Seite x von y“ rechts unten.
//
// Benötigt: npm-Paket "docx" (npm install --no-save docx) und Chrome/Chromium für das PDF
// (puppeteer aus server/node_modules; Pfad bei Bedarf über PUPPETEER_EXECUTABLE_PATH bzw. CHROME_PATH).
// Ohne Chromium: --libreoffice konvertiert das frisch erzeugte DOCX mit soffice.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { writeManifestEntry } from "./docsManifest.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(__dirname, "..");
const require = createRequire(import.meta.url);
const NAME = "ESAS_Was_ist_neu_seit_Version_1_4";
const SRC = path.join("docs", "versionsuebersicht", `${NAME}.md`);
const OUT_DIR = path.join(REPO, "docs", "versionsuebersicht");
const PUBLIC_PDF = path.join(REPO, "client", "public", `${NAME}.pdf`);

// ---------------------------------------------------------------- Markdown -> Blöcke
const md = fs.readFileSync(path.join(REPO, SRC), "utf8").replace(/\r\n/g, "\n");
const blocks = [];
{
  const lines = md.split("\n");
  for (let i = 0; i < lines.length;) {
    const l = lines[i];
    if (!l.trim()) { i++; continue; }
    let m;
    if ((m = l.match(/^(#{1,3}) (.*)$/))) { blocks.push({ type: "h" + m[1].length, text: m[2].trim() }); i++; continue; }
    if (/^\* /.test(l)) {
      const items = [];
      while (i < lines.length && /^(\* |  \S)/.test(lines[i])) {
        if (/^\* /.test(lines[i])) items.push(lines[i].slice(2).trim()); else items[items.length - 1] += " " + lines[i].trim();
        i++;
      }
      blocks.push({ type: "ul", items });
      continue;
    }
    let text = l.trim(); i++;
    while (i < lines.length && lines[i].trim() && !/^(#|\* )/.test(lines[i])) text += " " + lines[i++].trim();
    blocks.push({ type: "p", text });
  }
}
const title = blocks.find((b) => b.type === "h1").text;
const metaLine = blocks[blocks.findIndex((b) => b.type === "h1") + 1]?.text || "";
const body = blocks.slice(blocks.findIndex((b) => b.type === "h1") + 2);

// Inline: **fett**, *kursiv*, `code`
function tokens(text) {
  const out = [];
  const re = /(\*\*[^*]+\*\*|\*[^*\s][^*]*\*|`[^`]+`)/g;
  let last = 0, m;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push({ t: text.slice(last, m.index) });
    const tok = m[0];
    if (tok.startsWith("**")) out.push({ t: tok.slice(2, -2), b: true });
    else if (tok.startsWith("`")) out.push({ t: tok.slice(1, -1), code: true });
    else out.push({ t: tok.slice(1, -1), i: true });
    last = m.index + tok.length;
  }
  if (last < text.length) out.push({ t: text.slice(last) });
  return out;
}

// ---------------------------------------------------------------- HTML/PDF
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const inlineHtml = (text) => tokens(text).map((k) => k.b ? `<strong>${esc(k.t)}</strong>` : k.i ? `<em>${esc(k.t)}</em>` : k.code ? `<code>${esc(k.t)}</code>` : esc(k.t)).join("");

function html() {
  const parts = body.map((b) => {
    if (b.type === "h2") return `<h2>${inlineHtml(b.text)}</h2>`;
    if (b.type === "h3") return `<h3>${inlineHtml(b.text)}</h3>`;
    if (b.type === "ul") return `<ul>${b.items.map((x) => `<li>${inlineHtml(x)}</li>`).join("")}</ul>`;
    return `<p>${inlineHtml(b.text)}</p>`;
  }).join("\n");
  const [date, ...rest] = metaLine.split("·").map((s) => s.trim());
  return `<!DOCTYPE html><html lang="de-AT"><head><meta charset="utf-8"><title>${esc(title)}</title><style>
  @page { size: A4; margin: 22mm 20mm 20mm 20mm; }
  html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  body { font-family: "Inter", "Segoe UI", "Helvetica Neue", Arial, sans-serif; font-size: 10.5pt; line-height: 1.55; color: #1f1f1f; margin: 0; }
  h1, h2, h3 { font-family: "Lora", "Source Serif 4", Georgia, "Times New Roman", serif; font-weight: 500; color: #141413; }
  h1 { font-size: 26pt; margin: 0 0 6pt; line-height: 1.15; }
  h2 { font-size: 17pt; margin: 20pt 0 6pt; break-after: avoid; }
  h3 { font-size: 13pt; margin: 13pt 0 4pt; break-after: avoid; }
  p { margin: 0 0 7pt; }
  ul { margin: 0 0 8pt; padding-left: 16pt; }
  li { margin: 0 0 3pt; break-inside: avoid; }
  li::marker { color: #555; }
  strong { font-weight: 600; }
  em { font-style: italic; color: #1D3D6F; }
  code { font-family: "DejaVu Sans Mono", Consolas, monospace; font-size: 9pt; background: #f2f1ec; padding: 0 2pt; border-radius: 2pt; }
  .meta { display: flex; gap: 6pt; align-items: center; margin: 0 0 12pt; font-size: 9pt; color: #555; }
  .chip { background: #f0efea; border-radius: 4pt; padding: 1pt 6pt; }
  h2 + ul, h3 + ul { margin-top: 2pt; }
  </style></head><body>
  <h1>${esc(title)}</h1>
  <div class="meta"><span class="chip">${esc(date)}</span>${rest.length ? `<span>·</span><span class="chip">${esc(rest.join(" · "))}</span>` : ""}</div>
  ${parts}
  </body></html>`;
}

async function buildPdf() {
  const puppeteer = require(path.join(REPO, "server", "node_modules", "puppeteer"));
  const candidates = [process.env.PUPPETEER_EXECUTABLE_PATH, process.env.CHROME_PATH, "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"].filter(Boolean);
  const executablePath = candidates.find((p) => fs.existsSync(p));
  const browser = await puppeteer.launch({ headless: true, ...(executablePath ? { executablePath } : {}), args: ["--no-sandbox", "--font-render-hinting=none"] });
  try {
    const page = await browser.newPage();
    await page.setContent(html(), { waitUntil: "load" });
    const pdf = await page.pdf({
      format: "A4", printBackground: true, displayHeaderFooter: true,
      margin: { top: "22mm", bottom: "20mm", left: "20mm", right: "20mm" },
      headerTemplate: `<div style="font-family:Inter,Arial,sans-serif;font-size:7.5pt;color:#777;width:100%;padding:0 20mm;">${esc(title)}</div>`,
      footerTemplate: `<div style="font-family:Inter,Arial,sans-serif;font-size:7.5pt;color:#777;width:100%;padding:0 20mm;text-align:right;">Seite <span class="pageNumber"></span> von <span class="totalPages"></span></div>`,
    });
    fs.writeFileSync(path.join(OUT_DIR, `${NAME}.pdf`), pdf);
    fs.copyFileSync(path.join(OUT_DIR, `${NAME}.pdf`), PUBLIC_PDF);
  } finally {
    await browser.close();
  }
}

// ---------------------------------------------------------------- DOCX
async function buildDocx() {
  let docx;
  try { docx = require("docx"); } catch { console.error('Das npm-Paket "docx" fehlt: npm install --no-save docx'); process.exit(1); }
  const { Document, Packer, Paragraph, TextRun, HeadingLevel, Header, Footer, AlignmentType, PageNumber, LevelFormat, ShadingType } = docx;
  const SERIF = "Georgia", SANS = "Arial";
  const runs = (text, base = {}) => tokens(text).map((k) => new TextRun({
    text: k.t, font: k.code ? "Courier New" : SANS, size: k.code ? 18 : 21, bold: !!k.b, italics: !!k.i,
    color: k.i ? "1D3D6F" : "1F1F1F", ...base,
  }));
  const children = [
    new Paragraph({ spacing: { after: 120 }, children: [new TextRun({ text: title, font: SERIF, size: 52, color: "141413" })] }),
    new Paragraph({ spacing: { after: 240 }, shading: { type: ShadingType.CLEAR, color: "auto", fill: "F0EFEA" },
      children: [new TextRun({ text: metaLine, font: SANS, size: 18, color: "555555" })] }),
  ];
  for (const b of body) {
    if (b.type === "h2") children.push(new Paragraph({ heading: HeadingLevel.HEADING_1, spacing: { before: 360, after: 120 }, keepNext: true,
      children: [new TextRun({ text: b.text, font: SERIF, size: 34, color: "141413" })] }));
    else if (b.type === "h3") children.push(new Paragraph({ heading: HeadingLevel.HEADING_2, spacing: { before: 240, after: 80 }, keepNext: true,
      children: [new TextRun({ text: b.text, font: SERIF, size: 26, color: "141413" })] }));
    else if (b.type === "ul") for (const it of b.items) children.push(new Paragraph({ numbering: { reference: "bullets", level: 0 }, spacing: { after: 60 }, children: runs(it) }));
    else children.push(new Paragraph({ spacing: { after: 140 }, children: runs(b.text) }));
  }
  const doc = new Document({
    creator: "ESAS", title, description: "Versionsübersicht seit ESAS 1.4",
    styles: { default: { document: { run: { font: SANS, size: 21 } } } },
    numbering: { config: [{ reference: "bullets", levels: [{ level: 0, format: LevelFormat.BULLET, text: "•", alignment: AlignmentType.LEFT,
      style: { paragraph: { indent: { left: 360, hanging: 240 } } } }] }] },
    sections: [{
      properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 1247, bottom: 1134, left: 1134, right: 1134 } } },
      headers: { default: new Header({ children: [new Paragraph({ children: [new TextRun({ text: title, font: SANS, size: 15, color: "777777" })] })] }) },
      footers: { default: new Footer({ children: [new Paragraph({ alignment: AlignmentType.RIGHT, children: [
        new TextRun({ children: ["Seite ", PageNumber.CURRENT, " von ", PageNumber.TOTAL_PAGES], font: SANS, size: 15, color: "777777" })] })] }) },
      children,
    }],
  });
  fs.writeFileSync(path.join(OUT_DIR, `${NAME}.docx`), await Packer.toBuffer(doc));
}

await buildDocx();
if (process.argv.includes("--no-pdf")) {
  console.log(`Versionsübersicht erzeugt: ${NAME}.docx (Manifest unverändert)`);
  process.exit(0);
}
if (process.argv.includes("--libreoffice")) {
  const tmp = fs.mkdtempSync(path.join(OUT_DIR, ".convert-"));
  try {
    execFileSync("soffice", ["--headless", "--convert-to", "pdf", "--outdir", tmp, path.join(OUT_DIR, `${NAME}.docx`)], {stdio:"inherit"});
    const pdf = path.join(tmp, `${NAME}.pdf`);
    if (!fs.statSync(pdf).size) throw Error("Leeres PDF");
    fs.renameSync(pdf, path.join(OUT_DIR, `${NAME}.pdf`));
    fs.copyFileSync(path.join(OUT_DIR, `${NAME}.pdf`), PUBLIC_PDF);
  } finally { fs.rmSync(tmp, {recursive:true,force:true}); }
} else await buildPdf();
writeManifestEntry(SRC, [
  path.join("docs", "versionsuebersicht", `${NAME}.docx`),
  path.join("docs", "versionsuebersicht", `${NAME}.pdf`),
  path.join("client", "public", `${NAME}.pdf`),
]);
console.log(`Versionsübersicht erzeugt: ${NAME}.docx / .pdf`);
