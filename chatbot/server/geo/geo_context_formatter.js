// chatbot/server/geo/geo_context_formatter.js
// Formatiert PostGIS-Ergebnisse als kompakten Kontextblock für das LLM

/**
 * Formatiert Distanz in menschenlesbare Form.
 */
function formatDistance(meters) {
  if (meters == null) return "";
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(1).replace(".", ",")} km`;
}

// Eigene Zeile mit Bezeichnung: Aus „(4.0 km)“ machten Modelle Flächen, Suchradien oder eine Anzahl.
const distanceLine = row => row.distance_m != null ? `  Entfernung vom Bezugspunkt: ${formatDistance(row.distance_m)}\n` : "";

const SCOPE_LABELS = {
  "gesamt": "gesamter Datenbestand, nicht auf den Einsatzbereich beschränkt",
  "Einsatzbereich (BBox)": "nur Einsatzbereich",
  "Einsatzbereich": "nur Einsatzbereich",
};
const scopeLine = scope => `Suchbereich: ${SCOPE_LABELS[scope] ?? (scope || "unbekannt")}\n`;

/**
 * Formatiert POI-Ergebnisse als Kontextblock.
 * @param {Array} rows - Ergebnisse aus postgis_geo.nearestPoi/listPoi
 * @param {object} meta - { type: string, categoryNorm: string, scope: string }
 * @returns {string}
 */
export function formatPoiContext(rows, meta = {}) {
  const { type = "geo_poi", categoryNorm = "", scope = "" } = meta;

  if (!rows || rows.length === 0) {
    const label = categoryNorm || type;
    return (
      `### GEOGRAFISCHE ERGEBNISSE (PostGIS) — 0 gefunden ###\n` +
      `Typ: ${label}\n` +
      scopeLine(scope) +
      `0 Ergebnisse. Dies ist ein gültiges deterministisches Ergebnis aus der OSM-Datenbank.\n`
    );
  }

  const limited = rows.slice(0, 10);
  let ctx = `### GEOGRAFISCHE ERGEBNISSE (PostGIS) — ${rows.length} gefunden ###\n`;
  if (scope) ctx += scopeLine(scope);
  // Bei Listen hat ESAS Kategorie und Suchbereich schon angewendet. Ohne diesen Satz ließen Modelle Treffer außerhalb weg.
  if (type.startsWith("GEO_LIST")) ctx += `Kategorie und Suchbereich sind bereits angewendet. Alle folgenden Treffer gehören zur Antwort${scope === "gesamt" ? ", auch jene außerhalb des Einsatzbereichs" : ""}.\n`;
  ctx += `\n`;

  for (const row of limited) {
    const name = row.name ? `**${row.name}**` : "(ohne Name)";
    const cat = row.category_norm || row.provider_type_norm || "";
    const addr = row.address_full || "";
    const muni = row.municipality || "";
    const coords = `${row.lat?.toFixed(5)}, ${row.lon?.toFixed(5)}`;

    ctx += `- ${name}`;
    if (cat) ctx += ` [${cat}]`;
    ctx += `\n${distanceLine(row)}`;
    if (addr) ctx += `  Adresse: ${addr}\n`;
    if (muni) ctx += `  Gemeinde: ${muni}\n`;
    ctx += `  Koordinaten: ${coords}\n`;

    // Kontaktdaten aus tags_json
    if (row.tags_json) {
      const tags = typeof row.tags_json === "string" ? JSON.parse(row.tags_json) : row.tags_json;
      if (tags.phone) ctx += `  Telefon: ${tags.phone}\n`;
      if (tags.website) ctx += `  Website: ${tags.website}\n`;
    }
    // Provider-spezifische Kontaktdaten
    if (row.phone) ctx += `  Telefon: ${row.phone}\n`;
    if (row.website) ctx += `  Website: ${row.website}\n`;
  }

  if (rows.length > 10) {
    ctx += `\n... und ${rows.length - 10} weitere Ergebnisse.\n`;
  }

  return ctx;
}

/**
 * Formatiert Provider-Ergebnisse als Kontextblock.
 */
