#!/usr/bin/env node
// docs/checkDocsBuild.mjs – CI-Prüfung (AP8/AP9):
//  1. Jede Bedienungsanleitung docs/hilfe/Hilfe*.md und die Versionsübersicht wurden nach der letzten Änderung
//     neu erzeugt (SHA-256 von Quelle und Generator in docs/generated-docs.json) und DOCX/PDF existieren.
//  2. Das generierte Panel-Kapitel in Hilfe_Admin.md entspricht den Hoverhelp-Texten.
//  3. Jeder Hilfelink der Anwendung (helpHref="/….pdf") zeigt auf eine vorhandene Datei in client/public.
//  4. Jede Hilfe-Quelle nennt denselben Versions- und Dokumentationsstand.
import fs from "node:fs";
import path from "node:path";
import { REPO, readManifest, sha256, generatorHash } from "./docsManifest.mjs";
import { applyAdminPanelHelp } from "./build_admin_help.mjs";

const errors = [];
const manifest = readManifest();
const HILFE = path.join(REPO, "docs", "hilfe");
const sources = fs.readdirSync(HILFE).filter((f) => /^Hilfe(_.+)?\.md$/.test(f)).map((f) => `docs/hilfe/${f}`);
sources.push("docs/versionsuebersicht/ESAS_Was_ist_neu_seit_Version_1_4.md", "docs/INSTALLATION.md");

for (const src of sources) {
  const entry = manifest[src];
  if (!entry) { errors.push(`${src}: nie erzeugt (Eintrag in docs/generated-docs.json fehlt)`); continue; }
  if (entry.sourceSha256 !== sha256(src)) errors.push(`${src}: geändert, DOCX/PDF nicht neu erzeugt`);
  const gen = generatorHash(src);
  if (gen.generatorSha256 && entry.generatorSha256 !== gen.generatorSha256) errors.push(`${src}: Generator ${gen.generator} geändert, DOCX/PDF nicht neu erzeugt`);
  for (const out of entry.outputs || []) if (!fs.existsSync(path.join(REPO, out))) errors.push(`${src}: Ausgabe ${out} fehlt`);
}

const adminMd = fs.readFileSync(path.join(HILFE, "Hilfe_Admin.md"), "utf8");
if (applyAdminPanelHelp(adminMd) !== adminMd) errors.push("docs/hilfe/Hilfe_Admin.md: Panel-Kapitel veraltet – node docs/build_hilfe.mjs Admin ausführen");

const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => d.isDirectory() ? walk(path.join(dir, d.name)) : [path.join(dir, d.name)]);
for (const file of walk(path.join(REPO, "client", "src")).filter((f) => /\.(jsx?|mjs)$/.test(f))) {
  for (const m of fs.readFileSync(file, "utf8").matchAll(/helpHref=\{?["'`](\/[^"'`]+\.pdf)["'`]/g)) {
    if (!fs.existsSync(path.join(REPO, "client", "public", m[1]))) errors.push(`${path.relative(REPO, file)}: Hilfelink ${m[1]} zeigt ins Leere`);
  }
}

const versions = new Set();
for (const src of sources.filter((s) => s.includes("/hilfe/"))) {
  const line = fs.readFileSync(path.join(REPO, src), "utf8").split("\n").find((l) => /Version\s+\d/.test(l)) || "";
  versions.add((line.match(/Version\s+[\d.]+,\s*Stand\s+[\d/]+/) || ["(fehlt)"])[0]);
}
if (versions.size !== 1) errors.push(`Uneinheitlicher Versions-/Dokumentationsstand der Hilfen: ${[...versions].join(" | ")}`);

if (errors.length) {
  console.error(errors.map((e) => "  ✗ " + e).join("\n"));
  console.error(`${errors.length} Fehler. Dokumente mit „node docs/build_hilfe.mjs“ bzw. „node docs/build_versionsuebersicht.mjs“ neu erzeugen.`);
  process.exit(1);
}
console.log(`OK – ${sources.length} Dokumente aktuell, Hilfelinks gültig, einheitlicher Stand ${[...versions][0]}.`);
