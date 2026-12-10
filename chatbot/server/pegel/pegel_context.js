import {readRegionalContext} from "../regional_context.js";
/**
 * Pegeldaten für die KI (Chat, Lageanalyse, optional Simulation).
 *
 * Quelle: server/data/pegel/pegel_ai.json – wird vom Hauptserver (server/services/pegel/)
 * nach jedem Abruf bei der/den eingestellten Quelle(n) geschrieben (Standard Land Kärnten; umschaltbar).
 * Dieses Modul liest nur; kein eigener Netzzugriff. Eigenständige Datei (bei Updates austauschbar).
 * Gemessene Werte, KEINE Abflussprognose.
 */
import fs from "fs/promises";
import path from "path";
import { fileURLToPath } from "url";
import {chatbotDatabaseRegistry} from "../database_registry.js";
import { CONFIG } from "../config.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SERVER_ROOT = path.resolve(__dirname, "..", "..", "..", "server");

/**
 * Datenwurzel wie der Hauptserver (server/utils/pdfPaths.mjs): DATA_DIR, sonst KANBAN_DATA_DIR
 * (relativ zu server/), sonst EINFO_DATA_DIR (Chatbot), sonst CONFIG.dataDir.
 */
export function resolveDataRoot(env = process.env) {
  for (const k of ["DATA_DIR", "KANBAN_DATA_DIR"]) {
    const v = typeof env[k] === "string" ? env[k].trim() : "";
    if (v) return path.isAbsolute(v) ? v : path.resolve(SERVER_ROOT, v);
  }
  if (env.EINFO_DATA_DIR) return path.resolve(env.EINFO_DATA_DIR);
  return path.resolve(__dirname, "..", CONFIG.dataDir);
}
const AI_FILE = process.env.PEGEL_AI_FILE || path.join(resolveDataRoot(), "pegel", "pegel_ai.json");
const STALE_HOURS = 3;

let cache = { mtimeMs: 0, data: null, file: "" };

/** Fragt die Anfrage nach Pegel/Hochwasser? */
const PEGEL_RE = /\b(pegel\w*|wasserst(?:a|ä)nd\w*|hochwasser\w*|abfluss\w*|hq\d*|(?:ü|ue)berflut\w*|(?:ü|ue)berschwemm\w*|wasserf(?:ü|ue)hrung\w*|ausufer\w*|fluss\w*|b(?:a|ä)ch\w*|gew(?:ä|ae)sser\w*)\b/i;

export function isPegelQuestion(text) {
  return typeof text === "string" && PEGEL_RE.test(text);
}

export async function loadPegelSummary(file = AI_FILE) {
  try {
    const st = await fs.stat(file);
    if (cache.data && st.mtimeMs === cache.mtimeMs && cache.file === file) return cache.data;
    const data = JSON.parse(await fs.readFile(file, "utf8"));
    cache = { mtimeMs: st.mtimeMs, data, file };
    return data;
  } catch {
    return null;
  }
}

const hoursSince = (iso) => { const t = iso ? Date.parse(iso) : NaN; return Number.isFinite(t) ? (Date.now() - t) / 3600e3 : Infinity; };

/** Alter der Daten: neueste MESSUNG (nicht der Abruf) – ein erfolgreicher Abruf kann alte Messwerte liefern. */
function dataAgeHours(s) {
  const times = (s.gauges || []).map((g) => g.time).filter(Boolean);
  if (!times.length) return hoursSince(s.updatedAt);
  return Math.max(hoursSince(s.updatedAt), hoursSince(times.sort().at(-1)));
}
const staleNote = (g) => {
  const h = hoursSince(g.time);
  return h > STALE_HOURS ? ` – ACHTUNG Messung vor ${Number.isFinite(h) ? Math.round(h) : "?"} h, nicht aktuell` : "";
};
const v = (x, unit) => (x === null || x === undefined ? "–" : `${x} ${unit}`);
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Gefragte Pegel bzw. Gewässer (Name kommt in der Frage vor) hervorheben. */
function focusLines(s, query) {
  const q = String(query || "");
  if (!q) return [];
  const lines = [];
  for (const g of s.gauges || []) {
    const names = [g.name, g.water, g.basinWater].filter((n) => n && String(n).length >= 3);
    if (!names.some((n) => new RegExp(`(?<!\\p{L})${esc(String(n))}(?!\\p{L})`, "iu").test(q))) continue;
    const t = g.trend;
    const see = g.kind === "See";
    const ft = g.flowTrend;
    const lv = `Wasserstand ${v(g.level, "cm")}` + (t ? `, ${t.direction} (${t.deltaCm > 0 ? "+" : ""}${t.deltaCm} cm in ${t.minutes} min)` : "");
    // Flusspegel: Abfluss (m³/s) zuerst – darauf bezieht sich die HQ-Stufe
    const qv = g.flow == null ? "" : `Abfluss ${v(g.flow, "m³/s")}` + (g.mean && !see ? ` (${g.mean.label} ${g.mean.value})` : "") +
      (ft ? `, ${ft.direction} (${ft.deltaFlow > 0 ? "+" : ""}${ft.deltaFlow} m³/s${ft.deltaPct != null ? `, ${ft.deltaPct > 0 ? "+" : ""}${ft.deltaPct} %` : ""} in ${ft.minutes} min)` : "");
    lines.push(`- ${see ? "Seepegel" : "Pegel"} ${g.name}${g.water ? ` (${g.water})` : ""}: ` +
      (qv ? `${qv}; ${lv}` : `${lv}${g.mean ? ` (${g.mean.label} ${g.mean.value})` : ""}`) +
      `, Wasserführung ${g.cls?.label || "–"}${g.next ? ` (${g.next.label} bei ${g.next.value} ${g.next.unit})` : ""}, gemessen ${g.time || "?"}` +
      (g.catchmentKm2 ? `; Einzugsgebiet oberhalb ${g.catchmentKm2} km²` : "") +
      (g.precip ? `; Gebietsniederschlag oberhalb: 24 h ${v(g.precip.precip24h, "mm")}, nächste 3 h ${v(g.precip.precip3h, "mm")}, nächste 48 h ${v(g.precip.precip48h, "mm")}` : "") +
      staleNote(g));
  }
  return lines;
}

