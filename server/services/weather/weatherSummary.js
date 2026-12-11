/**
 * Zusammenfassung der Wetterlage für KI und Stab (reine Funktion → testbar).
 * Ergebnis wird als server/data/weather/weather_ai.json abgelegt und vom Chatbot gelesen.
 */
import { incidentWeather } from "./weatherIncidents.js"; // Wetter an den Einsatzstellen
import { statsOver, nearestIndex, round, nextHoursFromShort } from "./weatherGrid.js";

export const VALUE_META = {
  precip1h: { label: "Niederschlag letzte Stunde (gemessen)", unit: "mm", source: "measured" },
  precip24h: { label: "Niederschlag letzte 24 h (gemessen)", unit: "mm", source: "measured" },
  temp: { label: "Temperatur aktuell", unit: "°C", source: "measured" },
  wind: { label: "Wind aktuell", unit: "km/h", source: "measured" },
  precip3h: { label: "Niederschlag nächste 3 h (Nowcast)", unit: "mm", source: "nowcast" },
  gust3h: { label: "Böen max. nächste 3 h (Nowcast)", unit: "km/h", source: "nowcast" },
  precip48h: { label: "Niederschlag nächste 48 h (Prognose)", unit: "mm", source: "forecast" },
  snow48h: { label: "Schneefall nächste 48 h (Prognose, Wasserwert)", unit: "mm", source: "forecast" },
  gust48h: { label: "Böen max. nächste 48 h (Prognose)", unit: "km/h", source: "forecast" },
  tempMin48h: { label: "Tiefsttemperatur nächste 48 h", unit: "°C", source: "forecast" },
  tempMax48h: { label: "Höchsttemperatur nächste 48 h", unit: "°C", source: "forecast" },
  snowLimitMin48h: { label: "Schneefallgrenze min. nächste 48 h", unit: "m", source: "forecast" },
};

