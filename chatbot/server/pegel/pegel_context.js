/**
 * Pegeldaten für die KI (Chat, Lageanalyse, optional Simulation).
 *
 * Quelle: server/data/pegel/pegel_ai.json – wird vom Hauptserver (server/services/pegel/)
 * nach jedem Abruf beim WFS „Aktuelle Pegelstände Österreich“ (BMLUK/eHYD) geschrieben.
 * Dieses Modul liest nur; kein eigener Netzzugriff. Eigenständige Datei (bei Updates austauschbar).
 * Gemessene Werte, KEINE Abflussprognose.
 */
import fs from "fs/promises";
import path from "path";
import { fileURLToPath } from "url";
import { CONFIG } from "../config.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const AI_FILE = process.env.PEGEL_AI_FILE
  || path.resolve(__dirname, "..", CONFIG.dataDir, "pegel", "pegel_ai.json");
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
    lines.push(`- Pegel ${g.name}${g.water ? ` (${g.water})` : ""}: Wasserstand ${v(g.level, "cm")}` +
      (t ? `, ${t.direction} (${t.deltaCm > 0 ? "+" : ""}${t.deltaCm} cm in ${t.minutes} min)` : "") +
      `, Abfluss ${v(g.flow, "m³/s")}, Wasserführung ${g.cls?.label || "–"}, gemessen ${g.time || "?"}` +
      (g.catchmentKm2 ? `; Einzugsgebiet oberhalb ${g.catchmentKm2} km²` : "") +
      (g.precip ? `; Gebietsniederschlag oberhalb: 24 h ${v(g.precip.precip24h, "mm")}, nächste 3 h ${v(g.precip.precip3h, "mm")}, nächste 48 h ${v(g.precip.precip48h, "mm")}` : ""));
  }
  return lines;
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
export async function getPegelContext({ query = "", purpose = "chat", maxChars = 2000, force = false } = {}) {
  if (!force && purpose === "chat" && !isPegelQuestion(query)) return "";
  const s = await loadPegelSummary();
  if (!s) {
    return purpose === "chat"
      ? "PEGEL: Keine aktuellen Pegeldaten verfügbar (Pegel-Dienst nicht eingerichtet oder nicht erreichbar). Keine Werte erfinden; auf ehyd.gv.at bzw. den Hydrographischen Dienst Kärnten verweisen."
      : "";
  }
  if (!allowed(s, purpose)) return "";
  const parts = [];
  const age = hoursSince(s.updatedAt);
  if (age > STALE_HOURS) parts.push(`ACHTUNG: Pegeldaten zuletzt abgerufen vor ${Number.isFinite(age) ? Math.round(age) : "?"} h – nicht als aktuelle Lage darstellen.`);
  const focus = focusLines(s, query);
  if (focus.length) parts.push("GEFRAGTE PEGEL/GEWÄSSER:\n" + focus.join("\n"));
  let text = String(s.text || "");
  const budget = maxChars - parts.join("\n\n").length - 4;
  if (text.length > budget) text = text.slice(0, Math.max(0, budget)) + "\n… (gekürzt)";
  parts.push(text);
  return parts.join("\n\n");
}

/** Kurzfassung für Lageanalyse/Simulation: nur Hinweise (erhöhte Wasserführung, stark steigend). */
export async function getPegelBrief({ purpose = "situation", maxChars = 700 } = {}) {
  const s = await loadPegelSummary();
  if (!s || !allowed(s, purpose)) return "";
  const age = hoursSince(s.updatedAt);
  const lines = [`PEGEL (${s.attribution || "ehyd.gv.at"}${age > STALE_HOURS ? `, ACHTUNG Stand vor ${Number.isFinite(age) ? Math.round(age) : "?"} h` : ""}):`];
  if (s.hints?.length) for (const h of s.hints) lines.push(`- ${h}`);
  else lines.push(`- ${(s.gauges || []).length} Pegel im Gebiet, keine erhöhte Wasserführung, kein starker Anstieg`);
  lines.push("- gemessene Werte, keine Abflussprognose");
  const out = lines.join("\n");
  return out.length > maxChars ? out.slice(0, maxChars) + "…" : out;
}
