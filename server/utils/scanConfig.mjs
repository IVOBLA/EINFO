// server/utils/scanConfig.mjs
//
// Einstellungen „Meldezettel-Scan“ (Config-Modul "scanner", Adminpanel → Eingabe & Sprache):
//   enabled        Scan-Eingang für die Meldestelle sichtbar
//   escl           Netzwerkscanner (eSCL/AirScan): Adresse, Zertifikatsprüfung, Quelle, Auflösung, Farbmodus
//   print.blank    Passmarken + QR-Code auf dem Leerformular drucken (Fall A: neuer Eintrag)
//   print.entries  Passmarken + QR-Code auf gedruckten Meldungen (Fall B: Ergänzungen zu einer Meldung)
//   ai.enabled     Handschrift per KI vorschlagen (Aufgabe „scan“ in der KI-Modell-Verwaltung)
import { createConfigModuleStore } from "../services/configModuleStore.mjs";

export const SCAN_SOURCES = Object.freeze(["Feeder", "Platen"]);
export const SCAN_RESOLUTIONS = Object.freeze([200, 300]);
export const SCAN_COLOR_MODES = Object.freeze(["Grayscale8", "RGB24"]);

export const DEFAULT_SCAN_CONFIG = Object.freeze({
  version: 1,
  enabled: false,
  escl: Object.freeze({ url: "", insecureTls: false, source: "Feeder", resolution: 300, colorMode: "Grayscale8", timeoutSeconds: 120 }),
  print: Object.freeze({ blank: false, entries: false }),
  ai: Object.freeze({ enabled: false }),
});

const bad = (message) => Object.assign(new Error(message), { status: 400 });
const bool = (v, d) => (typeof v === "boolean" ? v : d);

/** Scanner-Adresse: http(s)://host[:port][/pfad], ohne Zugangsdaten, Query oder Anker; "" = kein Scanner. */
export function normalizeScannerUrl(value) {
  const raw = typeof value === "string" ? value.trim() : "";
  if (!raw) return "";
  if (raw.length > 300 || /[\s\0]/.test(raw)) throw bad("Ungültige Scanner-Adresse");
  let url;
  try { url = new URL(raw); } catch { throw bad("Ungültige Scanner-Adresse: " + raw); }
  if (!["http:", "https:"].includes(url.protocol) || !url.hostname || url.username || url.password || url.search || url.hash)
    throw bad("Scanner-Adresse muss die Form http(s)://host[:port] haben (ohne Zugangsdaten): " + raw);
  // Ein angehängtes /eSCL wird toleriert – der Client hängt den Pfad selbst an
  return url.href.replace(/\/+$/, "").replace(/\/eSCL$/i, "");
}

/** Gespeicherte Einstellung lesen (tolerant: Unbekanntes/Ungültiges → Standard). */
export function normalizeScanConfig(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  const d = DEFAULT_SCAN_CONFIG;
  const e = src.escl && typeof src.escl === "object" ? src.escl : {};
  let url = "";
  try { url = normalizeScannerUrl(e.url); } catch { url = ""; }
  const timeout = Number(e.timeoutSeconds);
  return {
    version: 1,
    enabled: bool(src.enabled, d.enabled),
    escl: {
      url,
      insecureTls: bool(e.insecureTls, d.escl.insecureTls),
      source: SCAN_SOURCES.includes(e.source) ? e.source : d.escl.source,
      resolution: SCAN_RESOLUTIONS.includes(Number(e.resolution)) ? Number(e.resolution) : d.escl.resolution,
      colorMode: SCAN_COLOR_MODES.includes(e.colorMode) ? e.colorMode : d.escl.colorMode,
      timeoutSeconds: Number.isInteger(timeout) && timeout >= 30 && timeout <= 600 ? timeout : d.escl.timeoutSeconds,
    },
    print: {
      blank: bool(src.print?.blank, d.print.blank),
      entries: bool(src.print?.entries, d.print.entries),
    },
    ai: { enabled: bool(src.ai?.enabled, d.ai.enabled) },
  };
}

/** Eingabe aus dem Adminpanel streng prüfen. */
export function validateScanConfig(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw bad("Ungültige Scan-Einstellung");
  const e = input.escl ?? {};
  if (typeof e !== "object" || Array.isArray(e)) throw bad("Ungültige Scanner-Einstellung");
  for (const [key, value] of [["enabled", input.enabled], ["print.blank", input.print?.blank], ["print.entries", input.print?.entries],
    ["ai.enabled", input.ai?.enabled], ["escl.insecureTls", e.insecureTls]]) {
    if (value !== undefined && typeof value !== "boolean") throw bad("Ungültiger Wert: " + key);
  }
  if (e.source !== undefined && !SCAN_SOURCES.includes(e.source)) throw bad("Ungültige Scanquelle");
  if (e.resolution !== undefined && !SCAN_RESOLUTIONS.includes(e.resolution)) throw bad("Ungültige Auflösung");
  if (e.colorMode !== undefined && !SCAN_COLOR_MODES.includes(e.colorMode)) throw bad("Ungültiger Farbmodus");
  if (e.timeoutSeconds !== undefined && (!Number.isInteger(e.timeoutSeconds) || e.timeoutSeconds < 30 || e.timeoutSeconds > 600))
    throw bad("Zeitlimit muss 30–600 Sekunden betragen");
  const url = normalizeScannerUrl(e.url ?? "");
  return normalizeScanConfig({ ...input, escl: { ...e, url } });
}

export function createScanConfigStore({ store = createConfigModuleStore("scanner") } = {}) {
  return {
    load: async () => normalizeScanConfig(await store.get()),
    save: async (input, actor) => normalizeScanConfig(await store.update(() => validateScanConfig(input), actor)),
  };
}
