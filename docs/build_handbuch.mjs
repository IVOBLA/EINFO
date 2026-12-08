#!/usr/bin/env node
// Erzeugt das Installationshandbuch als DOCX (und PDF, falls LibreOffice vorhanden ist)
// aus der einzigen Quelle docs/INSTALLATION.md.
//
//   node docs/build_handbuch.mjs                 -> Installationshandbuch_ESAS.docx + .pdf im Repo-Wurzelverzeichnis
//   node docs/build_handbuch.mjs --no-pdf        -> nur DOCX
//   node docs/build_handbuch.mjs --out DIR       -> Ausgabe in DIR
//
// Dasselbe Skript erzeugt auch die Benutzer-Hilfen (i-Button rechts unten) aus Markdown:
//   node docs/build_handbuch.mjs --src docs/hilfe/Hilfe_Postfach.md --name ESAS_Hilfe_Postfach \
//        --kind Benutzerhandbuch --audience "Bedienungsanleitung für Stabspersonal" \
//        --out docs --pdf-out client/public --pdf-name Hilfe_Postfach
//   (alle Hilfen auf einmal: node docs/build_hilfe.mjs)
//
// Benötigt das npm-Paket "docx" (nicht Teil der Laufzeit-Abhängigkeiten):
//   npm install --no-save docx      (im Repo) oder   npm install -g docx

import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(__dirname, "..");
const require = createRequire(import.meta.url);

function loadDocx() {
  try { return require("docx"); } catch { /* weiter mit globalem Pfad */ }
  try {
    const globalRoot = execFileSync("npm", ["root", "-g"], { encoding: "utf8" }).trim();
    return require(path.join(globalRoot, "docx"));
  } catch {
    console.error('Das npm-Paket "docx" fehlt. Installieren mit: npm install --no-save docx');
    process.exit(1);
  }
}

const {
  Document, Packer, Paragraph, TextRun, HeadingLevel, AlignmentType, Table, TableRow, TableCell,
  WidthType, ShadingType, BorderStyle, LevelFormat, Header, Footer, PageNumber, PageBreak,
  Bookmark, InternalHyperlink, PageReference, TabStopType, TabStopPosition, LeaderType,
} = loadDocx();

// ---------------------------------------------------------------- Optionen
const args = process.argv.slice(2);
const noPdf = args.includes("--no-pdf");
const outIdx = args.indexOf("--out");
const opt = (name, fallback) => {
  const idx = args.indexOf(name);
  return idx >= 0 && args[idx + 1] ? args[idx + 1] : fallback;
};
const OUT_DIR = outIdx >= 0 ? path.resolve(args[outIdx + 1]) : REPO;
const SRC = path.resolve(REPO, opt("--src", path.join("docs", "INSTALLATION.md")));
const SRC_REL = path.relative(REPO, SRC).split(path.sep).join("/");
const BASENAME = opt("--name", "Installationshandbuch_ESAS");
// Art des Dokuments (Titelseite, Kopfzeile) und Zielgruppe (Titelseite)
const KIND = opt("--kind", "Installationshandbuch");
const AUDIENCE = opt("--audience", "Anleitung für Systemadministratoren und IT-Verantwortliche (S6)");
// PDF zusätzlich/anders ablegen (z. B. client/public für den i-Button) und benennen
const PDF_DIR = path.resolve(REPO, opt("--pdf-out", OUT_DIR));
const PDF_NAME = opt("--pdf-name", BASENAME);

// ---------------------------------------------------------------- Design (ESAS)
const FONT = "Arial";
const MONO = "Courier New";
const BLUE = "1D3D6F";
const ORANGE = "E67E22";
const GREY = "F2F4F7";
const LINE = "BFC7D5";
const PAGE_W = 11906;            // A4 in DXA
const MARGIN = 1134;             // 2 cm
const CONTENT_W = PAGE_W - 2 * MARGIN;

// ---------------------------------------------------------------- Markdown einlesen
const md = fs.readFileSync(SRC, "utf8").replace(/\r\n/g, "\n");
const lines = md.split("\n");

