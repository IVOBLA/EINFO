import {readRegionalContext} from "../regional_context.js";
import {chatbotDatabaseRegistry} from "../database_registry.js";
/**
 * Wetterdaten für die KI (Chat, Lagefragen, Lageanalyse, optional Simulation).
 *
 * Quelle: server/data/weather/weather_ai.json – wird vom Hauptserver
 * (server/services/weather/) nach jedem Abruf bei den eingestellten Anbietern (Standard GeoSphere Austria) geschrieben.
 * Dieses Modul liest nur; kein eigener Netzzugriff. Eigenständige Datei, damit sie
 * bei Updates leicht ausgetauscht werden kann.
 */
import fs from "fs/promises";
import path from "path";
import { fileURLToPath } from "url";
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
const AI_FILE = process.env.WEATHER_AI_FILE || path.join(resolveDataRoot(), "weather", "weather_ai.json");
const STALE_HOURS = 6;

let cache = { mtimeMs: 0, data: null };

/** Fragt die Anfrage nach dem Wetter? (Wetter-Kontext wird dann zusätzlich mitgegeben) */
const WEATHER_RE = /\b(wetter\w*|unwetter\w*|regen\w*|starkregen\w*|niederschl\w*|gewitter\w*|sturm\w*|orkan\w*|b(?:ö|oe)e\w*|wind\w*|schnee\w*|schneefall\w*|glatteis\w*|frost\w*|temperatur\w*|hitze\w*|k(?:ä|ae)lte\w*|hagel\w*|nowcast|geosphere|zamg|wetterwarnung\w*|kalt\w*|warm\w*|messstation\w*|wetterstation\w*|tawes)\b/i;

export function isWeatherQuestion(text) {
  return typeof text === "string" && WEATHER_RE.test(text);
}