const fmtTime = (iso) => {
  if (!iso) return "?";
  try {
    return new Date(iso).toLocaleString("de-AT", { timeZone: "Europe/Vienna", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
  } catch { return iso; }
};

/** Alter eines Zeitstempels in Minuten (null = unbekannt). */
export function ageMinutes(iso, now = new Date()) {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  return Number.isFinite(t) ? Math.round((new Date(now).getTime() - t) / 60000) : null;
}

/** Werte aller Quellen je Rasterpunkt zusammenführen. */
/** Nowcast gilt als veraltet, wenn der letzte erfolgreiche Abruf bzw. sein Modelllauf älter als diese Grenzen ist. */
const NOWCAST_MAX_AGE_MIN = 60;
const NOWCAST_MAX_RUN_AGE_MIN = 90;

/**
 * Wetter: Nowcast fällt aus (Abruf alt oder Modelllauf alt) und die Prognose hat einen Kurzverlauf ->
 * „nächste 3 h“ (Niederschlag, Böen) kommt ersatzweise aus der Prognose (NWP). Rückgabe: true/false.
 */
export function nowcastFallback(state, now = new Date()) {
  const nc = state.nowcast || {};
  const age = (iso) => (iso ? (new Date(now) - new Date(iso)) / 60e3 : Infinity);
  // Grenze für den Modelllauf wie konfiguriert (datasets.nowcast.maxRunAgeMinutes; 0 = keine Prüfung)
  const runMax = nc.maxRunAgeMinutes === undefined || nc.maxRunAgeMinutes === null ? NOWCAST_MAX_RUN_AGE_MIN : Number(nc.maxRunAgeMinutes);
  const stale = nc.outage === true || !nc.values?.length || age(nc.updatedAt) > NOWCAST_MAX_AGE_MIN
    || (runMax > 0 && age(nc.referenceTime) > runMax);
  return stale && !!state.forecast?.short?.timestamps?.length;
}

export function mergedValues(state, now = new Date()) {
  const n = state.grid?.points?.length || 0;
  const out = new Array(n);
  const useFb = nowcastFallback(state, now);
  // Ersatz gewählt, aber der Kurzverlauf deckt die nächsten 3 h nicht mehr ab -> keine Werte (nicht den alten Nowcast)
  const fb = useFb ? nextHoursFromShort(state.forecast.short, now, 3) || [] : null;
  for (let i = 0; i < n; i++) {
    out[i] = Object.assign({},
      state.measured?.values?.[i] || {},
      // veralteter Nowcast: Werte nicht als „nächste 3 h“ ausgeben, sondern Ersatz aus der Prognose
      fb ? { precip3h: fb[i]?.precip3h ?? null, gust3h: fb[i]?.gust3h ?? null, precipType: null } : (state.nowcast?.values?.[i] || {}),
      state.forecast?.values?.[i] || {});
  }
  return out;
}

/** Aktive und kommende Warnungen, gleiche Warnung über mehrere Gemeinden zusammengefasst. */
export function collectWarnings(byGemeinde = {}, now = new Date()) {
  const map = new Map();
  for (const g of Object.values(byGemeinde)) {
    for (const w of g.warnings || []) {
      if (w.end && new Date(w.end) < new Date(now)) continue;
      const k = w.id || `${w.type}|${w.level}|${w.start}|${w.end}`;
      if (!map.has(k)) map.set(k, { ...w, gemeinden: [], active: !w.start || new Date(w.start) <= new Date(now) });
      map.get(k).gemeinden.push(g.name);
    }
  }
  return [...map.values()].sort((a, b) => b.level - a.level || String(a.start).localeCompare(String(b.start)));
}

/** Wetter: lesbarer Name eines Anbieters bzw. einer Stationsquelle. */
function providerLabel(cfg, n) {
  if (n === "geosphere") return cfg.geosphere?.label || "GeoSphere Austria";
  if (n === "openmeteo") return cfg.openmeteo?.label || "Open-Meteo";
  return cfg.stationSources?.[n]?.label || n;
}

export function buildSummary(state, cfg, now = new Date()) {
  const values = mergedValues(state, now);
  const ncFallback = nowcastFallback(state, now); // „nächste 3 h“ aus der Prognose (Nowcast ausgefallen)
  const all = values.map((_, i) => i);
  const places = Object.values(state.warnings?.byGemeinde || {}).filter((g) => Number.isFinite(g.lat) && g.measurementScoped!==false);
  const placeOf = (idx) => {
    if (idx === null || idx === undefined || !state.grid) return null;
    const p = state.grid.points[idx];
    let best = null, bd = Infinity;
    for (const g of places) {
      const d = (g.lat - p.lat) ** 2 + (g.lon - p.lon) ** 2;
      if (d < bd) { bd = d; best = g.name; }
    }
    return best;
  };

  const area = {};
  for (const key of Object.keys(VALUE_META)) {
    const st = statsOver(values, key, all);
    if (st) area[key] = { mean: st.mean, max: st.max, maxNear: placeOf(st.maxIndex) };
  }

  const cellKm2 = (state.grid?.spacingKm || 1) ** 2;
  const waters = (state.waters || []).map((w) => {
    const o = { name: w.name, key: w.key, areaKm2: w.areaKm2, coverage: round(Math.min(1, (w.indices.length * cellKm2) / (w.areaKm2 || 1)), 2) };
    for (const key of ["precip1h", "precip24h", "precip3h", "precip48h", "snow48h"]) {
      const st = statsOver(values, key, w.indices);
      if (st) o[key] = st.mean;
    }
    return o;
  });

  const gemeinden = places.map((g) => {
    const i = state.grid ? nearestIndex(state.grid, g.lat, g.lon) : -1;
    const v = i >= 0 ? values[i] || {} : {};
    return {
      name: g.name,
      precip24h: v.precip24h ?? null, precip3h: v.precip3h ?? null, precip48h: v.precip48h ?? null,
      temp: v.temp ?? null, gust48h: v.gust48h ?? null, snow48h: v.snow48h ?? null,
      thunderstorm: g.thunderstorm ?? null,
    };
  }).sort((a, b) => a.name.localeCompare(b.name, "de"));

  const warnings = collectWarnings(state.warnings?.byGemeinde, now);
  const t = cfg.thresholds;
  const hints = [];
  for (const w of warnings) hints.push(`${w.active ? "Aktive" : "Kommende"} Warnung ${w.typeName} (${w.levelName}) für ${w.gemeinden.join(", ")} ${fmtTime(w.start)}–${fmtTime(w.end)}`);
  if (area.precip24h?.max >= t.precip24hMm) hints.push(`Starker Niederschlag letzte 24 h: bis ${area.precip24h.max} mm (bei ${area.precip24h.maxNear || "?"})`);
  if (area.precip3h?.max >= t.precip3hMm) hints.push(`Starkregen in den nächsten 3 h erwartet: bis ${area.precip3h.max} mm (bei ${area.precip3h.maxNear || "?"})`);
  if (area.precip48h?.max >= t.precip48hMm) hints.push(`Ergiebiger Niederschlag in den nächsten 48 h: bis ${area.precip48h.max} mm (bei ${area.precip48h.maxNear || "?"})`);
  const gustMax = Math.max(area.gust3h?.max ?? 0, area.gust48h?.max ?? 0);
  if (gustMax >= t.gustKmh) hints.push(`Sturmböen bis ${gustMax} km/h erwartet`);
  for (const w of waters) {
    if ((w.precip24h ?? 0) >= t.precip24hMm || (w.precip48h ?? 0) >= t.precip48hMm) {
      hints.push(`Einzugsgebiet ${w.name}: ${w.precip24h ?? "?"} mm gemessen (24 h), ${w.precip48h ?? "?"} mm erwartet (48 h)`);
    }
  }

  const sources = {};
  // Wetter: Messstationen nur, wenn eingeschaltet – damit Alter/Fehler der Stationen geprüft werden
  const srcKeys = ["warnings", "measured", "nowcast", "forecast", ...(cfg.stations?.enabled === false || !state.stations ? [] : ["stations"])];
  for (const k of srcKeys) {
    const s = state[k] || {};
    sources[k] = {
      updatedAt: s.updatedAt || null,
      // Messstationen: Alter der neuesten Messung (nicht des Abrufs); ohne Messzeit = unbekannt
      ageMinutes: k === "stations" ? ageMinutes(s.measuredAt || null, now) : ageMinutes(s.updatedAt, now),
      ...(k === "stations" ? { measuredAt: s.measuredAt || null } : {}),
      referenceTime: s.referenceTime || null,
      until: s.until || null,
      error: s.error || null,
      // Wetter: Anbieter je Aufgabe (providers/); modelOnly = „gemessen“ ist Modellwert (z. B. Open-Meteo)
      provider: k === "stations" ? (cfg.providers?.stations || []).map((n) => providerLabel(cfg, n)).join(", ") : (cfg.providers?.[k] ? providerLabel(cfg, cfg.providers[k]) : null),
      ...(s.modelOnly ? { modelOnly: true } : {}),
    };
  }

  if (ncFallback && sources.nowcast) sources.nowcast.fallback = "Prognose (NWP)";

  // Wetter an den Einsatzstellen (aktive Einsätze mit Koordinaten)
  const incidents = incidentWeather(state.incidents || [], { grid: state.grid, values, places, now });
  const t0 = cfg.thresholds;
  for (const inc of incidents) {
    // aktive Warnung zuerst, sonst die nächste kommende (Lageanalyse nutzt nur die Hinweise)
    const w = inc.warnings.find((x) => x.active) || inc.warnings.find((x) => !x.active);
    const x = inc.values;
    const over = (x.precip3h ?? 0) >= t0.precip3hMm || (x.precip48h ?? 0) >= t0.precip48hMm || Math.max(x.gust3h ?? 0, x.gust48h ?? 0) >= t0.gustKmh;
    if (w || over) {
      const wt = w ? (w.active ? `Warnung ${w.typeName} ${w.levelName}` : `kommende Warnung ${w.typeName} ${w.levelName} ab ${fmtTime(w.start)}`) : "";
      hints.push(`Einsatzstelle ${inc.humanId || inc.title}${inc.ort ? ` (${inc.ort})` : ""}: ` +
        [wt, over ? "Schwellwert überschritten (Niederschlag/Böen)" : ""].filter(Boolean).join(", "));
    }
  }

  const summary = {
    generatedAt: new Date(now).toISOString(),
    attribution: cfg.attribution,
    areaName: cfg.area.name || "", // Wetter: Gebietsbezeichnung aus dem Admin-Panel
    bbox: cfg.area.bbox,
    ...(cfg.scoped ? {scoped:true} : {}),
    sources,
    nowcastFallback: ncFallback, // true = „nächste 3 h“ aus der Prognose (Nowcast ausgefallen)
    warnings: warnings.map((w) => ({
      typeName: w.typeName, levelName: w.levelName, level: w.level, active: w.active,
      start: w.start, end: w.end, gemeinden: w.gemeinden, text: w.text, impacts: w.impacts, recommendations: w.recommendations,
    })),
    area,
    blocks: state.forecast?.blocks || [],
    gemeinden,
    waters,
    incidents,

    // Wetter: Messstationen (TAWES), echte Messwerte
    stations: cfg.stations?.enabled === false ? [] : (state.stations?.items || []).map((x) => ({
      name: x.name, altitude: x.altitude, time: x.time, values: x.values, precip1h: x.precip1h, precipHistory: x.precipHistory,
      source: x.source || null, extra: x.extra || [], // Wetter: Quelle (TAWES, Land Kärnten …) und Zusatzwerte
    })),
    floodHint: cfg.ai?.floodHint || "",
    stationsHistoryHours: cfg.stations?.historyHours ?? null,
    hints,
  };
  summary.text = summaryText(summary);
  return summary;
}

const v = (x, unit) => (x === null || x === undefined ? "–" : `${x} ${unit}`);

/** Fließtext für das Sprachmodell (kompakt, mit Stand und Quelle). */
export function summaryText(s) {
  const lines = [];
  const src = s.sources;
  lines.push(`WETTERLAGE (${s.attribution}; erstellt ${fmtTime(s.generatedAt)})`);
  lines.push(`Stand: Warnungen ${fmtTime(src.warnings.updatedAt)}, gemessen ${fmtTime(src.measured.until || src.measured.updatedAt)}, Nowcast ${fmtTime(src.nowcast.referenceTime)}, Prognose ${fmtTime(src.forecast.referenceTime)}`);
  // Wetter: Anbieter je Aufgabe, damit die KI Herkunft und Art der Werte kennt
  const prov = ["warnings", "measured", "nowcast", "forecast", "stations"].filter((k) => src[k]?.provider).map((k) => `${{ warnings: "Warnungen", measured: "gemessen", nowcast: "Nowcast", forecast: "Prognose", stations: "Stationen" }[k]} ${src[k].provider}`);
  if (prov.length) lines.push(`Anbieter: ${prov.join(", ")}`);
  const stale = Object.entries(src).filter(([, x]) => x.ageMinutes === null || x.ageMinutes > 180).map(([k]) => k);
  if (stale.length) lines.push(`ACHTUNG: veraltete oder fehlende Daten: ${stale.join(", ")} – Werte nur eingeschränkt aktuell.`);
  const failed = Object.entries(src).filter(([, x]) => x.error).map(([k, x]) => `${k} (${x.error})`);
  if (failed.length) lines.push(`ACHTUNG: letzter Abruf fehlgeschlagen: ${failed.join("; ")} – angezeigt wird der letzte erfolgreiche Stand.`);

  if (s.warnings.length) {
    lines.push("Wetterwarnungen:");
    for (const w of s.warnings) {
      lines.push(`- ${w.active ? "AKTIV" : "kommend"}: ${w.typeName}, Stufe ${w.levelName}, ${fmtTime(w.start)}–${fmtTime(w.end)}, Gemeinden: ${w.gemeinden.join(", ")}${w.text ? ` – ${w.text}` : ""}`);
    }
  } else {
    lines.push(`Wetterwarnungen: keine aktiven oder kommenden Warnungen im Gebiet ${s.areaName || "(Bezirk)"}.${s.scoped ? " Fehlende Daten sind keine Entwarnung." : ""}`);
  }

  if (s.incidents?.length) {
    // Wetter: steht weit oben, damit es beim Kürzen für die KI erhalten bleibt
    lines.push("Wetter an den Einsatzstellen (aktive Einsätze; Temperatur / Wind; Niederschlag 24 h gemessen / 3 h Nowcast / 48 h Prognose; Böen 3 h / 48 h):");
    for (const i of s.incidents) {
      const x = i.values;
      const warn = i.warnings.length ? i.warnings.map((w) => `${w.active ? "AKTIV" : "kommend"} ${w.typeName} ${w.levelName}`).join(", ") : "keine Warnung";
      lines.push(`- ${[i.humanId, i.title].filter(Boolean).join(" ")}${i.ort ? ` (${i.ort})` : ""}${i.gemeinde ? `, Gemeinde ${i.gemeinde}` : ""}: ${warn}; ` +
        (i.inside ? `${v(x.temp, "°C")} / ${v(x.wind, "km/h")}; ${v(x.precip24h, "mm")} / ${v(x.precip3h, "mm")} / ${v(x.precip48h, "mm")}; Böen ${v(x.gust3h, "km/h")} / ${v(x.gust48h, "km/h")}` : "außerhalb des Wetter-Rasters"));
    }
  }

  const a = s.area;
  const pair = (k, unit) => (a[k] ? `Mittel ${v(a[k].mean, unit)}, max ${v(a[k].max, unit)}${a[k].maxNear ? ` (bei ${a[k].maxNear})` : ""}` : "–");
  lines.push(`Gebiet ${s.areaName || "(Bezirk)"} (${s.scoped ? "Raster ausschließlich im KI-Bereich" : "Raster über das Gebiet samt Rand"}):`);
  lines.push(`- Niederschlag letzte 24 h (${src.measured?.modelOnly ? "Modellwert, NICHT gemessen" : "gemessen"}): ${pair("precip24h", "mm")}`);
  lines.push(`- Niederschlag nächste 3 h (${s.nowcastFallback ? "ERSATZ aus Prognose NWP – Nowcast derzeit nicht verfügbar, gröber" : "Nowcast"}): ${pair("precip3h", "mm")}`);
  lines.push(`- Niederschlag nächste 48 h (Prognose): ${pair("precip48h", "mm")}`);
  lines.push(`- Schneefall nächste 48 h (Wasserwert): ${pair("snow48h", "mm")}; Schneefallgrenze min.: ${a.snowLimitMin48h ? v(a.snowLimitMin48h.mean, "m") : "–"}`);
  lines.push(`- Temperatur aktuell: ${pair("temp", "°C")}; nächste 48 h: ${a.tempMin48h ? v(a.tempMin48h.mean, "°C") : "–"} bis ${a.tempMax48h ? v(a.tempMax48h.mean, "°C") : "–"}`);
  lines.push(`- Böen: nächste 3 h max ${a.gust3h ? v(a.gust3h.max, "km/h") : "–"}, nächste 48 h max ${a.gust48h ? v(a.gust48h.max, "km/h") : "–"}`);

  const stStale = !src.stations || src.stations.ageMinutes === null || src.stations.ageMinutes > 60;
  if (s.stations?.length && !stStale) {
    lines.push(`Messstationen (gemessen, Quelle ${src.stations?.provider || "?"}; Temperatur; Wind / Spitze; Niederschlag 1 h / ${s.stationsHistoryHours || "?"} h; Schneehöhe; weitere):`);
    for (const st of s.stations) {
      const x = st.values || {};
      const age = ageMinutes(st.time, s.generatedAt);
      if (age === null || age > 60) { // Station meldet nicht mehr: alten Wert nicht als aktuell ausgeben
        lines.push(`- ${st.name}: keine aktuelle Messung (letzte ${fmtTime(st.time)})`);
        continue;
      }
      lines.push(`- ${st.name}${st.altitude != null ? ` (${st.altitude} m)` : ""}, ${fmtTime(st.time)}: ${v(x.temp, "°C")}; ${v(x.wind, "km/h")} / ${v(x.gust, "km/h")}; ` +
        `${v(st.precip1h, "mm")} / ${v(st.precipHistory, "mm")}; ${v(x.snowDepth, "cm")}` +
        (st.extra?.length ? `; ${st.extra.map((e) => `${e.label} ${v(e.value, e.unit)}`).join(", ")}` : ""));
    }
  } else if (s.stations?.length) {
    // alter Stand (Abruf fehlgeschlagen o. Ä.): keine Werte als aktuelle Messung ausgeben
    lines.push(`Messstationen: keine aktuellen Messwerte (letzter Abruf ${fmtTime(src.stations?.updatedAt)}).`);
  }
  if (s.blocks.length) {
    lines.push("Prognose-Verlauf (Gebietsmittel / Maximum Niederschlag, Böen max):");
    for (const b of s.blocks) lines.push(`- ${fmtTime(b.from)}–${fmtTime(b.to)}: ${v(b.precipMean, "mm")} / ${v(b.precipMax, "mm")}, Böen ${v(b.gustMax, "km/h")}`);
  }
  if (s.gemeinden.length) {
    lines.push("Je Gemeinde (Niederschlag 24 h gemessen / 3 h Nowcast / 48 h Prognose; Temperatur; Böen 48 h):");
    for (const g of s.gemeinden) lines.push(`- ${g.name}: ${v(g.precip24h, "mm")} / ${v(g.precip3h, "mm")} / ${v(g.precip48h, "mm")}; ${v(g.temp, "°C")}; ${v(g.gust48h, "km/h")}${g.thunderstorm ? `; Gewitter-Intensität ${g.thunderstorm}` : ""}`);
  }
  if (s.waters.length) {
    lines.push("Gebietsniederschlag je Gewässer-Einzugsgebiet (Mittel; 24 h gemessen / 3 h Nowcast / 48 h Prognose; Abdeckung durch das Raster):");
    for (const w of s.waters.slice(0, 40)) lines.push(`- ${w.name} (${w.areaKm2} km², Abdeckung ${Math.round((w.coverage || 0) * 100)} %): ${v(w.precip24h, "mm")} / ${v(w.precip3h, "mm")} / ${v(w.precip48h, "mm")}`);
  }
  if (s.hints.length) {
    lines.push("Hinweise:");
    for (const h of s.hints) lines.push(`- ${h}`);
  }
  lines.push(`Hinweis: Gebietsniederschlag ist KEINE Pegel- oder Abflussprognose.${s.floodHint ? ` ${s.floodHint}` : ""}`);
  return lines.join("\n");
}
