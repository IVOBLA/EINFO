// chatbot/server/geo/postgis_geo.js
// PostGIS-Client für Live-Geo-Abfragen aus OSM-Daten
// Verwendet die Views aus feldkirchen-adressen/postgis_pipeline/06_create_views.sql

import pg from "pg";
import fs from "fs";
import fsPromises from "fs/promises";
import path from "path";
import crypto from "crypto";
import { fileURLToPath } from "url";
import { logDebug, logError, logInfo } from "../logger.js";

const { Pool } = pg;
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// ============================================================
// Connection Pool (Singleton) + Config-File-Sharing
// ============================================================

let pool = null;
let connectionChecked = false;
let connectionAvailable = false;
let lastConfigFingerprint = "";
let lastConfigMtime = 0;
let cachedFileConfig = null;

// TTL/Retry availability state (Task 8)
let lastCheckAt = 0;       // ms epoch of last availability check
let lastOkAt = 0;          // ms epoch of last successful check
let lastErrAt = 0;         // ms epoch of last failed check
let lastError = "";        // last error message (truncated)
let inFlightCheckPromise = null; // concurrency guard

// ============================================================
// In-memory keyword cache (populated async from DB)
// Keywords are stored in einfo_chatbot_config table, not in postgis.json.
// The synchronous getters (getGeoKeywords / getCriticalInfraCategoryNorms)
// return cached values; the cache is refreshed whenever the pool is (re-)created.
// ============================================================
const KEYWORDS_TABLE = "einfo_chatbot_config";
let cachedGeoKeywords = null;        // string[]|null
let cachedCategoryNorms = null;      // string[]|null
let keywordsCachePopulated = false;  // true after first successful DB read
let keywordsRefreshInFlight = false; // concurrency guard

/**
 * Lädt PostGIS-Config aus server/data/conf/postgis.json (gleiche Datei wie Admin-Panel).
 * Robust gegenüber unterschiedlichen cwd.
 * @returns {object|null} Config-Objekt oder null
 */
function loadPostgisConfig() {
  const candidates = [
    path.join(process.cwd(), "server/data/conf/postgis.json"),
    path.join(process.cwd(), "data/conf/postgis.json"),
    path.join(__dirname, "../../../server/data/conf/postgis.json"),
  ];

  if (process.env.EINFO_DATA_DIR) {
    candidates.push(path.join(process.env.EINFO_DATA_DIR, "conf/postgis.json"));
  }

  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) {
        const raw = fs.readFileSync(candidate, "utf8");
        const parsed = JSON.parse(raw);
        const stat = fs.statSync(candidate);
        const fingerprint = crypto.createHash("md5").update(raw).digest("hex");
        return { config: parsed, fingerprint, mtime: stat.mtimeMs, filePath: candidate };
      }
    } catch {
      // skip invalid file, try next
    }
  }
  return null;
}

/**
 * Ermittelt die Logging-Config aus postgis.json.
 * @returns {object} Logging-relevante Flags
 */
function getLoggingConfig() {
  const result = loadPostgisConfig();
  if (!result) return { logSql: false, logResponse: false, logErrors: true, persistLogs: false, maskSensitive: true };
  const c = result.config;
  return {
    logSql: !!c.logSql,
    logResponse: !!c.logResponse,
    logErrors: c.logErrors !== false,
    persistLogs: !!c.persistLogs,
    maskSensitive: c.maskSensitive !== false,
  };
}

// ============================================================
// Chatbot JSONL Logging (compatible with Admin postgisLogger)
// ============================================================

let logFilePath = "";

function resolveLogFilePath() {
  if (logFilePath) return logFilePath;
  // __dirname-based path is the only one guaranteed to resolve correctly
  // regardless of process.cwd() (chatbot runs with cwd=chatbot/server).
  const candidates = [
    path.join(__dirname, "../../../server/logs/postgis.log"),
    path.join(process.cwd(), "server/logs/postgis.log"),
    path.join(process.cwd(), "logs/postgis.log"),
  ];
  // Use first candidate whose parent directory already exists
  for (const candidate of candidates) {
    try {
      const dir = path.dirname(candidate);
      if (fs.existsSync(dir)) {
        logFilePath = candidate;
        return logFilePath;
      }
    } catch { /* skip */ }
  }
  // Default: __dirname-based (will mkdir on write)
  logFilePath = candidates[0];
  return logFilePath;
}

function maskSensitiveValue(value, config) {
  if (!config?.maskSensitive) return value;
  if (typeof value !== "string") return value;
  return value
    .replace(/password\s*=\s*'[^']*'/gi, "password='***'")
    .replace(/password\s*=\s*[^\s;]+/gi, "password=***");
}

const SENSITIVE_PARAM_KEYS = /password|token|secret|auth|key/i;
const MAX_PARAMS = 20;
const MAX_PARAM_STRING_LEN = 200;

/**
 * Truncates and masks query params for safe logging.
 * Returns a plain Array (not a JSON string).
 */
function sanitizeParams(params, config) {
  if (!Array.isArray(params) || params.length === 0) return [];
  const truncated = params.slice(0, MAX_PARAMS);
  return truncated.map((val, idx) => {
    // Mask if it looks like a sensitive value
    if (config?.maskSensitive && typeof val === "string" && SENSITIVE_PARAM_KEYS.test(val)) {
      return "***";
    }
    if (typeof val === "string" && val.length > MAX_PARAM_STRING_LEN) {
      return val.slice(0, MAX_PARAM_STRING_LEN) + "...";
    }
    if (Array.isArray(val)) {
      const arrStr = JSON.stringify(val);
      return arrStr.length > MAX_PARAM_STRING_LEN ? arrStr.slice(0, MAX_PARAM_STRING_LEN) + "..." : val;
    }
    return val;
  });
}

/**
 * Creates a structured responsePreview from query result rows.
 * Returns Array or Object (not a JSON string).
 */
function buildResponsePreview(rows, maxRows = 3) {
  if (!Array.isArray(rows)) return null;
  if (rows.length === 0) return [];
  return rows.slice(0, maxRows);
}