/** Zusammenfassung lesen (bei unveränderter Datei aus dem Speicher). null = nicht vorhanden. */
export async function loadWeatherSummary(file = AI_FILE) {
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

function hoursSince(iso) {
  const t = iso ? new Date(iso).getTime() : NaN;
  return Number.isFinite(t) ? (Date.now() - t) / 3600e3 : Infinity;
}

const v = (x, unit) => (x === null || x === undefined ? "–" : `${x} ${unit}`);

/** Gewässer, Gemeinden, Einsätze und Messstationen, die in der Frage vorkommen, gesondert hervorheben. */
function focusLines(summary, query) {
  const q = String(query || "").toLowerCase();
  if (!q) return [];
  const lines = [];
  for (const w of summary.waters || []) {
    const n = String(w.name || "").toLowerCase();
    // Wortgrenzen auch für Umlaute (\b kennt nur ASCII)
    if (n.length >= 3 && new RegExp(`(?<!\\p{L})${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?!\\p{L})`, "iu").test(q)) {
      lines.push(`- Einzugsgebiet ${w.name} (${w.areaKm2} km², davon ca. ${Math.round((w.coverage || 0) * 100)} % im Wetter-Raster): ` +
        `Gebietsniederschlag letzte Stunde ${v(w.precip1h, "mm")}, letzte 24 h ${v(w.precip24h, "mm")} (gemessen), ` +
        `nächste 3 h ${v(w.precip3h, "mm")} (Nowcast), nächste 48 h ${v(w.precip48h, "mm")} (Prognose), Schnee 48 h ${v(w.snow48h, "mm")} Wasserwert`);
    }
  }
  for (const g of summary.gemeinden || []) {
    const n = String(g.name || "").toLowerCase();
    const short = n.replace(/\s+(in|am|an|im|bei)\s+.*$/, "");
    if (short.length >= 4 && q.includes(short)) {
      const warns = (summary.warnings || []).filter((w) => (w.gemeinden || []).includes(g.name));
      lines.push(`- Gemeinde ${g.name}: Niederschlag 24 h ${v(g.precip24h, "mm")}, nächste 3 h ${v(g.precip3h, "mm")}, nächste 48 h ${v(g.precip48h, "mm")}; ` +
        `Temperatur ${v(g.temp, "°C")}; Böen bis ${v(g.gust48h, "km/h")} (48 h); ` +
        (warns.length ? `Warnungen: ${warns.map((w) => `${w.typeName} ${w.levelName}${w.active ? " (aktiv)" : " (kommend)"}`).join(", ")}` : "keine Warnung"));
    }
  }
  // Wetter an der Einsatzstelle: Einsatz über seine Nummer (z. B. „E12“) gefragt
  for (const i of summary.incidents || []) {
    const id = String(i.humanId || "").toLowerCase();
    if (id.length < 2 || !new RegExp(`(?<![\\p{L}\\d])${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\d])`, "iu").test(q)) continue;
    const x = i.values || {};
    const warns = (i.warnings || []).map((w) => `${w.typeName} ${w.levelName}${w.active ? " (aktiv)" : " (kommend)"}`);
    lines.push(`- Einsatzstelle ${i.humanId}${i.title ? ` ${i.title}` : ""}${i.ort ? ` (${i.ort})` : ""}${i.gemeinde ? `, Gemeinde ${i.gemeinde}` : ""}: ` +
      `Temperatur ${v(x.temp, "°C")}, Wind ${v(x.wind, "km/h")}; Niederschlag letzte 24 h ${v(x.precip24h, "mm")}, nächste 3 h ${v(x.precip3h, "mm")}, ` +
      `nächste 48 h ${v(x.precip48h, "mm")}; Böen bis ${v(x.gust3h, "km/h")} (3 h) / ${v(x.gust48h, "km/h")} (48 h); ` +
      (warns.length ? `Warnungen: ${warns.join(", ")}` : "keine Warnung"));
  }

  // Wetter: Messstation (TAWES) namentlich gefragt, z. B. „Wie kalt ist es in Feldkirchen laut Station?“
  const stAge = summary.sources?.stations?.ageMinutes;
  for (const st of summary.stations || []) {
    const n = String(st.name || "").toLowerCase();
    if (n.length < 4 || !new RegExp(`(?<!\\p{L})${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?!\\p{L})`, "iu").test(q)) continue;
    // alter Stand der Stationen (Abruf fehlgeschlagen): nicht als aktuelle Messung ausgeben
    if (summary.sources?.stations && (stAge === null || stAge === undefined || stAge > 60)) {
      lines.push(`- Messstation ${st.name}: keine aktuellen Messwerte (letzter erfolgreicher Abruf vor ${stAge ?? "?"} min)`);
      continue;
    }
    const mAge = st.time ? (Date.now() - Date.parse(st.time)) / 60e3 : Infinity;
    if (!(mAge <= 60)) { // einzelne Station meldet nicht mehr
      lines.push(`- Messstation ${st.name}: keine aktuelle Messung (letzte ${st.time || "unbekannt"})`);
      continue;
    }
    const x = st.values || {};
    lines.push(`- Messstation ${st.name}${st.altitude != null ? ` (${st.altitude} m)` : ""}, Messung: Temperatur ${v(x.temp, "°C")}, ` +
      `Wind ${v(x.wind, "km/h")}, Windspitze ${v(x.gust, "km/h")}, Niederschlag letzte Stunde ${v(st.precip1h, "mm")}, ` +
      `letzte ${summary.stationsHistoryHours || "?"} h ${v(st.precipHistory, "mm")}, Schneehöhe ${v(x.snowDepth, "cm")}`);
  }
  return lines;
}

/** Abschnitt (Überschrift bis zur nächsten Überschrift) aus dem Text entfernen. */
function dropSection(text, header) {
  const lines = text.split("\n");
  const out = [];
  let skip = false;
  for (const l of lines) {
    if (l.startsWith(header)) { skip = true; continue; }
    if (skip && !l.startsWith("- ")) skip = false;
    if (!skip) out.push(l);
  }
  return out.join("\n");
}

/**
 * Wetter-Kontext als Text für das Sprachmodell.
 * @param {object} opts
 *   query    – Frage (für Hervorhebung von Gewässern/Gemeinden)
 *   purpose  – "chat" | "situation" | "simulation" (Konfiguration ai.* in Config-Modul weather)
 *   maxChars – Obergrenze
 *   force    – auch liefern, wenn die Frage nicht nach dem Wetter fragt
 */
export async function readWeatherPolicy(){
  return (await chatbotDatabaseRegistry.configPool.query("SELECT enabled,situation,simulation FROM public.chatbot_weather_policy")).rows[0];
}
async function policyAllows(purpose,readPolicy){
  try{const p=await readPolicy();return p?.enabled===true&&(purpose!=="situation"||p.situation===true)&&(purpose!=="simulation"||p.simulation===true);}catch{return false;}
}
export async function getWeatherContext({ query = "", purpose = "chat", maxChars = 2500, force = false, readPolicy=readWeatherPolicy, readSummary=async ()=>(await readRegionalContext())?.weather } = {}) {
  if (!force && purpose === "chat" && !isWeatherQuestion(query)) return "";
  if(!await policyAllows(purpose,readPolicy))return "";
  const s = await readSummary();
  if (!s) {
    return purpose === "chat"
      ? "WETTER: Keine aktuellen Wetterdaten verfügbar (Wetterdienst nicht eingerichtet oder nicht erreichbar). Keine Wetterwerte erfinden; auf den amtlichen Wetterdienst verweisen (Österreich: GeoSphere Austria, warnungen.zamg.at)."
      : "";
  }
  const ai = s.ai || {};
  if (ai.enabled === false) return "";
  if (purpose === "situation" && ai.includeInSituation === false) return "";
  if (purpose === "simulation" && ai.includeInSimulation !== true) return "";

  const parts = [];
  const age = hoursSince(s.generatedAt);
  if (age > STALE_HOURS) {
    parts.push(`ACHTUNG: Wetterdaten zuletzt aktualisiert vor ${Number.isFinite(age) ? Math.round(age) : "?"} h – nicht als aktuelle Lage darstellen.`);
  }
  const focus = focusLines(s, query);
  if (focus.length) parts.push("GEFRAGTE ORTE/GEWÄSSER:\n" + focus.join("\n"));

  let text = String(s.text || "");
  const budget = () => maxChars - parts.join("\n\n").length - 4;
  // Bei Platzmangel zuerst die langen Listen kürzen (gefragte Einträge stehen bereits oben)
  if (text.length > budget()) text = dropSection(text, "Gebietsniederschlag je Gewässer");
  if (text.length > budget()) text = dropSection(text, "Je Gemeinde");
  if (text.length > budget()) text = dropSection(text, "Messstationen"); // Wetter: TAWES
  if (text.length > budget()) text = dropSection(text, "Prognose-Verlauf");
  if (text.length > budget()) text = text.slice(0, Math.max(0, budget())) + "\n… (gekürzt)";
  parts.push(text);
  return parts.join("\n\n");
}

/** Kurzfassung für die Lageanalyse: nur Warnungen und Hinweise (Schwellwerte überschritten). */
export async function getWeatherBrief({ purpose = "situation", maxChars = 900, readPolicy=readWeatherPolicy, readSummary=async ()=>(await readRegionalContext())?.weather } = {}) {
  if(!await policyAllows(purpose,readPolicy))return "";
  const s = await readSummary();
  if (!s) return "";
  const ai = s.ai || {};
  if (ai.enabled === false) return "";
  if (purpose === "situation" && ai.includeInSituation === false) return "";
  if (purpose === "simulation" && ai.includeInSimulation !== true) return "";
  const age = hoursSince(s.generatedAt);
  const lines = [`WETTER (${s.attribution || "GeoSphere Austria"}${age > STALE_HOURS ? `, ACHTUNG Stand vor ${Number.isFinite(age) ? Math.round(age) : "?"} h` : ""}):`];
  const missingOrStale = Object.entries(s.sources || {}).filter(([key,src]) =>
    src.error || !Number.isFinite(src.ageMinutes) || src.ageMinutes>(key==="stations"?60:180));
  if (missingOrStale.length) {
    lines.push("- ACHTUNG: Daten veraltet, fehlen oder Abruf fehlgeschlagen: "+missingOrStale.map(([key,src])=>
      `${key} (${Number.isFinite(src.ageMinutes)?src.ageMinutes+" min":"Stand unbekannt"}${src.error?", Abruffehler":""})`).join(", ")+". Werte nicht als aktuelle Lage/Entwarnung darstellen.");
  }
  if (s.hints?.length) for (const h of s.hints) lines.push(`- ${h}`);
  else lines.push("- keine Warnungen oder Schwellwertüberschreitungen in verfügbaren Daten; fehlende Werte sind keine Entwarnung");
  const a = s.area || {};
  lines.push(`- Gebiet: Niederschlag 24 h max ${v(a.precip24h?.max, "mm")}, nächste 48 h max ${v(a.precip48h?.max, "mm")}, Böen 48 h max ${v(a.gust48h?.max, "km/h")}, Temperatur ${v(a.temp?.mean, "°C")}`);
  const out = lines.join("\n");
  return out.length > maxChars ? out.slice(0, maxChars) + "…" : out;
}
