#!/usr/bin/env node
// docs/build_admin_help.mjs
//
// Erzeugt in docs/hilfe/Hilfe_Admin.md den Abschnitt zwischen
//   <!-- BEGIN: ADMIN-PANELHILFE (generiert) -->  und  <!-- END: ADMIN-PANELHILFE -->
// aus derselben Quelle wie die Hoverhelp im Adminpanel (client/src/components/admin/adminHelp*.js).
// Damit widersprechen sich Bedienungsanleitung und Oberfläche nicht (AP5-Qualitätsanforderung).
//
//   node docs/build_admin_help.mjs           -> Hilfe_Admin.md aktualisieren
//   node docs/build_admin_help.mjs --check   -> Exit 1, wenn Hilfe_Admin.md nicht dem Generat entspricht
// Wird von docs/build_hilfe.mjs automatisch vor dem Erzeugen von DOCX/PDF aufgerufen.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CONTROL_HELP, PANEL_HELP, PANEL_SECTIONS, controlsOfPanel } from "../client/src/components/admin/adminHelpTexts.js";
import { readAdminAreas } from "../client/scripts/adminHelpScan.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const TARGET = path.join(__dirname, "hilfe", "Hilfe_Admin.md");
const BEGIN = "<!-- BEGIN: ADMIN-PANELHILFE (generiert) -->";
const END = "<!-- END: ADMIN-PANELHILFE -->";

// Navigationspunkt -> Panel-Hilfen in Anzeigereihenfolge (Unterabschnitte eines Navigationspunkts)
const SECTION_PANELS = {
  catalogs: ["catalog-unitTemplates", "catalog-incidentTypes", "catalog-disasterCategories", "checklists", "catalog-groupLocations", "catalog-weatherCategories", "contacts"],
  llm: ["llm", "chatbot-behavior"],
  textinput: ["textinput", "thesaurus"],
  backup: ["backup", "backup-schedules", "backup-intervals", "backup-disaster", "backup-bootstrap", "backup-external",
    "backup-ssh", "backup-hostkey", "backup-gpg", "backup-inventory", "backup-manual", "backup-restore"],
  maintenance: ["maintenance", "archive", "initialsetup"],
};

const strip = (s) => String(s).trim().replace(/[.;]+$/, "");
function controlExtras(c) {
  return [c.range && `Bereich: ${strip(c.range)}`, c.default && `Standard: ${strip(c.default)}`, c.depends && `Abhängig von: ${strip(c.depends)}`,
    c.runtime && `Im Betrieb: ${strip(c.runtime)}`, c.disabled && `Deaktiviert, wenn ${strip(c.disabled)}`, c.warn && `**Achtung:** ${strip(c.warn)}`]
    .filter(Boolean).join("; ");
}
const cell = (s) => String(s ?? "").replace(/\|/g, "\\|").replace(/\n+/g, " ");

export function generateAdminPanelHelp() {
  const out = [BEGIN, ""];
  const emitted = new Set();
  out.push("## Allgemeine Bedienelemente", "");
  out.push("Diese Elemente gibt es in allen Bereichen des Adminpanels.", "");
  out.push("| Element | Beschreibung | Einheit/Bereich, Standard, Hinweise |", "|---|---|---|");
  for (const [key, c] of Object.entries(CONTROL_HELP)) {
    if (key.startsWith("admin.")) out.push(`| ${cell(c.title)} | ${cell(c.text)} | ${cell(controlExtras(c) || "–")} |`);
  }
  out.push("");
  for (const area of readAdminAreas()) {
    out.push(`## ${area.label}`, "");
    out.push(`Abschnitte: ${area.sections.map((s) => s.label).join(", ")}.`, "");
    for (const s of area.sections) {
      for (const id of SECTION_PANELS[s.id] || [s.id]) {
        const p = PANEL_HELP[id];
        if (!p) throw new Error(`Panel-Hilfe ${id} fehlt (Navigationspunkt ${s.id})`);
        if (emitted.has(id)) continue;
        emitted.add(id);
        out.push(`### ${p.title}`, "");
        for (const [k, label] of PANEL_SECTIONS) {
          const text = String(p[k]).replace(/\n\s*\n/g, " ").replace(/\n/g, " ");
          out.push(`**${label.replace(/ \(.*\)$/, "")}:** ${text}`, "");
        }
        const controls = controlsOfPanel(id);
        if (controls.length) {
          out.push("Bedienelemente:", "");
          out.push("| Element | Beschreibung | Einheit/Bereich, Standard, Hinweise |", "|---|---|---|");
          for (const [, c] of controls) {
            out.push(`| ${cell(c.title)} | ${cell(c.text)} | ${cell(controlExtras(c) || "–")} |`);
          }
          out.push("");
        }
      }
    }
  }
  const missing = Object.keys(PANEL_HELP).filter((id) => !emitted.has(id));
  if (missing.length) throw new Error(`Panel-Hilfen ohne Platz im Handbuch: ${missing.join(", ")}`);
  out.push(END);
  return out.join("\n");
}

export function applyAdminPanelHelp(md) {
  const a = md.indexOf(BEGIN), b = md.indexOf(END);
  if (a < 0 || b < a) throw new Error(`Markierungen ${BEGIN} / ${END} fehlen in Hilfe_Admin.md`);
  return md.slice(0, a) + generateAdminPanelHelp() + md.slice(b + END.length);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const current = fs.readFileSync(TARGET, "utf8");
  const next = applyAdminPanelHelp(current);
  if (process.argv.includes("--check")) {
    if (current !== next) { console.error("Hilfe_Admin.md ist veraltet – node docs/build_admin_help.mjs ausführen."); process.exit(1); }
    console.log("Hilfe_Admin.md entspricht den Panel-Hilfen.");
  } else {
    fs.writeFileSync(TARGET, next);
    console.log(`Hilfe_Admin.md: Panel-Hilfe aktualisiert (${Object.keys(PANEL_HELP).length} Panels).`);
  }
}
