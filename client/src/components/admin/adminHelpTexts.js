// client/src/components/admin/adminHelpTexts.js
//
// Zentraler Zugriff auf alle Hilfetexte des Adminpanels (Controls + Panels). Reines ESM ohne JSX,
// damit es auch von Node-Skripten (CI-Prüfung, Inventar, Handbuch-Generator) gelesen werden kann.
import { CONTROL_HELP } from "./adminHelpControls.js";
import { PANEL_HELP, PANEL_SECTIONS } from "./adminHelpPanels.js";

export { CONTROL_HELP, PANEL_HELP, PANEL_SECTIONS };

/** Hilfe zu einem Control-Schlüssel; dynamische Schlüssel fallen auf "<präfix>.*" zurück. */
export function controlHelpFor(key) {
  if (!key) return null;
  if (CONTROL_HELP[key]) return CONTROL_HELP[key];
  const parts = String(key).split(".");
  for (let i = parts.length - 1; i > 0; i--) {
    const wildcard = parts.slice(0, i).join(".") + ".*";
    if (CONTROL_HELP[wildcard]) return CONTROL_HELP[wildcard];
  }
  return null;
}

/** Präfixe der Controls, die zu einem Panel gehören. */
export function panelControlPrefixes(panelId) {
  return PANEL_HELP[panelId]?.controls || [panelId + "."];
}

/** Alle Control-Hilfen eines Panels (ohne Rückfall-Einträge "*"), sortiert nach Definition. */
export function controlsOfPanel(panelId) {
  const prefixes = panelControlPrefixes(panelId);
  return Object.entries(CONTROL_HELP).filter(([k]) => !k.endsWith(".*") && prefixes.some((p) => k.startsWith(p)));
}