const titleLine = lines.find((l) => /^# /.test(l)) || "# ESAS/EINFO";
const docTitle = titleLine.replace(/^# /, "").trim();
const versionLine = lines.find((l) => /Version\s+\d/.test(l)) || "";
const version = (versionLine.match(/Version\s+([\d.]+)/) || [])[1] || "";
const stand = (versionLine.match(/Stand\s+([\d/]+)/) || [])[1] || "";

// Inline-Formatierung: `code`, **fett** (darf `code` enthalten), *kursiv*
function inlineRuns(text, base = {}) {
  const runs = [];
  const re = /(`[^`]+`|\*\*(?:`[^`]*`|[^*])+\*\*|\*[^*\s][^*]*\*)/g;
  let last = 0;
  let m;
  while ((m = re.exec(text))) {
    if (m.index > last) runs.push(new TextRun({ text: text.slice(last, m.index), ...base }));
    const tok = m[0];
    if (tok.startsWith("`")) {
      runs.push(new TextRun({ text: tok.slice(1, -1), ...base, font: MONO, size: (base.size || 20) - 2, color: base.color || "8A3B12" }));
    } else if (tok.startsWith("**")) {
      runs.push(...inlineRuns(tok.slice(2, -2), { ...base, bold: true }));
    } else {
      runs.push(...inlineRuns(tok.slice(1, -1), { ...base, italics: true }));
    }
    last = m.index + tok.length;
  }
  if (last < text.length) runs.push(new TextRun({ text: text.slice(last), ...base }));
  return runs.length ? runs : [new TextRun({ text: "", ...base })];
}

const stripInline = (t) => t.replace(/\*\*/g, "").replace(/`([^`]+)`/g, "$1").replace(/\*([^*\s][^*]*)\*/g, "$1");

// ---------------------------------------------------------------- Bausteine
let bmCounter = 0;
const toc = [];   // { level, text, bookmark }

function heading(level, text) {
  const id = `h${++bmCounter}`;
  const plain = stripInline(text);
  toc.push({ level, text: plain, bookmark: id });
  const hl = level === 1 ? HeadingLevel.HEADING_1 : level === 2 ? HeadingLevel.HEADING_2 : HeadingLevel.HEADING_3;
  return new Paragraph({
    heading: hl,
    pageBreakBefore: level === 1,
    children: [new Bookmark({ id, children: [new TextRun({ text: plain })] })],
  });
}

function para(text) {
  // Ein Absatz, der mit ":" endet, leitet Code/Tabelle/Liste ein -> nicht davon trennen
  return new Paragraph({ spacing: { after: 120 }, keepNext: /:\s*$/.test(text), children: inlineRuns(text) });
}

function listItem(text, ordered, level) {
  return new Paragraph({
    numbering: { reference: ordered ? currentOrderedRef : "bullets", level },
    spacing: { after: 60 },
    children: inlineRuns(text),
  });
}

function codeBlock(codeLines) {
  const n = codeLines.length;
  return codeLines.map((l, i) => new Paragraph({
    shading: { type: ShadingType.CLEAR, color: "auto", fill: GREY },
    border: {
      left: { style: BorderStyle.SINGLE, size: 18, color: ORANGE, space: 6 },
      ...(i === 0 ? { top: { style: BorderStyle.SINGLE, size: 2, color: GREY, space: 4 } } : {}),
      ...(i === n - 1 ? { bottom: { style: BorderStyle.SINGLE, size: 2, color: GREY, space: 4 } } : {}),
    },
    spacing: { before: 0, after: i === n - 1 ? 160 : 0, line: 240 },
    indent: { left: 140 },
    keepLines: true,
    keepNext: i < n - 1 && n <= 25,
    children: [new TextRun({ text: l.length ? l : " ", font: MONO, size: 15, color: "1F2933" })],
  }));
}

function parseRow(l) {
  // "\|" ist ein maskierter senkrechter Strich innerhalb einer Zelle
  return l.trim().replace(/^\|/, "").replace(/\|$/, "").split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, "|"));
}

function table(rows) {
  const header = rows[0];
  const body = rows.slice(1);
  const cols = header.length;
  // Spaltenbreiten nach Textlänge (gedeckelt), Summe = CONTENT_W
  const weights = Array.from({ length: cols }, (_, c) => {
    const lens = rows.map((r) => stripInline(r[c] || "").length);
    const max = Math.max(...lens);
    const avg = lens.reduce((a, b) => a + b, 0) / lens.length;
    // längstes Wort soll nicht umbrechen (Code/Optionen), gedeckelt
    const longestWord = Math.max(...rows.map((r) => Math.max(0, ...stripInline(r[c] || "").split(/\s+/).map((w) => w.length))));
    return Math.max(6, Math.min(18, longestWord + 1), Math.min(60, 0.6 * avg + 0.4 * max));
  });
  const sum = weights.reduce((a, b) => a + b, 0);
  const widths = weights.map((w) => Math.floor((w / sum) * CONTENT_W));
  widths[cols - 1] += CONTENT_W - widths.reduce((a, b) => a + b, 0);

  const border = { style: BorderStyle.SINGLE, size: 4, color: LINE };
  const borders = { top: border, bottom: border, left: border, right: border };
  const mkCell = (text, c, isHead, zebra) => new TableCell({
    width: { size: widths[c], type: WidthType.DXA },
    borders,
    shading: isHead
      ? { type: ShadingType.CLEAR, color: "auto", fill: BLUE }
      : zebra ? { type: ShadingType.CLEAR, color: "auto", fill: GREY } : undefined,
    margins: { top: 60, bottom: 60, left: 100, right: 100 },
    children: [new Paragraph({
      children: inlineRuns(text, isHead ? { bold: true, color: "FFFFFF", size: 18 } : { size: 18 }),
    })],
  });
  return new Table({
    width: { size: CONTENT_W, type: WidthType.DXA },
    columnWidths: widths,
    rows: [
      new TableRow({ tableHeader: true, cantSplit: true, children: header.map((t, c) => mkCell(t, c, true, false)) }),
      ...body.map((r, i) => new TableRow({
        cantSplit: true,
        children: Array.from({ length: cols }, (_, c) => mkCell(r[c] || "", c, false, i % 2 === 1)),
      })),
    ],
  });
}

// ---------------------------------------------------------------- Parser
const content = [];
let orderedCounter = 0;
let currentOrderedRef = "num0";
const orderedRefs = [];
let seenTitle = false;
let skippedIntroVersion = false;

let i = 0;
while (i < lines.length) {
  const l = lines[i];

  if (/^```/.test(l)) {
    const buf = [];
    i++;
    while (i < lines.length && !/^```/.test(lines[i])) buf.push(lines[i++]);
    i++;
    content.push(...codeBlock(buf));
    continue;
  }
  if (/^# /.test(l)) {
    if (!seenTitle) { seenTitle = true; i++; continue; }   // Titel -> Titelseite
    content.push(heading(1, l.slice(2).trim()));
    i++; continue;
  }
  if (/^## /.test(l)) { content.push(heading(2, l.slice(3).trim())); i++; continue; }
  if (/^### /.test(l)) { content.push(heading(3, l.slice(4).trim())); i++; continue; }
  if (/^---\s*$/.test(l) || l.trim() === "") { i++; continue; }
  if (/^<!--.*-->\s*$/.test(l)) { i++; continue; }   // Generator-Markierungen (z. B. Hilfe_Admin.md)

  if (/^\|/.test(l)) {
    const rows = [];
    while (i < lines.length && /^\|/.test(lines[i])) {
      if (!/^\|\s*:?-{2,}/.test(lines[i])) rows.push(parseRow(lines[i]));
      i++;
    }
    content.push(table(rows));
    content.push(new Paragraph({ spacing: { after: 80 }, children: [] }));
    continue;
  }

  const listRe = /^(\s*)([*-]|\d+\.)\s+(.*)$/;
  if (listRe.test(l)) {
    let newOrderedList = true;
    while (i < lines.length && (listRe.test(lines[i]) || /^\s{2,}\S/.test(lines[i]))) {
      const m = lines[i].match(listRe);
      if (m) {
        const level = Math.min(2, Math.floor(m[1].length / 2));
        const ordered = /\d+\./.test(m[2]);
        if (ordered && newOrderedList && level === 0) {
          currentOrderedRef = `num${++orderedCounter}`;
          orderedRefs.push(currentOrderedRef);
          newOrderedList = false;
        }
        let text = m[3];
        i++;
        while (i < lines.length && /^\s{2,}\S/.test(lines[i]) && !listRe.test(lines[i])) text += " " + lines[i++].trim();
        content.push(listItem(text, ordered, level));
      } else {
        i++;
      }
    }
    continue;
  }

  // Absatz: Folgezeilen zusammenführen
  let text = l.trim();
  i++;
  while (i < lines.length && lines[i].trim() !== "" && !/^(#|```|\||\s*([*-]|\d+\.)\s|---)/.test(lines[i])) {
    text += " " + lines[i++].trim();
  }
  // Versionszeile erscheint auf der Titelseite
  if (!skippedIntroVersion && /Version\s+\d/.test(text) && /Stand/.test(text)) { skippedIntroVersion = true; continue; }
  content.push(para(text));
}

