#!/usr/bin/env node
// client/scripts/checkAdminHelp.mjs
//
// AP8/AP9: automatische Prüfung der Adminpanel-Hilfe (läuft in der CI, Job "client").
//   node client/scripts/checkAdminHelp.mjs              -> prüfen, Fehler = Exit-Code 1
//   node client/scripts/checkAdminHelp.mjs --inventory  -> zusätzlich docs/hilfe/ADMIN_HOVERHELP_INVENTAR.md schreiben
//   node client/scripts/checkAdminHelp.mjs --check-inventory -> Fehler, wenn das Inventar veraltet ist
//
// Geprüft wird:
//  1. Jedes bedienbare Element (input/select/textarea/button/summary/a) in den Adminpanel-Dateien hat data-help.
//  2. Statische Schlüssel existieren exakt; dynamische Schlüssel haben einen Rückfall "<präfix>.*".
//  3. Jeder Hilfetext hat Titel und Beschreibung; keine verwaisten Einträge.
//  4. Jeder Abschnitt (AdminSection, BackupDetail …) hat eine helpId mit ausführlicher Panel-Hilfe.
//  5. Jede Panel-Hilfe enthält alle neun Pflichtabschnitte in ausreichender Länge und wird verwendet.
//  6. Jeder Navigationspunkt und jedes Pflicht-Panel des Arbeitsauftrags hat eine Panel-Hilfe.
import fs from "node:fs";
import path from "node:path";
import { scanAll, dynamicParts, readAdminAreas, REPO_ROOT } from "./adminHelpScan.mjs";
import { CONTROL_HELP, PANEL_HELP, PANEL_SECTIONS, controlsOfPanel } from "../src/components/admin/adminHelpTexts.js";

const MIN_SECTION = 25;   // Zeichen je Pflichtabschnitt einer Panel-Hilfe
const MIN_PANEL = 700;    // Zeichen je Panel-Hilfe insgesamt („ein kurzer Satz ist nicht ausreichend“)
const MIN_CONTROL = 15;   // Zeichen je Control-Beschreibung

// Pflicht-Panels laut Arbeitsauftrag 07.12.2026 (AP4) -> helpId
export const REQUIRED_PANELS = {
  "Benutzer, Rollen und Berechtigungen": ["users", "roles", "rights"],
  "Einsatzparameter": ["operational-policy"],
  "Stammdaten": ["catalog-unitTemplates", "catalog-incidentTypes", "catalog-disasterCategories", "checklists", "catalog-groupLocations", "catalog-weatherCategories"],
  "Fetcher und Import": ["fetcher", "import"],
  "Protokoll und Druck": ["printcopies", "autoprint"],
  "ETB-Regelwerk": ["etb-rules"],
  "E-Mail-Postfächer": ["mailboxes"],
  "Automatische Mail-Auswertung": ["mail-inbox"],
  "Auswerteregeln": ["mail-rules"],
  "SMTP": ["smtp"],
  "Zeitgesteuerter Mailversand": ["mailsched"],
  "Zeitgesteuerte API-Calls": ["apisched"],
  "Spracheingabe": ["speech"],
  "KI und Chatbot": ["chatbot", "exercise", "chatbot-behavior", "worker", "analysis", "llm", "knowledge", "filter", "websearch", "ki-transfer"],
  "Wetter- und Pegelkonfiguration": ["weatherarea", "weathersettings", "pegelsource", "pegelsettings"],
  "Karte und Geodaten": ["assetproxy", "postgis", "lagekartestart"],
  "Automatische Sicherungen": ["backup-schedules", "backup-intervals"],
  "Manuelle Sicherung": ["backup-manual"],
  "Externes Sicherungsziel": ["backup-external"],
  "SSH-Schlüsselverwaltung": ["backup-ssh", "backup-hostkey"],
  "GPG-Verschlüsselung": ["backup-gpg"],
  "Recovery-Bootstrap": ["backup-bootstrap"],
  "Notfallwiederherstellung": ["backup-disaster"],
  "Rücksicherung": ["backup-restore"],
  "Archivierung": ["archive"],
  "Initialsetup": ["initialsetup"],
  "Board-Reset": ["reset"],
  "Wartung": ["maintenance"],
};