export function formatProviderContext(rows, meta = {}) {
  const { searchTerm = "", scope = "" } = meta;

  if (!rows || rows.length === 0) {
    return (
      `### PROVIDER / RESSOURCEN (PostGIS) — 0 gefunden ###\n` +
      `Suchbegriff: ${searchTerm}\n` +
      scopeLine(scope) +
      `Keine passenden Provider/Ressourcen gefunden.\n`
    );
  }

  const limited = rows.slice(0, 10);
  let ctx = `### PROVIDER / RESSOURCEN (PostGIS) — ${rows.length} gefunden ###\n`;
  if (searchTerm) ctx += `Suchbegriff: ${searchTerm}\n`;
  if (scope) ctx += scopeLine(scope);
  ctx += `\n`;

  for (const row of limited) {
    const name = row.name ? `**${row.name}**` : "(ohne Name)";
    const ptype = row.provider_type_norm || "unknown";
    const addr = row.address_full || "";
    const muni = row.municipality || "";
    const coords = `${row.lat?.toFixed(5)}, ${row.lon?.toFixed(5)}`;

    ctx += `- ${name} [${ptype}]`;
    ctx += `\n${distanceLine(row)}`;
    if (addr) ctx += `  Adresse: ${addr}\n`;
    if (muni) ctx += `  Gemeinde: ${muni}\n`;
    ctx += `  Koordinaten: ${coords}\n`;
    if (row.phone) ctx += `  Telefon: ${row.phone}\n`;
    if (row.website) ctx += `  Website: ${row.website}\n`;
  }

  if (rows.length > 10) {
    ctx += `\n... und ${rows.length - 10} weitere Ergebnisse.\n`;
  }

  return ctx;
}

/**
 * Formatiert Gebäudezählung als Kontextblock.
 * @param {object} result - { count, scope }
 * @returns {string}
 */
export function formatBuildingCountContext(result) {
  const { count = 0, scope = "unbekannt" } = result;

  return (
    `### GEBÄUDEZÄHLUNG (PostGIS) ###\n` +
    `Anzahl: ${count}\n` +
    scopeLine(scope) +
    `Es gibt exakt ${count} Gebäude im angegebenen Bereich.\n` +
    `Dies ist ein gültiges deterministisches Ergebnis aus der OSM-Datenbank.\n`
  );
}

/**
 * Formatiert einen generischen Geo-Fehler (z.B. DB nicht verfügbar).
 */
export function formatGeoError(message) {
  return (
    `### GEO-DATENBANK ###\n` +
    `Status: Nicht verfügbar\n` +
    `${message}\n` +
    `Geo-basierte Abfragen können aktuell nicht beantwortet werden.\n`
  );
}

/**
 * Formatiert das Einzugsgebiet eines Punktes als Kontextblock.
 * Formulierung bewusst auf das begrenzt, was die Daten hergeben.
 * @param {object} result - Ergebnis von catchmentAtPoint()
 * @param {object} [meta] - { pointLabel } z.B. "Adresse Hauptstraße 12" / "Mündung der Tiebel"
 */
export function formatCatchmentContext(result, meta = {}) {
  const pointLine = meta.pointLabel ? `Bezugspunkt: ${meta.pointLabel}\n` : "";
  if (!result || !result.found) {
    return (
      `### EINZUGSGEBIET (PostGIS) ###\n` +
      pointLine +
      `Status: nicht ermittelbar (${result?.error || "unbekannt"})\n` +
      `Es darf KEIN Einzugsgebiet geschätzt oder erfunden werden.\n`
    );
  }
  const lines = [
    `### EINZUGSGEBIET (PostGIS) ###`,
    ...(meta.pointLabel ? [`Bezugspunkt: ${meta.pointLabel}`] : []),
    `Teileinzugsgebiet am Punkt: ${result.basinId} (Fläche ${result.ownAreaKm2} km²)`,
    ...(result.waterName ? [`Zugeordnetes Gewässer (INSPIRE): ${result.waterName}${result.basinName ? ` – Teilgebiet „${result.basinName}“` : ""}`] : []),
  ];
  if (result.byWater) {
    lines.push(
      `Gesamtes Einzugsgebiet des Gewässers ${result.waterName} an der Mündung: ${result.catchmentAreaKm2} km² (${result.upstreamBasinCount} Teilgebiete, inkl. aller Zubringer).`,
      "Ermittelt nach der amtlichen HZB-Gewässerordnung. Zuflüsse aus anderen Gewässersystemen sind nicht enthalten."
    );
  } else if (result.topologyAvailable) {
    lines.push(
      `Gesamtes oberliegendes Einzugsgebiet am Auslauf dieses Teilgebiets: ${result.catchmentAreaKm2} km² (${result.upstreamBasinCount} Teilgebiete inkl. dem eigenen).`,
      `Unterliegendes Teilgebiet: ${result.downstreamBasinIds.length ? result.downstreamBasinIds.join(", ") : "keines ermittelt"}.`
    );
  } else {
    lines.push("Oberliegende Teilgebiete: nicht ermittelbar (keine Fließtopologie geladen). Nur das eigene Teilgebiet ist bekannt.");
  }
  if (result.watercourses?.length) lines.push(`Gewässer im Teilgebiet (OSM): ${result.watercourses.join(", ")}.`);
  lines.push(
    (result.byWater ? "" : "Hinweis: Die Fläche gilt für das Teilgebiet am Auslauf, nicht punktgenau für den abgefragten Ort. ") +
    "Quelle: amtliche INSPIRE-Hydrografiedaten (statisch, keine Live-Pegelwerte). Keine Hochwasserprognose."
  );
  return lines.join("\n") + "\n";
}