// ---------------------------------------------------------------- Titelseite + Inhaltsverzeichnis
const titlePage = [
  new Paragraph({ spacing: { before: 2400, after: 0 }, children: [new TextRun({ text: "ESAS / EINFO", font: FONT, size: 28, bold: true, color: ORANGE })] }),
  new Paragraph({
    spacing: { before: 120, after: 120 },
    children: [new TextRun({ text: KIND, font: FONT, size: 64, bold: true, color: BLUE })],
  }),
  new Paragraph({
    border: { bottom: { style: BorderStyle.SINGLE, size: 24, color: ORANGE, space: 8 } },
    spacing: { after: 360 },
    children: [new TextRun({ text: docTitle.replace(/^ESAS\/EINFO\s*[–-]\s*/, ""), font: FONT, size: 28, color: BLUE })],
  }),
  new Paragraph({ spacing: { after: 80 }, children: [new TextRun({ text: AUDIENCE, font: FONT, size: 22 })] }),
  new Paragraph({ spacing: { after: 80 }, children: [new TextRun({ text: `Version ${version} · Stand ${stand}`, font: FONT, size: 22, color: "555555" })] }),
  new Paragraph({ spacing: { before: 2400, after: 40 }, children: [new TextRun({ text: "BFKDO Feldkirchen", font: FONT, size: 24, bold: true, color: BLUE })] }),
  new Paragraph({ spacing: { after: 40 }, children: [new TextRun({ text: "Feuerwehr Kärnten", font: FONT, size: 22, color: BLUE })] }),
  new Paragraph({
    spacing: { before: 600 },
    children: [new TextRun({ text: `Erzeugt aus ${SRC_REL} – Änderungen bitte dort vornehmen.`, font: FONT, size: 16, italics: true, color: "777777" })],
  }),
  new Paragraph({ children: [new PageBreak()] }),
];