/**
 * Loggt eine PostGIS-Query aus dem Chatbot (JSONL, kompatibel mit Admin-Logs).
 */
async function logChatbotQuery({ sql, params, durationMs, rowCount, success, error, rows, action }) {
  const config = getLoggingConfig();

  // Derive action from SQL if not explicitly provided
  let resolvedAction = action || "chatbot_query";
  if (!action && sql) {
    const sqlLower = sql.toLowerCase();
    if (sqlLower.includes("count(") || sqlLower.includes("count (")) resolvedAction = "count_buildings";
    else if (sqlLower.includes("poi_src")) resolvedAction = "poi_search";
    else if (sqlLower.includes("provider_src")) resolvedAction = "provider_search";
    else if (sqlLower.includes("municipalities")) resolvedAction = "municipality_lookup";
    else if (sqlLower.includes("building_src")) resolvedAction = "building_query";
  }

  const entry = {
    ts: new Date().toISOString(),
    source: "chatbot",
    kind: "query",
    action: resolvedAction,
    ok: !!success,
    ms: durationMs ?? null,
    rowCount: rowCount ?? null,
  };

  if (config.logSql && sql) {
    entry.sql = maskSensitiveValue(sql, config);
  }

  // Always store params as structured Array (truncated/masked), independent of logSql
  if (params && params.length > 0) {
    entry.params = sanitizeParams(params, config);
  }

  if (!success && error && config.logErrors) {
    entry.error = typeof error === "string" ? error : (error.message || String(error));
    entry.error = maskSensitiveValue(entry.error, config);
  }

  if (success && config.logResponse && rows) {
    entry.responsePreview = buildResponsePreview(rows, 3);
  }

  // Persist to file if enabled
  if (config.persistLogs) {
    try {
      const filePath = resolveLogFilePath();
      const dir = path.dirname(filePath);
      await fsPromises.mkdir(dir, { recursive: true });
      await fsPromises.appendFile(filePath, JSON.stringify(entry) + "\n", "utf8");
    } catch (err) {
      // Defensive: never crash on log write failure
      logDebug("PostGIS chatbot log persist failed", { error: String(err) });
    }
  } else {
    logDebug("PostGIS chatbot query", {
      ok: entry.ok,
      ms: entry.ms,
      rowCount: entry.rowCount,
    });
  }
}

/**
 * Wrapped pool.query mit Logging.
 */
async function queryWithLogging(p, sql, params) {
  const start = Date.now();
  try {
    const res = await p.query(sql, params);
    const durationMs = Date.now() - start;
    // Log async (fire-and-forget, don't block query)
    logChatbotQuery({
      sql,
      params,
      durationMs,
      rowCount: res.rowCount ?? res.rows?.length ?? 0,
      success: true,
      rows: res.rows,
    }).catch(() => {});
    return res;
  } catch (err) {
    const durationMs = Date.now() - start;
    logChatbotQuery({
      sql,
      params,
      durationMs,
      rowCount: 0,
      success: false,
      error: err,
    }).catch(() => {});
    throw err;
  }
}

/**
 * Liest geoKeywords und criticalInfraCategoryNorms aus der DB-Tabelle
 * einfo_chatbot_config und aktualisiert den In-Memory-Cache.
 * Wird asynchron (fire-and-forget) aufgerufen – blockiert keine Anfragen.
 * @param {import('pg').Pool} p - Aktiver pg-Pool
 */