// A cached telemetry file is not an authority for current AI permissions.
export async function readPegelPolicy(){
  const result=await chatbotDatabaseRegistry.configPool.query("SELECT enabled,situation,simulation FROM public.chatbot_pegel_policy");
  return result.rows[0]||null;
}
async function currentPolicyAllows(purpose,readPolicy){
  try{
    const policy=await readPolicy();
    return policy?.enabled===true && (purpose!=="situation"||policy.situation===true) && (purpose!=="simulation"||policy.simulation===true);
  }catch{return false;}
}

function allowed(s, purpose) {
  const ai = s.ai || {};
  if (ai.enabled === false) return false;
  if (purpose === "situation" && ai.includeInSituation === false) return false;
  if (purpose === "simulation" && ai.includeInSimulation !== true) return false;
  return true;
}

/**
 * Pegel-Kontext als Text für das Sprachmodell.
 *   query, purpose ("chat" | "situation" | "simulation"), maxChars, force (auch ohne Pegel-Frage)
 */
export async function getPegelContext({ query = "", purpose = "chat", maxChars = 2000, force = false, readPolicy = readPegelPolicy, readSummary=async ()=>(await readRegionalContext())?.pegel } = {}) {
  if (!force && purpose === "chat" && !isPegelQuestion(query)) return "";
  if(!await currentPolicyAllows(purpose,readPolicy))return "";
  const s = await readSummary();
  if (!s) {
    return purpose === "chat"
      ? "PEGEL: Keine aktuellen Pegeldaten verfügbar (Pegel-Dienst nicht eingerichtet oder nicht erreichbar). Keine Werte erfinden; auf den zuständigen Hydrographischen Dienst (Kärnten: hydrographie.ktn.gv.at) verweisen."
      : "";
  }
  if (!allowed(s, purpose)) return "";
  const parts = [];
  const age = dataAgeHours(s);
  if (age > STALE_HOURS) parts.push(`ACHTUNG: neueste Pegelmessung vor ${Number.isFinite(age) ? Math.round(age) : "?"} h – nicht als aktuelle Lage darstellen.`);
  const focus = focusLines(s, query);
  if (focus.length) parts.push("GEFRAGTE PEGEL/GEWÄSSER:\n" + focus.join("\n"));
  let text = String(s.text || "");
  const budget = maxChars - parts.join("\n\n").length - 4;
  if (text.length > budget) text = text.slice(0, Math.max(0, budget)) + "\n… (gekürzt)";
  parts.push(text);
  return parts.join("\n\n");
}

/** Kurzfassung für Lageanalyse/Simulation: nur Hinweise (erhöhte Wasserführung, stark steigend). */
export async function getPegelBrief({ purpose = "situation", maxChars = 700, readPolicy = readPegelPolicy, readSummary=async ()=>(await readRegionalContext())?.pegel } = {}) {
  if(!await currentPolicyAllows(purpose,readPolicy))return "";
  const s = await readSummary();
  if (!s || !allowed(s, purpose)) return "";
  const age = dataAgeHours(s);
  const stale = age > STALE_HOURS;
  const lines = [`PEGEL (${s.attribution || "Pegeldaten"}${stale ? `, ACHTUNG neueste Messung vor ${Number.isFinite(age) ? Math.round(age) : "?"} h` : ""}):`];
  if (s.hints?.length) for (const h of s.hints) lines.push(`- ${h}`);
  else if (stale || !s.gauges?.length || !s.gauges.some(g=>Number.isFinite(g.level)||Number.isFinite(g.flow))) lines.push("- keine aktuellen Messwerte – Lage an den Gewässern derzeit nicht beurteilbar");
  else lines.push(`- ${(s.gauges || []).length} Pegel im Gebiet, keine erhöhte Wasserführung oder starker Anstieg in verfügbaren Daten; fehlende Werte sind keine Entwarnung`);
  const old = (s.gauges || []).filter((g) => hoursSince(g.time) > STALE_HOURS);
  if (!stale && old.length) lines.push(`- veraltete Messungen (> ${STALE_HOURS} h): ${old.map((g) => g.name).join(", ")}`);
  lines.push("- gemessene Werte, keine Abflussprognose");
  const out = lines.join("\n");
  return out.length > maxChars ? out.slice(0, maxChars) + "…" : out;
}