const tocTabs = [{ type: TabStopType.RIGHT, position: TabStopPosition.MAX, leader: LeaderType.DOT }];
const tocPage = [
  new Paragraph({ spacing: { after: 240 }, children: [new TextRun({ text: "Inhalt", font: FONT, size: 36, bold: true, color: BLUE })] }),
  ...toc.filter((t) => t.level <= 2).map((t) => new Paragraph({
    tabStops: tocTabs,
    indent: { left: t.level === 1 ? 0 : 360 },
    spacing: { before: t.level === 1 ? 180 : 20, after: 20 },
    children: [
      new InternalHyperlink({
        anchor: t.bookmark,
        children: [new TextRun({ text: t.text, font: FONT, size: t.level === 1 ? 22 : 20, bold: t.level === 1, color: t.level === 1 ? BLUE : "000000" })],
      }),
      new TextRun({ text: "\t", font: FONT, size: 20 }),
      new PageReference(t.bookmark, { font: FONT, size: 20 }),
    ],
  })),
  new Paragraph({ children: [new PageBreak()] }),
];

// ---------------------------------------------------------------- Dokument
const headingStyle = (size, color, before, after) => ({
  run: { font: FONT, size, bold: true, color },
  paragraph: { spacing: { before, after }, keepNext: true, keepLines: true },
});

const levelsFor = (fmt, texts) => texts.map((t, lvl) => ({
  level: lvl, format: fmt, text: t, alignment: AlignmentType.LEFT,
  style: { paragraph: { indent: { left: 360 + lvl * 360, hanging: 300 } } },
}));