async function refreshKeywordsFromDb(p) {
  if (keywordsRefreshInFlight || !p) return;
  keywordsRefreshInFlight = true;
  try {
    // Ensure table exists (idempotent)
    await p.query(`
      CREATE TABLE IF NOT EXISTS ${KEYWORDS_TABLE} (
        key        TEXT PRIMARY KEY,
        value      JSONB NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    const res = await p.query(
      `SELECT key, value FROM ${KEYWORDS_TABLE} WHERE key IN ('geoKeywords', 'criticalInfraCategoryNorms')`
    );
    for (const row of res.rows) {
      const val = Array.isArray(row.value) ? row.value : null;
      if (row.key === "geoKeywords") cachedGeoKeywords = val;
      if (row.key === "criticalInfraCategoryNorms") cachedCategoryNorms = val;
    }
    keywordsCachePopulated = true;
    logDebug("PostGIS: Keywords aus DB geladen", {
      geoKeywords: cachedGeoKeywords?.length ?? 0,
      categoryNorms: cachedCategoryNorms?.length ?? 0,
    });
  } catch (err) {
    logDebug("PostGIS: Keywords-Cache Refresh fehlgeschlagen", { error: String(err) });
  } finally {
    keywordsRefreshInFlight = false;
  }
}

function getPool() {
  // Check if config file changed -> rebuild pool + reset connection state
  const fileResult = loadPostgisConfig();
  if (fileResult) {
    const { config, fingerprint, mtime } = fileResult;
    const configChanged = fingerprint !== lastConfigFingerprint || mtime !== lastConfigMtime;
    if (configChanged) {
      if (pool) {
        logInfo("PostGIS: Config-Datei geändert, Pool wird neu erstellt");
        pool.end().catch(() => {});
        pool = null;
      }
      // Always reset connection state when config changes — even if pool
      // was null (e.g. initial check failed before config existed)
      connectionChecked = false;
      connectionAvailable = false;
      lastConfigFingerprint = fingerprint;
      lastConfigMtime = mtime;
    }

    // Use file config if it has meaningful connection info
    if (!pool && config.host && config.database && config.user && config.password) {
      const sslConfig = config.sslMode === "require"
        ? { rejectUnauthorized: false }
        : config.sslMode === "verify-full"
          ? true
          : false;

      pool = new Pool({
        host: config.host,
        port: Number(config.port) || 5432,
        database: config.database,
        user: config.user,
        password: config.password,
        max: 5,
        ssl: sslConfig || undefined,
      });
      pool.on("error", (err) => {
        logError("PostGIS Pool-Fehler", { error: String(err) });
      });
      logDebug("PostGIS: Pool aus postgis.json erstellt", { host: config.host, database: config.database });
      cachedFileConfig = config;
      // Refresh keyword cache from DB (fire-and-forget)
      keywordsCachePopulated = false;
      refreshKeywordsFromDb(pool).catch(() => {});
      return pool;
    }
  }

  if (pool) return pool;

  // Fallback: ENV-Variablen (bisheriges Verhalten)
  const pgUrl = process.env.EINFO_PG_URL;

  if (pgUrl) {
    pool = new Pool({ connectionString: pgUrl, max: 5 });
  } else {
    const host = process.env.EINFO_DB_HOST || "localhost";
    const port = parseInt(process.env.EINFO_DB_PORT || "5432", 10);
    const database = process.env.EINFO_DB_NAME || "einfo_osm";
    const user = process.env.EINFO_DB_USER || "einfo";
    const password = process.env.EINFO_DB_PASS;

    if (!password) {
      logDebug("PostGIS: Kein postgis.json und kein EINFO_DB_PASS/EINFO_PG_URL — PostGIS deaktiviert");
      return null;
    }

    pool = new Pool({ host, port, database, user, password, max: 5 });
  }

  pool.on("error", (err) => {
    logError("PostGIS Pool-Fehler", { error: String(err) });
  });

  // Refresh keyword cache from DB (fire-and-forget)
  keywordsCachePopulated = false;
  refreshKeywordsFromDb(pool).catch(() => {});

  return pool;
}

/**
 * Performs the actual healthcheck query with timeout.
 * @param {Pool} p - The pg Pool
 * @param {number} timeoutMs - Query timeout in ms
 * @returns {Promise<boolean>}
 */
async function performHealthcheck(p, timeoutMs) {
  const now = Date.now();
  lastCheckAt = now;

  try {
    // Promise.race for timeout protection
    const result = await Promise.race([
      p.query("SELECT 1 AS ok"),
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error("Healthcheck timeout")), timeoutMs)
      ),
    ]);

    const ok = result.rows?.[0]?.ok === 1;
    if (ok) {
      connectionAvailable = true;
      connectionChecked = true;
      lastOkAt = now;
      lastError = "";
      logInfo("PostGIS: Verbindung hergestellt (availability check ok)");
      // Run SRID guardrail check (async, non-blocking)
      checkSridGuardrail(p).catch(() => {});
    } else {
      connectionAvailable = false;
      connectionChecked = true;
      lastErrAt = now;
      lastError = "SELECT 1 returned unexpected result";
    }
    return connectionAvailable;
  } catch (err) {
    const errMsg = String(err.message || err).slice(0, 200);
    logError("PostGIS: Verbindung fehlgeschlagen", { error: errMsg });
    connectionAvailable = false;
    connectionChecked = true;
    lastErrAt = now;
    lastError = errMsg;

    // Auto-recovery: on connection errors, destroy and recreate pool
    const isConnectionError = /ECONNRESET|ECONNREFUSED|connection terminated|timeout|ETIMEDOUT|EPIPE/i.test(errMsg);
    if (isConnectionError && pool) {
      logInfo("PostGIS: Pool wird nach Verbindungsfehler neu initialisiert");
      pool.end().catch(() => {});
      pool = null;
      lastConfigFingerprint = ""; // Force pool recreation on next getPool()
    }

    return false;
  }
}

/**
 * Prüft ob PostGIS verfügbar ist.
 * Implementiert TTL-basiertes Caching mit Retry nach failTtlMs.
 * Concurrency Guard: parallele Checks warten auf denselben Promise.
 */
export async function isPostgisAvailable() {
  // getPool() checks for config changes and may reset connectionChecked
  const p = getPool();
  const avConfig = getAvailabilityConfig();
  const now = Date.now();

  // If pool is null (no config), mark as unavailable
  if (!p) {
    connectionChecked = true;
    connectionAvailable = false;
    return false;
  }

  // Never checked before → check now
  if (!connectionChecked || lastCheckAt === 0) {
    return runHealthcheckGuarded(p, avConfig.queryTimeoutMs);
  }

  // Currently available: honor okTtlMs
  if (connectionAvailable) {
    if (now - lastCheckAt < avConfig.okTtlMs) {
      return true; // TTL still valid, skip DB query
    }
    // TTL expired → re-check
    return runHealthcheckGuarded(p, avConfig.queryTimeoutMs);
  }

  // Currently unavailable: honor failTtlMs (retry backoff)
  if (!connectionAvailable) {
    if (now - lastCheckAt < avConfig.failTtlMs) {
      return false; // Still within fail cooldown
    }
    // Cooldown expired → retry
    logInfo("PostGIS: availability retry nach failTtl", {
      failTtlMs: avConfig.failTtlMs,
      msSinceLastCheck: now - lastCheckAt,
    });
    return runHealthcheckGuarded(p, avConfig.queryTimeoutMs);
  }

  return connectionAvailable;
}

/**
 * Concurrency guard: prevents stampede of parallel healthchecks.
 */
async function runHealthcheckGuarded(p, timeoutMs) {
  if (inFlightCheckPromise) {
    // Another check is already running, wait for it
    return inFlightCheckPromise;
  }
  inFlightCheckPromise = performHealthcheck(p, timeoutMs).finally(() => {
    inFlightCheckPromise = null;
  });
  return inFlightCheckPromise;
}

/**
 * Setzt den Connection-Check zurück (z.B. nach Config-Änderung).
 */
export function resetConnectionCheck() {
  connectionChecked = false;
  connectionAvailable = false;
  sridChecked = false;
  lastCheckAt = 0;
  lastOkAt = 0;
  lastErrAt = 0;
  lastError = "";
  inFlightCheckPromise = null;
  // Invalidate keyword cache so next request triggers a fresh DB read
  keywordsCachePopulated = false;
  cachedGeoKeywords = null;
  cachedCategoryNorms = null;
}

/**
 * Liefert die konfigurierten Geo-Keywords aus dem DB-Cache.
 * Gibt null zurück wenn der Cache noch nicht befüllt ist (Caller verwendet dann Defaults).
 * Löst bei Bedarf eine Cache-Aktualisierung aus (fire-and-forget).
 * @returns {string[]|null}
 */
export function getGeoKeywords() {
  // Trigger cache refresh if cache not yet populated and pool available
  if (!keywordsCachePopulated) {
    const p = getPool();
    if (p) refreshKeywordsFromDb(p).catch(() => {});
  }
  return (Array.isArray(cachedGeoKeywords) && cachedGeoKeywords.length > 0)
    ? cachedGeoKeywords
    : null;
}

/**
 * Liefert die konfigurierten Critical-Infrastructure-Kategorien aus dem DB-Cache.
 * Gibt null zurück wenn der Cache noch nicht befüllt ist (Caller verwendet dann Defaults).
 * @returns {string[]|null}
 */
export function getCriticalInfraCategoryNorms() {
  if (!keywordsCachePopulated) {
    const p = getPool();
    if (p) refreshKeywordsFromDb(p).catch(() => {});
  }
  return (Array.isArray(cachedCategoryNorms) && cachedCategoryNorms.length > 0)
    ? cachedCategoryNorms
    : null;
}

/**
 * Liefert die Availability-Config aus postgis.json.
 * @returns {{ okTtlMs: number, failTtlMs: number, queryTimeoutMs: number }}
 */
function getAvailabilityConfig() {
  const result = loadPostgisConfig();
  const defaults = { okTtlMs: 300000, failTtlMs: 15000, queryTimeoutMs: 2000 };
  if (!result) return defaults;
  const av = result.config.availability;
  if (!av || typeof av !== "object") return defaults;
  return {
    okTtlMs: Math.max(1000, Number(av.okTtlMs) || defaults.okTtlMs),
    failTtlMs: Math.max(1000, Number(av.failTtlMs) || defaults.failTtlMs),
    queryTimeoutMs: Math.max(500, Number(av.queryTimeoutMs) || defaults.queryTimeoutMs),
  };
}

// ============================================================
// SRID Guardrail (one-time check)
// ============================================================

let sridChecked = false;

/**
 * Checks the SRID of einfo.building_src.geom once after connection.
 * Logs a warning if SRID != 4326 (e.g. still 3857 from old import without view transform).
 */
async function checkSridGuardrail(p) {
  if (sridChecked || !p) return;
  sridChecked = true;

  try {
    const res = await p.query(`
      SELECT ST_SRID(geom) AS srid
      FROM einfo.building_src
      LIMIT 1
    `);
    const srid = res.rows[0]?.srid;
    if (srid && srid !== 4326) {
      const warning = `SRID mismatch: einfo.building_src.geom has SRID ${srid}, expected 4326. ` +
        `BBox/radius queries may return incorrect results. ` +
        `Fix: re-run 06_create_views.sql or reimport with --latlong.`;
      logError("PostGIS SRID guardrail", { srid, expected: 4326, warning });

      // Log as a special entry visible in Admin panel
      logChatbotQuery({
        sql: "SELECT ST_SRID(geom) FROM einfo.building_src LIMIT 1",
        params: [],
        durationMs: 0,
        rowCount: 1,
        success: true,
        rows: [{ srid, expected: 4326, warning }],
        action: "srid_mismatch_warning",
      }).catch(() => {});
    } else if (srid === 4326) {
      logInfo("PostGIS SRID guardrail: OK (SRID 4326)");
    }
  } catch (err) {
    // Non-fatal: view may not exist yet
    logDebug("PostGIS SRID guardrail check failed (view may not exist)", { error: String(err) });
  }
}

// ============================================================
// Lokale Orte aus Websuche (einfo_local.web_places)
// Eigenes Schema -> bleibt bei OSM-Neuimport erhalten (siehe geo/local_places.js)
// ============================================================

/** Pool für andere Geo-Module (z.B. local_places.js). null wenn PostGIS nicht konfiguriert. */
export function getGeoPool() {
  return getPool();
}

let localPlacesState = { checkedAt: 0, available: false };
const LOCAL_PLACES_TTL_MS = 60000;

/** Cache zurücksetzen, nachdem die Tabelle angelegt wurde. */
export function resetLocalPlacesCache() {
  localPlacesState = { checkedAt: 0, available: false };
}

async function hasLocalPlaces(p) {
  const now = Date.now();
  if (now - localPlacesState.checkedAt < LOCAL_PLACES_TTL_MS) return localPlacesState.available;
  try {
    const res = await p.query("SELECT to_regclass('einfo_local.web_places') IS NOT NULL AS ok");
    localPlacesState = { checkedAt: now, available: res.rows[0]?.ok === true };
  } catch {
    localPlacesState = { checkedAt: now, available: false };
  }
  return localPlacesState.available;
}

const LOCAL_POI_SELECT = `
  SELECT -id AS osm_id, 'web'::text AS osm_type, COALESCE(name, '') AS name, category_norm,
         street, housenumber, postcode, city, address_full, municipality, geom, lat, lon,
         jsonb_build_object('source_url', source_url, 'source', 'websuche') AS tags_json
  FROM einfo_local.web_places`;

/** FROM-Quelle für POI-Abfragen: OSM-POIs, ergänzt um bestätigte Web-Orte. */
async function poiSource(p) {
  if (!(await hasLocalPlaces(p))) return "einfo.poi_src";
  return `(
    SELECT osm_id, osm_type, name, category_norm, street, housenumber, postcode, city,
           address_full, municipality, geom, lat, lon, tags_json
    FROM einfo.poi_src
    UNION ALL ${LOCAL_POI_SELECT}
  ) AS poi_all`;
}

/** FROM-Quelle für Adress-Abfragen: OSM-Adressen, ergänzt um bestätigte Web-Adressen. */
async function addrSource(p) {
  if (!(await hasLocalPlaces(p))) {
    return "(SELECT osm_id, osm_type, NULL::text AS name, street, housenumber, postcode, city, address_full, municipality, geom, lat, lon FROM einfo.addr_src) AS addr_all";
  }
  return `(
    SELECT osm_id, osm_type, NULL::text AS name, street, housenumber, postcode, city,
           address_full, municipality, geom, lat, lon
    FROM einfo.addr_src
    UNION ALL
    SELECT -id, 'web'::text, name, street, housenumber, postcode, city,
           address_full, municipality, geom, lat, lon
    FROM einfo_local.web_places
  ) AS addr_all`;
}

// ============================================================
// Helper
// ============================================================

function buildBboxCondition(paramIndex, prefix = "geom") {
  // ST_MakeEnvelope($i, $i+1, $i+2, $i+3, 4326)
  return `${prefix} && ST_MakeEnvelope($${paramIndex}, $${paramIndex + 1}, $${paramIndex + 2}, $${paramIndex + 3}, 4326)`;
}

function buildRadiusCondition(geoCol, ptParamIdx, radiusParamIdx) {
  // ST_DWithin(geom::geography, ST_SetSRID(ST_MakePoint($lon, $lat), 4326)::geography, $radiusM)
  return `ST_DWithin(${geoCol}::geography, ST_SetSRID(ST_MakePoint($${ptParamIdx}, $${ptParamIdx + 1}), 4326)::geography, $${radiusParamIdx})`;
}

function buildDistanceExpr(geoCol, ptParamIdx) {
  return `ST_Distance(${geoCol}::geography, ST_SetSRID(ST_MakePoint($${ptParamIdx}, $${ptParamIdx + 1}), 4326)::geography)`;
}

// ============================================================
// Geo-Abfragen
// ============================================================

/**
 * Nächste POIs nach Kategorie, sortiert nach Distanz.
 *
 * @param {object} params
 * @param {string[]} params.categoryNorms - z.B. ["amenity:hospital"]
 * @param {{lat:number, lon:number}} params.center
 * @param {number[]} [params.bbox] - [minLon, minLat, maxLon, maxLat]
 * @param {number} [params.limit=10]
 * @returns {Promise<Array>}
 */
export async function nearestPoi({ categoryNorms, center, bbox, limit = 10 }) {
  const p = getPool();
  if (!p) return [];

  const params = [];
  const conditions = [];

  // Category filter
  if (categoryNorms && categoryNorms.length > 0) {
    params.push(categoryNorms);
    conditions.push(`category_norm = ANY($${params.length})`);
  }

  // Center for distance
  params.push(center.lon); // $N
  const lonIdx = params.length;
  params.push(center.lat); // $N+1
  const latIdx = params.length;

  // BBox filter
  if (bbox && bbox.length === 4) {
    const bboxStart = params.length + 1;
    params.push(bbox[0], bbox[1], bbox[2], bbox[3]);
    conditions.push(buildBboxCondition(bboxStart));
  }

  const distExpr = buildDistanceExpr("geom", lonIdx);
  const whereClause = conditions.length > 0 ? "WHERE " + conditions.join(" AND ") : "";

  params.push(limit);
  const limitIdx = params.length;

  const sql = `
    SELECT
      osm_id, osm_type, name, category_norm,
      street, housenumber, postcode, city, address_full,
      municipality, lat, lon, tags_json,
      ${distExpr} AS distance_m
    FROM ${await poiSource(p)}
    ${whereClause}
    ORDER BY ${distExpr} ASC
    LIMIT $${limitIdx}
  `;

  try {
    const res = await queryWithLogging(p, sql, params);
    return res.rows.map(formatPoiRow);
  } catch (err) {
    logError("PostGIS nearestPoi Fehler", { error: String(err) });
    return [];
  }
}

/**
 * Liste POIs in bbox/radius/municipality.
 */
export async function listPoi({ categoryNorms, center, bbox, radiusM, municipalityName, limit = 50 }) {
  const p = getPool();
  if (!p) return [];

  const params = [];
  const conditions = [];

  if (categoryNorms && categoryNorms.length > 0) {
    params.push(categoryNorms);
    conditions.push(`category_norm = ANY($${params.length})`);
  }

  if (municipalityName) {
    params.push(municipalityName);
    conditions.push(`LOWER(municipality) = LOWER($${params.length})`);
  }

  // Distance center (optional, for sorting)
  let distExpr = "0";
  let lonIdx = null;
  if (center) {
    params.push(center.lon);
    lonIdx = params.length;
    params.push(center.lat);
    distExpr = buildDistanceExpr("geom", lonIdx);
  }

  if (bbox && bbox.length === 4) {
    const bboxStart = params.length + 1;
    params.push(bbox[0], bbox[1], bbox[2], bbox[3]);
    conditions.push(buildBboxCondition(bboxStart));
  }

  if (radiusM && center && lonIdx) {
    params.push(radiusM);
    conditions.push(buildRadiusCondition("geom", lonIdx, params.length));
  }

  const whereClause = conditions.length > 0 ? "WHERE " + conditions.join(" AND ") : "";

  params.push(limit);
  const limitIdx = params.length;

  const sql = `
    SELECT
      osm_id, osm_type, name, category_norm,
      street, housenumber, postcode, city, address_full,
      municipality, lat, lon, tags_json,
      ${distExpr} AS distance_m
    FROM ${await poiSource(p)}
    ${whereClause}
    ORDER BY ${center ? distExpr + " ASC" : "name ASC"}
    LIMIT $${limitIdx}
  `;

  try {
    const res = await queryWithLogging(p, sql, params);
    return res.rows.map(formatPoiRow);
  } catch (err) {
    logError("PostGIS listPoi Fehler", { error: String(err) });
    return [];
  }
}

/**
 * Adress-Suche gegen einfo.addr_src (Strasse + optional Hausnummer).
 * Quelle fuer GEO_ADDRESS im db-Modus (ersetzt den JSONL-GeoIndex).
 */
export async function findAddress({ street, housenumber, municipalityName, bbox, limit = 10 }) {
  const p = getPool();
  if (!p) return [];
  if (!street || !String(street).trim()) return [];

  const params = [];
  const conditions = [];

  params.push(`%${String(street).trim()}%`);
  conditions.push(`street ILIKE $${params.length}`);

  if (housenumber && String(housenumber).trim()) {
    params.push(String(housenumber).trim());
    conditions.push(`housenumber ILIKE $${params.length}`);
  }
  if (municipalityName) {
    params.push(municipalityName);
    conditions.push(`LOWER(municipality) = LOWER($${params.length})`);
  }
  if (bbox && bbox.length === 4) {
    const bboxStart = params.length + 1;
    params.push(bbox[0], bbox[1], bbox[2], bbox[3]);
    conditions.push(buildBboxCondition(bboxStart));
  }

  const whereClause = conditions.length ? "WHERE " + conditions.join(" AND ") : "";
  params.push(limit);
  const limitIdx = params.length;

  const sql = `
    SELECT
      osm_id, osm_type,
      name,
      CASE WHEN osm_type = 'web' THEN 'web:address' ELSE 'address' END AS category_norm,
      street, housenumber, postcode, city, address_full,
      municipality, lat, lon,
      '{}'::jsonb AS tags_json,
      NULL AS distance_m
    FROM ${await addrSource(p)}
    ${whereClause}
    ORDER BY address_full ASC
    LIMIT $${limitIdx}
  `;

  try {
    const res = await queryWithLogging(p, sql, params);
    return res.rows.map(formatPoiRow);
  } catch (err) {
    logError("PostGIS findAddress Fehler", { error: String(err) });
    return [];
  }
}

/**
 * Zählt Gebäude in bbox/radius/municipality.
 */
export async function countBuildings({ bbox, radiusM, center, municipalityName }) {
  const p = getPool();
  if (!p) return { count: 0, scope: "unknown", error: "PostGIS nicht verfügbar" };

  const params = [];
  const conditions = [];
  let scope = "global";

  if (municipalityName) {
    params.push(municipalityName);
    conditions.push(`LOWER(municipality) = LOWER($${params.length})`);
    scope = `municipality:${municipalityName}`;
  }

  if (bbox && bbox.length === 4) {
    const bboxStart = params.length + 1;
    params.push(bbox[0], bbox[1], bbox[2], bbox[3]);
    conditions.push(buildBboxCondition(bboxStart));
    scope = "bbox";
  }

  if (radiusM && center) {
    params.push(center.lon);
    const lonIdx = params.length;
    params.push(center.lat);
    params.push(radiusM);
    conditions.push(buildRadiusCondition("geom", lonIdx, params.length));
    scope = `radius:${radiusM}m`;
  }

  const whereClause = conditions.length > 0 ? "WHERE " + conditions.join(" AND ") : "";

  const sql = `SELECT count(*) AS cnt FROM einfo.building_src ${whereClause}`;

  try {
    const res = await queryWithLogging(p, sql, params);
    const count = parseInt(res.rows[0]?.cnt || "0", 10);
    return { count, scope };
  } catch (err) {
    logError("PostGIS countBuildings Fehler", { error: String(err) });
    return { count: 0, scope, error: String(err) };
  }
}

// ============================================================
// Einzugsgebiete (INSPIRE, Tabellen einfo.hydro_*; Pipeline 09–11)
// ============================================================

/**
 * Bezugspunkt für "Einzugsgebiet der <Gewässer>": Punkt kurz vor der Mündung.
 * OSM-Gewässerlinien sind per Konvention in Fließrichtung digitalisiert ->
 * Endpunkt der längsten zusammenhängenden Linie im Ausschnitt = Mündung/Ausfluss.
 * @returns {Promise<{lat:number, lon:number, name:string}|null>}
 */
export async function riverOutletPoint({ name, bbox }) {
  const p = getPool();
  if (!p || !name) return null;
  const params = [String(name).trim()];
  let bboxCond = "";
  if (bbox && bbox.length === 4) {
    params.push(bbox[0], bbox[1], bbox[2], bbox[3]);
    bboxCond = "AND ST_Intersects(ST_Transform(way, 4326), ST_MakeEnvelope($2,$3,$4,$5,4326))";
  }
  const sql = `
    WITH l AS (
      SELECT (ST_Dump(ST_LineMerge(ST_Collect(ST_Transform(way, 4326))))).geom AS g, max(name) AS name
      FROM planet_osm_line
      WHERE waterway IN ('river','stream','canal') AND name ILIKE $1 ${bboxCond}
    )
    SELECT name,
           ST_Y(ST_LineInterpolatePoint(g, 0.995)) AS lat,
           ST_X(ST_LineInterpolatePoint(g, 0.995)) AS lon
    FROM l
    ORDER BY ST_Length(g::geography) DESC
    LIMIT 1`;
  try {
    const res = await queryWithLogging(p, sql, params);
    const r = res.rows[0];
    if (!r || !Number.isFinite(Number(r.lat))) return null;
    return { lat: Number(r.lat), lon: Number(r.lon), name: r.name };
  } catch (err) {
    logDebug("PostGIS riverOutletPoint nicht möglich", { error: String(err) });
    return null;
  }
}

/**
 * Einzugsgebiet eines Gewässers an seiner Mündung (INSPIRE, HZB-Gewässerordnung).
 * Exakter Name (Groß-/Kleinschreibung egal); bei gleichnamigen Gewässern das im
 * Einsatzbereich (bbox), sonst das mit dem größten Einzugsgebiet.
 * Liefert dieselbe Struktur wie catchmentAtPoint() oder null (-> OSM-Rückfall).
 */
export async function catchmentOfWater({ name, bbox }) {
  const p = getPool();
  const n = String(name || "").trim();
  if (!p || !n) return null;
  try {
    const t = await queryWithLogging(p, "SELECT to_regclass('einfo.hydro_waters') IS NOT NULL AS ok", []);
    if (!t.rows[0]?.ok) return null;
    const b = Array.isArray(bbox) && bbox.length === 4 ? bbox : null;
    const w = await queryWithLogging(p,
      `SELECT water_key, water_name, outlet_basin_id, own_basin_count,
              catchment_basin_count, catchment_area_km2
         FROM einfo.hydro_waters
        WHERE lower(water_name) = lower($1)
        ORDER BY ${b ? "(bbox && ST_MakeEnvelope($2,$3,$4,$5,4326)) DESC," : ""} catchment_area_km2 DESC
        LIMIT 1`, b ? [n, ...b] : [n]);
    const r = w.rows[0];
    if (!r) return null;
    const own = await queryWithLogging(p,
      "SELECT area_km2, basin_name FROM einfo.hydro_basins WHERE basin_id = $1", [r.outlet_basin_id]);
    return {
      found: true,
      basinId: r.outlet_basin_id,
      waterName: r.water_name,
      basinName: own.rows[0]?.basin_name || null,
      ownAreaKm2: Number(Number(own.rows[0]?.area_km2 || 0).toFixed(2)),
      upstreamBasinCount: r.catchment_basin_count,
      catchmentAreaKm2: Number(Number(r.catchment_area_km2).toFixed(2)),
      downstreamBasinIds: [],
      topologyAvailable: true,
      byWater: true,
      watercourses: [],
    };
  } catch (err) {
    logDebug("PostGIS catchmentOfWater nicht möglich", { error: String(err) });
    return null;
  }
}

/**
 * Einzugsgebiet an einem Punkt: Teileinzugsgebiet + gesamtes oberliegendes Gebiet.
 * Nur Kennzahlen (keine Geometrie) – reicht für die KI.
 * Kein Nächster-Nachbar-Ersatz: liegt der Punkt in keinem Teilgebiet -> found=false.
 */
export async function catchmentAtPoint({ center }) {
  const p = getPool();
  if (!p) return { found: false, error: "PostGIS nicht verfügbar" };
  if (!center || !Number.isFinite(center.lon) || !Number.isFinite(center.lat)) {
    return { found: false, error: "Kein Punkt angegeben" };
  }
  try {
    const t = await queryWithLogging(p, "SELECT to_regclass('einfo.hydro_basins') IS NOT NULL AS ok", []);
    if (!t.rows[0]?.ok) return { found: false, error: "Hydro-Daten nicht geladen" };

    const b = await queryWithLogging(p, "SELECT einfo.hydro_basin_at($1,$2) AS basin_id", [center.lon, center.lat]);
    const basinId = b.rows[0]?.basin_id || null;
    if (!basinId) return { found: false, error: "Kein Teileinzugsgebiet an diesem Punkt" };

    // Gewässer-Zuordnung (INSPIRE) nur, wenn der Import die Spalte schon enthält
    const nc = await queryWithLogging(p,
      `SELECT EXISTS (SELECT 1 FROM information_schema.columns
                       WHERE table_schema = 'einfo' AND table_name = 'hydro_basins'
                         AND column_name = 'water_name') AS ok`, []);
    const nameSel = nc.rows[0]?.ok ? "water_name, basin_name" : "NULL::text AS water_name, NULL::text AS basin_name";
    const own = await queryWithLogging(p, `SELECT area_km2, ${nameSel} FROM einfo.hydro_basins WHERE basin_id = $1`, [basinId]);
    const st = await queryWithLogging(p, "SELECT basin_count, area_km2 FROM einfo.hydro_catchment_stats($1)", [basinId]);
    const down = await queryWithLogging(p, "SELECT to_basin_id FROM einfo.hydro_basin_edges WHERE from_basin_id = $1 ORDER BY 1 LIMIT 5", [basinId]);
    const edges = await queryWithLogging(p, "SELECT EXISTS (SELECT 1 FROM einfo.hydro_basin_edges) AS any", []);

    // Gewässernamen im Teilgebiet (OSM). SRID der OSM-Tabelle dynamisch (3857 oder 4326 bei --latlong).
    let waters = [];
    try {
      const w = await queryWithLogging(p,
        `SELECT DISTINCT l.name
           FROM planet_osm_line l,
                (SELECT ST_Transform(geom, Find_SRID('public','planet_osm_line','way')) AS g
                   FROM einfo.hydro_basins WHERE basin_id = $1) b
          WHERE l.waterway IN ('river','stream','canal') AND l.name IS NOT NULL
            AND ST_Intersects(l.way, b.g)
          ORDER BY 1 LIMIT 15`, [basinId]);
      waters = w.rows.map((r) => r.name);
    } catch { /* OSM-Linien nicht vorhanden -> ohne Namen */ }

    return {
      found: true,
      basinId,
      waterName: own.rows[0].water_name || null,
      basinName: own.rows[0].basin_name || null,
      ownAreaKm2: Number(Number(own.rows[0].area_km2).toFixed(2)),
      upstreamBasinCount: st.rows[0].basin_count,
      catchmentAreaKm2: Number(Number(st.rows[0].area_km2).toFixed(2)),
      downstreamBasinIds: down.rows.map((r) => r.to_basin_id),
      topologyAvailable: edges.rows[0].any === true,
      watercourses: waters,
    };
  } catch (err) {
    logError("PostGIS catchmentAtPoint Fehler", { error: String(err) });
    return { found: false, error: String(err) };
  }
}

/**
 * Sucht Provider/Ressourcen (Bagger, Busse, Baufirmen, etc.)
 */
export async function searchProviders({ queryText, providerTypes, center, bbox, radiusM, municipalityName, limit = 15 }) {
  const p = getPool();
  if (!p) return [];

  const params = [];
  const conditions = [];

  // Keyword-Match auf match_text
  if (queryText) {
    params.push(`%${queryText.toLowerCase()}%`);
    conditions.push(`match_text ILIKE $${params.length}`);
  }

  // Provider-Type filter
  if (providerTypes && providerTypes.length > 0) {
    params.push(providerTypes);
    conditions.push(`provider_type_norm = ANY($${params.length})`);
  }

  if (municipalityName) {
    params.push(municipalityName);
    conditions.push(`LOWER(municipality) = LOWER($${params.length})`);
  }

  // Distance center
  let distExpr = "0";
  let lonIdx = null;
  if (center) {
    params.push(center.lon);
    lonIdx = params.length;
    params.push(center.lat);
    distExpr = buildDistanceExpr("geom", lonIdx);
  }

  if (bbox && bbox.length === 4) {
    const bboxStart = params.length + 1;
    params.push(bbox[0], bbox[1], bbox[2], bbox[3]);
    conditions.push(buildBboxCondition(bboxStart));
  }

  if (radiusM && center && lonIdx) {
    params.push(radiusM);
    conditions.push(buildRadiusCondition("geom", lonIdx, params.length));
  }

  const whereClause = conditions.length > 0 ? "WHERE " + conditions.join(" AND ") : "";

  params.push(limit);
  const limitIdx = params.length;

  const sql = `
    SELECT
      osm_id, osm_type, name, provider_type_norm,
      street, housenumber, postcode, city, address_full,
      municipality, lat, lon, phone, website,
      ${distExpr} AS distance_m
    FROM einfo.provider_src
    ${whereClause}
    ORDER BY ${center ? distExpr + " ASC" : "name ASC"}
    LIMIT $${limitIdx}
  `;

  try {
    const res = await queryWithLogging(p, sql, params);
    return res.rows.map(formatProviderRow);
  } catch (err) {
    logError("PostGIS searchProviders Fehler", { error: String(err) });
    return [];
  }
}

/**
 * Liste Objekte in einer bestimmten Gemeinde.
 */
export async function listByMunicipality({ municipalityName, categoryNorms, limit = 50 }) {
  const p = getPool();
  if (!p) return [];

  const params = [];
  const conditions = [];

  params.push(municipalityName);
  conditions.push(`LOWER(municipality) = LOWER($${params.length})`);

  if (categoryNorms && categoryNorms.length > 0) {
    params.push(categoryNorms);
    conditions.push(`category_norm = ANY($${params.length})`);
  }

  const whereClause = "WHERE " + conditions.join(" AND ");

  params.push(limit);
  const limitIdx = params.length;

  const sql = `
    SELECT
      osm_id, osm_type, name, category_norm,
      street, housenumber, postcode, city, address_full,
      municipality, lat, lon, tags_json,
      0 AS distance_m
    FROM einfo.poi_src
    ${whereClause}
    ORDER BY name ASC
    LIMIT $${limitIdx}
  `;

  try {
    const res = await queryWithLogging(p, sql, params);
    return res.rows.map(formatPoiRow);
  } catch (err) {
    logError("PostGIS listByMunicipality Fehler", { error: String(err) });
    return [];
  }
}

/**
 * Gibt eine Liste aller Gemeindenamen zurück.
 */
export async function listMunicipalities() {
  const p = getPool();
  if (!p) return [];

  try {
    const res = await queryWithLogging(p, "SELECT name FROM einfo.municipalities ORDER BY name");
    return res.rows.map(r => r.name);
  } catch (err) {
    logError("PostGIS listMunicipalities Fehler", { error: String(err) });
    return [];
  }
}

/**
 * Sucht Gemeinde nach Name (ILIKE) und gibt Polygon-BBox zurück.
 */
export async function findMunicipality(name) {
  const p = getPool();
  if (!p) return null;

  try {
    const res = await queryWithLogging(p, `
      SELECT name,
        ST_XMin(geom) AS min_lon, ST_YMin(geom) AS min_lat,
        ST_XMax(geom) AS max_lon, ST_YMax(geom) AS max_lat,
        ST_Y(ST_Centroid(geom)) AS center_lat,
        ST_X(ST_Centroid(geom)) AS center_lon
      FROM einfo.municipalities
      WHERE LOWER(name) = LOWER($1)
      LIMIT 1
    `, [name]);

    if (res.rows.length === 0) return null;

    const row = res.rows[0];
    return {
      name: row.name,
      bbox: [parseFloat(row.min_lon), parseFloat(row.min_lat), parseFloat(row.max_lon), parseFloat(row.max_lat)],
      center: { lat: parseFloat(row.center_lat), lon: parseFloat(row.center_lon) },
    };
  } catch (err) {
    logError("PostGIS findMunicipality Fehler", { error: String(err) });
    return null;
  }
}

// ============================================================
// Row Formatters
// ============================================================

function formatPoiRow(row) {
  return {
    osm_id: row.osm_id,
    osm_type: row.osm_type,
    name: row.name || null,
    category_norm: row.category_norm || null,
    address_full: row.address_full || null,
    street: row.street || null,
    housenumber: row.housenumber || null,
    postcode: row.postcode || null,
    city: row.city || null,
    municipality: row.municipality || null,
    lat: parseFloat(row.lat),
    lon: parseFloat(row.lon),
    distance_m: row.distance_m != null ? Math.round(parseFloat(row.distance_m)) : null,
    tags_json: row.tags_json || {},
  };
}

function formatProviderRow(row) {
  return {
    osm_id: row.osm_id,
    osm_type: row.osm_type,
    name: row.name || null,
    provider_type_norm: row.provider_type_norm || "unknown",
    address_full: row.address_full || null,
    municipality: row.municipality || null,
    lat: parseFloat(row.lat),
    lon: parseFloat(row.lon),
    distance_m: row.distance_m != null ? Math.round(parseFloat(row.distance_m)) : null,
    phone: row.phone || null,
    website: row.website || null,
  };
}

/**
 * Fährt den Pool herunter (für graceful shutdown).
 */
export async function shutdownPool() {
  if (pool) {
    await pool.end();
    pool = null;
    connectionChecked = false;
    connectionAvailable = false;
    lastCheckAt = 0;
    lastOkAt = 0;
    lastErrAt = 0;
    lastError = "";
    inFlightCheckPromise = null;
    logInfo("PostGIS: Pool heruntergefahren");
  }
}
