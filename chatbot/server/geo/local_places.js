// chatbot/server/geo/local_places.js
// Eigene PostGIS-Tabelle für Orte/Adressen, die über die Websuche gefunden und vom
// Benutzer als hilfreich bestätigt wurden.
//
// Schema einfo_local ist bewusst GETRENNT vom Schema einfo / den planet_osm_*-Tabellen:
//   - 03_import_osm2pgsql.sh --reimport löscht planet_osm_* (CASCADE -> Views in einfo)
//   - 06_create_views.sql erstellt nur Views in einfo neu
//   -> einfo_local.web_places bleibt bei jedem OSM-Neuimport erhalten.

import { CONFIG } from "../config.js";
import { logDebug, logError, logInfo } from "../logger.js";
import { getGeoPool, resetLocalPlacesCache } from "./postgis_geo.js";
import { getWebConfig } from "../web/web_config.js";

export const LOCAL_PLACES_TABLE = "einfo_local.web_places";

const DDL = `
  CREATE SCHEMA IF NOT EXISTS einfo_local;
  CREATE TABLE IF NOT EXISTS einfo_local.web_places (
    id            BIGSERIAL PRIMARY KEY,
    name          TEXT,
    category_norm TEXT NOT NULL DEFAULT 'web:address',
    street        TEXT NOT NULL,
    housenumber   TEXT,
    postcode      TEXT,
    city          TEXT,
    address_full  TEXT,
    municipality  TEXT,
    lat           DOUBLE PRECISION NOT NULL,
    lon           DOUBLE PRECISION NOT NULL,
    geom          geometry(Point, 4326) NOT NULL,
    geocoder      TEXT,
    source_url    TEXT,
    source_title  TEXT,
    confirmed_by  TEXT,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
  );
  CREATE UNIQUE INDEX IF NOT EXISTS web_places_uniq
    ON einfo_local.web_places (lower(street), lower(coalesce(housenumber,'')), coalesce(postcode,''), lower(coalesce(name,'')));
  CREATE INDEX IF NOT EXISTS web_places_geom_gix ON einfo_local.web_places USING GIST (geom);
`;

let schemaReady = false;

async function ensureSchema(p) {
  if (schemaReady) return true;
  try {
    await p.query(DDL);
    schemaReady = true;
    resetLocalPlacesCache();
    return true;
  } catch (err) {
    logError("PostGIS: einfo_local.web_places konnte nicht angelegt werden", { error: String(err) });
    return false;
  }
}

// ------------------------------------------------------------
// Adressen aus Text erkennen (österreichisches Format)
// "Hauptstraße 12, 9560 Feldkirchen" / "10.-Oktober-Straße 3a 9560 Feldkirchen in Kärnten"
// ------------------------------------------------------------
// Straße entweder als EIN Wort ("Bahnhofstraße", "10.-Oktober-Straße")
// oder als 1-2 Wörter + eigenes Straßenwort ("Villacher Straße", "St. Veiter Straße").
const STREET_SUFFIX = "(?:straße|strasse|str\\.|gasse|weg|platz|allee|ring|zeile|ufer|steig|promenade|siedlung|park|markt)";
const ADDRESS_RE = new RegExp(
  "((?:(?:St|Dr|Ing|Prof|Hl)\\.\\s*)?[A-ZÄÖÜ][\\wäöüßÄÖÜ\\-]*\\s+" + STREET_SUFFIX + "|[A-ZÄÖÜ0-9][\\wäöüßÄÖÜ.\\-]*?" + STREET_SUFFIX + ")" +
  "\\s+(\\d{1,4}[a-zA-Z]?)(?:\\s*[\\/-]\\s*\\d+[a-zA-Z]?)?" +
  "\\s*,?\\s*(?:A-)?(\\d{4})\\s+([A-ZÄÖÜ][\\wäöüßÄÖÜ.\\- ]{1,40}?)(?=[,.;:|()\\n]|\\s{2}|\\s+(?:Tel|Telefon|E-Mail|Fax|www)|$)",
  "gi"
);