const doc = new Document({
  creator: "BFKDO Feldkirchen",
  title: `ESAS ${KIND} – ${docTitle.replace(/^ESAS\/EINFO\s*[–-]\s*/, "")}`,
  description: `Erzeugt aus ${SRC_REL}`,
  styles: {
    default: { document: { run: { font: FONT, size: 20 } } },
    paragraphStyles: [
      { id: "Heading1", name: "Heading 1", basedOn: "Normal", next: "Normal", quickFormat: true, ...headingStyle(36, BLUE, 0, 240), paragraph: { spacing: { before: 0, after: 240 }, keepNext: true, keepLines: true, outlineLevel: 0, border: { bottom: { style: BorderStyle.SINGLE, size: 18, color: ORANGE, space: 6 } } } },
      { id: "Heading2", name: "Heading 2", basedOn: "Normal", next: "Normal", quickFormat: true, ...headingStyle(28, BLUE, 360, 140), paragraph: { spacing: { before: 360, after: 140 }, keepNext: true, keepLines: true, outlineLevel: 1 } },
      { id: "Heading3", name: "Heading 3", basedOn: "Normal", next: "Normal", quickFormat: true, ...headingStyle(23, ORANGE, 240, 100), paragraph: { spacing: { before: 240, after: 100 }, keepNext: true, keepLines: true, outlineLevel: 2 } },
    ],
  },
  numbering: {
    config: [
      { reference: "bullets", levels: levelsFor(LevelFormat.BULLET, ["•", "–", "◦"]) },
      ...["num0", ...orderedRefs].map((reference) => ({
        reference,
        levels: levelsFor(LevelFormat.DECIMAL, ["%1.", "%2.", "%3."]),
      })),
    ],
  },
  sections: [
    {
      properties: { page: { size: { width: PAGE_W, height: 16838 }, margin: { top: MARGIN, bottom: MARGIN, left: MARGIN, right: MARGIN } }, titlePage: true },
      headers: {
        default: new Header({
          children: [new Paragraph({
            alignment: AlignmentType.RIGHT,
            border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: ORANGE, space: 4 } },
            children: [new TextRun({ text: `ESAS – ${KIND}${args.includes("--src") ? ` ${docTitle.replace(/^ESAS\/EINFO\s*[–-]\s*/, "")}` : ""} · Version ${version}`, font: FONT, size: 16, color: BLUE })],
          })],
        }),
        first: new Header({ children: [new Paragraph({ children: [] })] }),
      },
      footers: {
        default: new Footer({
          children: [new Paragraph({
            alignment: AlignmentType.CENTER,
            children: [
              new TextRun({ children: ["Seite ", PageNumber.CURRENT, " von ", PageNumber.TOTAL_PAGES], font: FONT, size: 16, color: "555555" }),
            ],
          })],
        }),
        first: new Footer({ children: [new Paragraph({ children: [] })] }),
      },
      children: [...titlePage, ...tocPage, ...content],
    },
  ],
  features: { updateFields: true },
});

// ---------------------------------------------------------------- Schreiben
fs.mkdirSync(OUT_DIR, { recursive: true });
const docxPath = path.join(OUT_DIR, `${BASENAME}.docx`);
fs.writeFileSync(docxPath, await Packer.toBuffer(doc));
console.log(`DOCX: ${docxPath}`);

if (!noPdf) {
  let conversionDir;
  try {
    fs.mkdirSync(PDF_DIR, { recursive: true });
    conversionDir = fs.mkdtempSync(path.join(PDF_DIR, ".convert-"));
    execFileSync("soffice", ["--headless", "--convert-to", "pdf", "--outdir", conversionDir, docxPath], { stdio: "ignore" });
    const produced = path.join(conversionDir, `${BASENAME}.pdf`);
    if (!fs.statSync(produced).size) throw Error("Leeres PDF");
    const target = path.join(PDF_DIR, `${PDF_NAME}.pdf`);
    if (produced !== target) fs.renameSync(produced, target);
    console.log(`PDF:  ${target}`);
    // Nachweis für die CI-Prüfung docs/checkDocsBuild.mjs: Quelle und Generator dieses Laufs
    const { writeManifestEntry } = await import("./docsManifest.mjs");
    writeManifestEntry(SRC_REL, [path.relative(REPO, docxPath), path.relative(REPO, target)]);
  } catch {
    console.error("PDF nicht erzeugt: LibreOffice-Konvertierung fehlgeschlagen.");
    process.exitCode = 1;
  } finally {
    if (conversionDir) fs.rmSync(conversionDir,{recursive:true,force:true});
  }
}
