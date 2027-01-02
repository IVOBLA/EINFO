// client/scripts/adminHelpScan.mjs
//
// Gemeinsamer Scanner für die Adminpanel-Hoverhelp (AP3/AP8):
// liest alle Quelldateien des Adminpanels per Babel-Parser und liefert jedes
// bedienbare Element (input, select, textarea, button, summary, a mit onClick)
// samt data-help-Schlüssel und Position. Wird von checkAdminHelp.mjs (CI-Prüfung)
// und adminHelpInventory.mjs (Inventar-Dokument) verwendet.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "@babel/parser";

const here = path.dirname(fileURLToPath(import.meta.url));
export const CLIENT_ROOT = path.resolve(here, "..");
export const REPO_ROOT = path.resolve(CLIENT_ROOT, "..");

/** Alle Dateien, deren Bedienelemente im Adminpanel erscheinen. */
export const ADMIN_FILES = [
  "src/pages/User_AdminPanel.jsx",
  "src/components/admin/AdminSave.jsx",
  "src/components/BackupPanel.jsx",
  "src/components/ChatbotBehaviorAdminPanel.jsx",
  "src/components/BenchmarkAdminPanel.jsx",
  "src/components/BenchmarkRunList.jsx",
  "src/components/BenchmarkRunSelection.jsx",
  "src/components/BenchmarkScanImport.jsx",
  "src/components/BenchmarkPlanImport.jsx",
  "src/components/AiActionsAdminPanel.jsx",
  "src/components/AiSettingsTransferPanel.jsx",
  "src/components/AiMemoryAdminPanel.jsx",
  "src/components/AiFeedbackAdminPanel.jsx",
  "src/components/AiGeoMemoryAdminPanel.jsx",
  "src/components/ConfigCatalogAdminPanel.jsx",
  "src/components/ChecklistAdminPanel.jsx",
  "src/components/EtbRulesAdminPanel.jsx",
  "src/components/FilteringRulesPanel.jsx",
  "src/components/LagekarteStartAdminPanel.jsx",
  "src/components/LLMModelManager.jsx",
  "src/components/LoginStatsAdmin.jsx",
  "src/components/KnowledgeIndexAdminPanel.jsx",
  "src/components/MailboxAdminPanel.jsx",
  "src/components/MailInboxAdminPanel.jsx",
  "src/components/MailRulesAdminPanel.jsx",
  "src/components/OperationalPolicyAdminPanel.jsx",
  "src/components/WorkplaceAdminPanel.jsx",
  "src/components/PegelSettingsAdminPanel.jsx",
  "src/components/PegelSourceAdminPanel.jsx",
  "src/components/PrintCopiesAdminPanel.jsx",
  "src/components/RegionalEtbRulesAdmin.jsx",
  "src/components/ExerciseAdminPanel.jsx",
  "src/components/ScenarioTemplateAdminPanel.jsx",
  "src/components/SessionPolicyAdminPanel.jsx",
  "src/components/SpeechAdminPanel.jsx",
  "src/components/ScannerAdminPanel.jsx",
  "src/components/TextInputAdminPanel.jsx",
  "src/components/ThesaurusAdminPanel.jsx",
  "src/components/WeatherAdminPanel.jsx",
  "src/components/WeatherSettingsAdminPanel.jsx",
  "src/components/WebSearchAdminPanel.jsx",
  "src/pages/User_Contacts.jsx",
];

const CONTROL_TAGS = new Set(["input", "select", "textarea", "button", "summary"]);

function attr(el, name) {
  return el.attributes.find((a) => a.type === "JSXAttribute" && a.name?.name === name) || null;
}

function attrString(a) {
  if (!a || !a.value) return null;
  if (a.value.type === "StringLiteral") return a.value.value;
  if (a.value.type === "JSXExpressionContainer" && a.value.expression.type === "StringLiteral") return a.value.expression.value;
  if (a.value.type === "JSXExpressionContainer" && a.value.expression.type === "TemplateLiteral" && !a.value.expression.expressions.length) {
    return a.value.expression.quasis.map((q) => q.value.cooked).join("");
  }
  return undefined; // dynamischer Ausdruck
}

function walk(node, fn, parents = []) {
  if (!node || typeof node.type !== "string") return;
  fn(node, parents);
  for (const key of Object.keys(node)) {
    if (key === "loc" || key === "start" || key === "end" || key === "leadingComments" || key === "trailingComments") continue;
    const v = node[key];
    if (Array.isArray(v)) v.forEach((c) => c && typeof c.type === "string" && walk(c, fn, [...parents, node]));
    else if (v && typeof v.type === "string") walk(v, fn, [...parents, node]);
  }
}