export function extractAddressCandidates(text, { maxResults = 15 } = {}) {
  const out = [];
  const seen = new Set();
  const src = String(text || "");
  let m;
  ADDRESS_RE.lastIndex = 0;
  while ((m = ADDRESS_RE.exec(src)) && out.length < maxResults) {
    const street = m[1].trim().replace(/\s+/g, " ");
    const housenumber = m[2].trim();
    const postcode = m[3];
    const city = m[4].trim().replace(/\s+/g, " ");
    const key = `${street}|${housenumber}|${postcode}`.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const start = Math.max(0, m.index - 150);
    out.push({
      street, housenumber, postcode, city,
      snippet: src.slice(start, m.index + m[0].length + 50)
    });
  }
  return out;
}

// ------------------------------------------------------------
// Namen zu Adressen per LLM bestimmen (optional, robust gegen Fehler)
// ------------------------------------------------------------
async function nameAddressesWithLLM(candidates, model) {
  if (!candidates.length || !model) return candidates;
  const list = candidates.map((c, i) => `${i}: ${c.street} ${c.housenumber}, ${c.postcode} ${c.city}\n   Text: ${c.snippet.replace(/\s+/g, " ")}`).join("\n");
  const body = {
    model,
    stream: false,
    format: {
      type: "object",
      properties: {
        items: {
          type: "array",
          items: {
            type: "object",
            properties: { index: { type: "integer" }, name: { type: "string" } },
            required: ["index", "name"]
          }
        }
      },
      required: ["items"]
    },
    options: { temperature: 0, num_ctx: 4096, num_predict: 600 },
    messages: [
      {
        role: "system",
        content: "Ordne jeder Adresse den Namen der Firma, Behörde oder Einrichtung zu, die im Text dazu genannt wird. " +
          "Wenn kein Name eindeutig erkennbar ist, gib einen leeren String zurück. Keine Privatpersonen."
      },
      { role: "user", content: list }
    ]
  };
  try {
    const res = await fetch(`${CONFIG.llmBaseUrl}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(120000)
    });
    if (!res.ok) return candidates;
    const data = await res.json();
    const parsed = JSON.parse(data?.message?.content || "{}");
    for (const item of parsed.items || []) {
      const c = candidates[item.index];
      if (c && typeof item.name === "string" && item.name.trim().length >= 3) {
        c.name = item.name.trim().slice(0, 120);
      }
    }
  } catch (err) {
    logDebug("LocalPlaces: Namenszuordnung per LLM fehlgeschlagen", { error: String(err) });
  }
  return candidates;
}

// ------------------------------------------------------------
// Geocoding: zuerst gegen OSM-Adressen (offline), dann Nominatim (online)
// ------------------------------------------------------------
async function geocodeFromOsm(p, c) {
  try {
    const res = await p.query(
      `SELECT lat, lon, municipality FROM einfo.addr_src
        WHERE street ILIKE $1 AND housenumber ILIKE $2 AND (postcode = $3 OR postcode IS NULL)
        LIMIT 1`,
      [c.street, c.housenumber, c.postcode]
    );
    if (res.rows[0]) {
      return { lat: Number(res.rows[0].lat), lon: Number(res.rows[0].lon), municipality: res.rows[0].municipality, geocoder: "osm" };
    }
  } catch (err) {
    logDebug("LocalPlaces: OSM-Geocoding nicht möglich", { error: String(err) });
  }
  return null;
}

let lastNominatimAt = 0;
async function geocodeFromNominatim(c, geoCfg) {
  if (!geoCfg?.nominatimEnabled) return null;
  // Nutzungsbedingungen Nominatim: max. 1 Anfrage pro Sekunde
  const wait = 1100 - (Date.now() - lastNominatimAt);
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastNominatimAt = Date.now();

  const params = new URLSearchParams({
    street: `${c.housenumber} ${c.street}`,
    postalcode: c.postcode,
    city: c.city,
    countrycodes: geoCfg.countryCodes || "at",
    format: "jsonv2",
    limit: "1"
  });
  try {
    const res = await fetch(`${geoCfg.nominatimUrl}?${params}`, {
      headers: { "User-Agent": geoCfg.userAgent, "Accept-Language": "de" },
      signal: AbortSignal.timeout(8000)
    });
    if (!res.ok) return null;
    const arr = await res.json();
    if (Array.isArray(arr) && arr[0]) {
      return { lat: Number(arr[0].lat), lon: Number(arr[0].lon), municipality: null, geocoder: "nominatim" };
    }
  } catch (err) {
    logDebug("LocalPlaces: Nominatim nicht erreichbar", { error: String(err) });
  }
  return null;
}

/**
 * Speichert Adressen aus bestätigten Webergebnissen in einfo_local.web_places.
 * @param {Array<{content:string,url:string,title:string}>} results
 * @param {object} meta - { confirmedBy, model }
 * @returns {Promise<{saved:number, skipped:number}>}
 */
export async function saveAddressesFromWebResults(results, { confirmedBy = "unknown", model = null } = {}) {
  const p = getGeoPool();
  if (!p) return { saved: 0, skipped: 0, reason: "postgis_not_configured" };
  if (!(await ensureSchema(p))) return { saved: 0, skipped: 0, reason: "schema_failed" };

  const geoCfg = getWebConfig().geocoding;
  let saved = 0;
  let skipped = 0;

  for (const r of results) {
    let candidates = extractAddressCandidates(r.content);
    if (!candidates.length) continue;
    candidates = await nameAddressesWithLLM(candidates, model);

    for (const c of candidates) {
      const geo = (await geocodeFromOsm(p, c)) || (await geocodeFromNominatim(c, geoCfg));
      if (!geo || !Number.isFinite(geo.lat) || !Number.isFinite(geo.lon)) {
        skipped++;
        continue;
      }
      const addressFull = `${c.street} ${c.housenumber}, ${c.postcode} ${c.city}`;
      try {
        await p.query(
          `INSERT INTO einfo_local.web_places
             (name, street, housenumber, postcode, city, address_full, municipality,
              lat, lon, geom, geocoder, source_url, source_title, confirmed_by)
           VALUES ($1,$2,$3,$4,$5,$6,
                   COALESCE($7, (SELECT m.name FROM einfo.municipalities m
                                  WHERE ST_Contains(m.geom, ST_SetSRID(ST_MakePoint($9,$8),4326)) LIMIT 1), $5),
                   $8,$9, ST_SetSRID(ST_MakePoint($9,$8),4326), $10,$11,$12,$13)
           ON CONFLICT (lower(street), lower(coalesce(housenumber,'')), coalesce(postcode,''), lower(coalesce(name,'')))
           DO UPDATE SET source_url = EXCLUDED.source_url, source_title = EXCLUDED.source_title, updated_at = now()`,
          [c.name || null, c.street, c.housenumber, c.postcode, c.city, addressFull, geo.municipality,
           geo.lat, geo.lon, geo.geocoder, r.url, r.title, confirmedBy]
        );
        saved++;
      } catch (err) {
        // einfo.municipalities fehlt evtl. -> ohne Gemeinde-Zuordnung erneut versuchen
        try {
          await p.query(
            `INSERT INTO einfo_local.web_places
               (name, street, housenumber, postcode, city, address_full, municipality,
                lat, lon, geom, geocoder, source_url, source_title, confirmed_by)
             VALUES ($1,$2,$3,$4,$5,$6,COALESCE($7,$5),$8,$9, ST_SetSRID(ST_MakePoint($9,$8),4326), $10,$11,$12,$13)
             ON CONFLICT DO NOTHING`,
            [c.name || null, c.street, c.housenumber, c.postcode, c.city, addressFull, geo.municipality,
             geo.lat, geo.lon, geo.geocoder, r.url, r.title, confirmedBy]
          );
          saved++;
        } catch (err2) {
          logError("LocalPlaces: Speichern fehlgeschlagen", { address: addressFull, error: String(err2) });
          skipped++;
        }
      }
    }
  }

  if (saved) logInfo("LocalPlaces: Web-Adressen gespeichert", { saved, skipped });
  return { saved, skipped };
}