export function checkAdminHelp() {
  const errors = [];
  const { controls, panels, literals } = scanAll();
  const usedKeys = new Set();
  const dynamicPrefixes = new Set();

  // 1–2: Controls
  for (const c of controls) {
    const where = `${c.file}:${c.line} <${c.tag}>`;
    if (!c.help && !c.helpDynamic) { errors.push(`${where}: data-help fehlt`); continue; }
    if (c.help) {
      if (!CONTROL_HELP[c.help]) errors.push(`${where}: Hilfetext "${c.help}" fehlt in adminHelpControls.js`);
      usedKeys.add(c.help);
      continue;
    }
    const { prefixes, keys } = dynamicParts(c.helpExpr);
    if (!prefixes.length && !keys.length) errors.push(`${where}: dynamischer data-help ohne statischen Schlüsselteil (${c.helpExpr})`);
    for (const k of keys) { if (!CONTROL_HELP[k]) errors.push(`${where}: Hilfetext "${k}" fehlt`); usedKeys.add(k); }
    for (const p of prefixes) {
      dynamicPrefixes.add(p);
      if (!CONTROL_HELP[p + "*"]) errors.push(`${where}: Rückfall "${p}*" für dynamischen Schlüssel fehlt`);
    }
  }

  // 3: Textqualität und verwaiste Einträge
  for (const [key, h] of Object.entries(CONTROL_HELP)) {
    if (!h.title || !h.text || h.text.length < MIN_CONTROL) errors.push(`Hilfetext "${key}": Titel oder ausreichende Beschreibung fehlt`);
    if (key.endsWith(".*")) { if (!dynamicPrefixes.has(key.slice(0, -1))) errors.push(`Hilfetext "${key}": Rückfall wird nicht verwendet`); continue; }
    const covered = usedKeys.has(key) || [...dynamicPrefixes].some((p) => key.startsWith(p));
    if (!covered) errors.push(`Hilfetext "${key}": kein Control verwendet diesen Schlüssel (verwaist)`);
  }

  // 4: Abschnitte haben Panel-Hilfen
  const usedPanels = new Set();
  const panelPrefixes = new Set();
  for (const p of panels) {
    const where = `${p.file}:${p.line} <${p.tag}>`;
    if (p.helpId) { usedPanels.add(p.helpId); if (!PANEL_HELP[p.helpId]) errors.push(`${where}: Panel-Hilfe "${p.helpId}" fehlt`); continue; }
    if (p.helpExpr === "helpId" || /^stepHelp\[/.test(p.helpExpr || "")) continue; // Weitergabe an Unterkomponenten / Liste im Code
    if (p.helpExpr) {
      const { prefixes } = dynamicParts(p.helpExpr);
      if (!prefixes.length) errors.push(`${where}: dynamische helpId ohne statischen Teil`);
      for (const pre of prefixes) {
        panelPrefixes.add(pre);
        if (!Object.keys(PANEL_HELP).some((k) => k.startsWith(pre))) errors.push(`${where}: keine Panel-Hilfe mit Präfix "${pre}"`);
      }
      continue;
    }
    if (p.tag === "AdminSection" || p.tag === "BackupDetail" || p.tag === "AdminPanelHelp") errors.push(`${where}: helpId fehlt`);
  }

  // 5: Vollständigkeit der Panel-Hilfen
  for (const [id, h] of Object.entries(PANEL_HELP)) {
    let total = 0;
    for (const [k, label] of PANEL_SECTIONS) {
      const v = h[k] || "";
      total += v.length;
      if (v.length < MIN_SECTION) errors.push(`Panel-Hilfe "${id}": Abschnitt „${label}“ fehlt oder zu kurz`);
    }
    if (total < MIN_PANEL) errors.push(`Panel-Hilfe "${id}": insgesamt zu kurz (${total} < ${MIN_PANEL} Zeichen)`);
    const used = usedPanels.has(id) || literals.has(id) || [...panelPrefixes].some((p) => id.startsWith(p));
    if (!used) errors.push(`Panel-Hilfe "${id}": wird in keinem Abschnitt verwendet`);
  }

  // 6: Navigation und Pflicht-Panels
  for (const area of readAdminAreas()) {
    for (const s of area.sections) {
      if (!PANEL_HELP[s.id] && !Object.keys(PANEL_HELP).some((k) => k.startsWith(s.id.replace(/s$/, "") + "-")))
        errors.push(`Navigation ${area.label} → ${s.label} (${s.id}): keine Panel-Hilfe`);
    }
  }
  for (const [name, ids] of Object.entries(REQUIRED_PANELS)) {
    for (const id of ids) if (!PANEL_HELP[id]) errors.push(`Pflicht-Panel „${name}“: Panel-Hilfe "${id}" fehlt`);
  }

  return {
    errors,
    stats: {
      controls: controls.length,
      controlsWithHelp: controls.filter((c) => c.help || c.helpDynamic).length,
      helpTexts: Object.keys(CONTROL_HELP).length,
      panels: Object.keys(PANEL_HELP).length,
      panelUsages: panels.length,
    },
    controls,
  };
}

function inventoryMarkdown({ stats, controls }) {
  const L = [];
  L.push("# Inventar: Adminpanel-Hoverhelp");
  L.push("");
  L.push("Automatisch erzeugt mit `node client/scripts/checkAdminHelp.mjs --inventory`. Nicht von Hand bearbeiten –");
  L.push("Texte stehen in `client/src/components/admin/adminHelpControls.js` und `adminHelpPanels.js`.");
  L.push("");
  L.push("| Kennzahl | Wert |");
  L.push("|---|---|");
  L.push(`| Bedienelemente im Adminpanel | ${stats.controls} |`);
  L.push(`| davon mit Hoverhelp | ${stats.controlsWithHelp} (${Math.round((100 * stats.controlsWithHelp) / Math.max(1, stats.controls))} %) |`);
  L.push(`| Hilfetexte (Controls) | ${stats.helpTexts} |`);
  L.push(`| Panels mit ausführlicher Hilfe | ${stats.panels} |`);
  L.push("");
  L.push("## Panels");
  L.push("");
  L.push("| helpId | Titel | Bedienelemente |");
  L.push("|---|---|---|");
  for (const [id, h] of Object.entries(PANEL_HELP)) L.push(`| \`${id}\` | ${h.title} | ${controlsOfPanel(id).length} |`);
  L.push("");
  L.push("## Bedienelemente");
  L.push("");
  L.push("| Datei | Element | Hilfe-Schlüssel |");
  L.push("|---|---|---|");
  for (const c of controls) {
    const key = c.help ? `\`${c.help}\`` : `dynamisch: \`${c.helpExpr.replace(/\|/g, "\\|")}\``;
    L.push(`| ${c.file.replace(/^src\//, "")} | ${c.tag}${c.type ? `:${c.type}` : ""} | ${key} |`);
  }
  L.push("");
  return L.join("\n");
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);
if (isMain) {
  const result = checkAdminHelp();
  const inventoryPath = path.join(REPO_ROOT, "docs", "hilfe", "ADMIN_HOVERHELP_INVENTAR.md");
  const md = inventoryMarkdown(result);
  if (process.argv.includes("--inventory")) fs.writeFileSync(inventoryPath, md);
  if (process.argv.includes("--check-inventory")) {
    const current = fs.existsSync(inventoryPath) ? fs.readFileSync(inventoryPath, "utf8") : "";
    if (current !== md) result.errors.push("docs/hilfe/ADMIN_HOVERHELP_INVENTAR.md ist veraltet – `node client/scripts/checkAdminHelp.mjs --inventory` ausführen");
  }
  const s = result.stats;
  console.log(`Adminpanel-Hilfe: ${s.controlsWithHelp}/${s.controls} Controls mit Hoverhelp, ${s.helpTexts} Hilfetexte, ${s.panels} Panel-Hilfen.`);
  if (result.errors.length) {
    console.error(result.errors.map((e) => "  ✗ " + e).join("\n"));
    console.error(`${result.errors.length} Fehler.`);
    process.exit(1);
  }
  console.log("OK – alle Controls und Panels haben eine Hilfe.");
}