/** Ist das JSX-Element ein bedienbares Control? */
function isControl(el) {
  const n = el.name;
  if (n.type !== "JSXIdentifier") return false;
  const tag = n.name;
  if (CONTROL_TAGS.has(tag)) {
    if (tag === "input") {
      const t = attrString(attr(el, "type"));
      if (t === "hidden") return false;
    }
    return true;
  }
  if (tag === "a") return true; // Navigations- und Download-Links
  return false;
}

export function scanFile(rel) {
  const abs = path.join(CLIENT_ROOT, rel);
  const code = fs.readFileSync(abs, "utf8");
  const ast = parse(code, { sourceType: "module", plugins: ["jsx"], errorRecovery: true });
  const out = [];
  walk(ast.program, (node) => {
    if (node.type !== "JSXOpeningElement" || !isControl(node)) return;
    const helpAttr = attr(node, "data-help");
    const helpExpr = helpAttr && attrString(helpAttr) === undefined ? code.slice(helpAttr.value.expression.start, helpAttr.value.expression.end) : null;
    out.push({
      file: rel,
      line: node.loc.start.line,
      column: node.loc.start.column,
      nameEnd: node.name.end,
      tag: node.name.name,
      type: attrString(attr(node, "type")) || null,
      help: helpAttr ? attrString(helpAttr) : null,
      helpDynamic: !!helpExpr,
      helpExpr,
    });
  });
  // Panel-Hilfen: helpId an AdminSection, BackupDetail, SetupStep, AdminPanelHelp
  const panels = [];
  walk(ast.program, (node) => {
    if (node.type !== "JSXOpeningElement" || node.name.type !== "JSXIdentifier") return;
    const tag = node.name.name;
    if (!["AdminSection", "BackupDetail", "SetupStep", "AdminPanelHelp"].includes(tag)) return;
    const a = attr(node, "helpId");
    const value = a ? attrString(a) : null;
    panels.push({
      file: rel, line: node.loc.start.line, tag,
      helpId: value === undefined ? null : value,
      helpExpr: value === undefined ? code.slice(a.value.expression.start, a.value.expression.end) : null,
    });
  });
  // Alle String-Literale (z. B. Hilfe-IDs in Arrays wie stepHelp)
  const literals = new Set();
  walk(ast.program, (node) => { if (node.type === "StringLiteral") literals.add(node.value); });
  return { code, controls: out, panels, literals };
}

export function scanAll() {
  const files = ADMIN_FILES.map((rel) => scanFile(rel));
  return {
    controls: files.flatMap((f) => f.controls),
    panels: files.flatMap((f) => f.panels),
    literals: new Set(files.flatMap((f) => [...f.literals])),
  };
}

/** Statische Teile eines dynamischen data-help/helpId-Ausdrucks: { prefixes, keys } */
export function dynamicParts(expr) {
  const prefixes = [], keys = [];
  const ast = parse("(" + expr + ")", { sourceType: "module", plugins: ["jsx"] });
  walk(ast.program, (node) => {
    if (node.type === "TemplateLiteral" && node.expressions.length) prefixes.push(node.quasis[0].value.cooked);
    if (node.type === "BinaryExpression" && node.operator === "+" && node.left.type === "StringLiteral") prefixes.push(node.left.value);
    if (node.type === "StringLiteral" && /^[a-z][\w-]*\.[\w.-]+$/.test(node.value)) keys.push(node.value);
  });
  return { prefixes: prefixes.filter(Boolean), keys };
}

/** Panels = AdminSection-IDs aus ADMIN_AREAS (linke Navigation). */
export function readAdminAreas() {
  const code = fs.readFileSync(path.join(CLIENT_ROOT, "src/pages/User_AdminPanel.jsx"), "utf8");
  const m = code.match(/const ADMIN_AREAS = \[([\s\S]*?)\n\];/);
  if (!m) throw new Error("ADMIN_AREAS nicht gefunden");
  const areas = [];
  const areaRe = /\{ id: "([^"]+)", icon: "[^"]*", label: "([^"]+)", sections: \[([\s\S]*?)\]\s*\}/g;
  let a;
  while ((a = areaRe.exec(m[1]))) {
    const sections = [...a[3].matchAll(/\["([^"]+)",\s*"([^"]+)"\]/g)].map((s) => ({ id: s[1], label: s[2] }));
    areas.push({ id: a[1], label: a[2], sections });
  }
  return areas;
}

