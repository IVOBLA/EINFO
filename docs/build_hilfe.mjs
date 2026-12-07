#!/usr/bin/env node
// Erzeugt alle Benutzer-Hilfen aus docs/hilfe/*.md (Quelle) mit docs/build_handbuch.mjs:
//   - DOCX nach docs/ESAS_<Name>.docx (zum Weiterbearbeiten/Archiv, wie die übrigen ESAS_Hilfe_*.docx)
//   - PDF  nach client/public/<Name>.pdf (wird vom i-Button rechts unten geöffnet)
//
//   node docs/build_hilfe.mjs              -> alle Hilfen
//   node docs/build_hilfe.mjs Postfach     -> nur Hilfen, deren Dateiname "Postfach" enthält
//   node docs/build_hilfe.mjs Hilfe.md     -> nur die Haupthilfe (Einsatzboard, Statusseite, Login, Admin)
//
// Benötigt wie build_handbuch.mjs das npm-Paket "docx" und für das PDF LibreOffice (soffice).

import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { applyAdminPanelHelp } from "./build_admin_help.mjs";
import { writeManifestEntry } from "./docsManifest.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(__dirname, "..");
const SRC_DIR = path.join(__dirname, "hilfe");
const filter = process.argv[2] || "";

const sources = fs.readdirSync(SRC_DIR)
  .filter((f) => /^Hilfe(_.+)?\.md$/.test(f) && f.includes(filter)) // auch Hilfe.md (Haupthilfe, Einsatzboard)
  .sort();

if (!sources.length) {
  console.error(`Keine Hilfe-Quelle gefunden in ${SRC_DIR}${filter ? ` (Filter "${filter}")` : ""}`);
  process.exit(1);
}

for (const file of sources) {
  const name = file.replace(/\.md$/, "");               // z. B. Hilfe_Postfach
  if (file === "Hilfe_Admin.md") {
    // Panel-Kapitel aus derselben Quelle wie die Hoverhelp im Adminpanel erzeugen (AP5)
    const src = path.join(SRC_DIR, file);
    fs.writeFileSync(src, applyAdminPanelHelp(fs.readFileSync(src, "utf8")));
  }
  console.log(`\n== ${name}`);
  execFileSync(process.execPath, [
    path.join(__dirname, "build_handbuch.mjs"),
    "--src", path.join("docs", "hilfe", file),
    "--name", `ESAS_${name}`,
    "--kind", "Benutzerhandbuch",
    "--audience", "Bedienungsanleitung für Stabspersonal",
    "--out", path.join(REPO, "docs"),
    "--pdf-out", path.join("client", "public"),
    "--pdf-name", name,
  ], { cwd: REPO, stdio: "inherit" });
  writeManifestEntry(path.join("docs", "hilfe", file), [path.join("docs", `ESAS_${name}.docx`), path.join("client", "public", `${name}.pdf`)]);
}
