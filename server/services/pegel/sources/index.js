/**
 * Pegel-Quellen: Verzeichnis der Adapter. Welche Quelle(n) aktiv sind, steht in Config-Modul pegel unter
 * "source" (Name oder Liste von Namen aus "sources"); umschaltbar im Admin-Panel ohne Neustart.
 *
 * Ein Adapter ist ein Modul mit
 *   load(src, { http, classes, name }) -> { gauges, total, fields, variant }
 *   raw(src, { http, name })           -> Rohdaten zur Kontrolle (Admin)
 * Neue Formate: Datei hier ablegen und in ADAPTERS eintragen – der Rest (Karte, Trend, KI, Einzugsgebiet)
 * bleibt unverändert.
 */
import * as geojson from "./geojson.js";
import * as wfs from "./wfs.js";

export const ADAPTERS = { geojson, wfs };
export const SOURCE_TYPES = Object.keys(ADAPTERS);

/** Quelle laden; Pegel bekommen id "<quelle>:<stationId>" (eindeutig bei mehreren Quellen) und source. */
export async function loadSource(name, src, ctx) {
  const adapter = ADAPTERS[src.type];
  if (!adapter) throw new Error(`Quelle ${name}: unbekannter Typ "${src.type}" (möglich: ${SOURCE_TYPES.join(", ")})`);
  const res = await adapter.load(src, { ...ctx, name });
  const gauges = res.gauges.map((g) => ({ ...g, id: `${name}:${g.stationId}`, source: name }));
  return { ...res, gauges };
}

export async function rawSource(name, src, ctx) {
  const adapter = ADAPTERS[src.type];
  if (!adapter) throw new Error(`Quelle ${name}: unbekannter Typ "${src.type}"`);
  return { source: name, type: src.type, ...(await adapter.raw(src, { ...ctx, name })) };
}
