/**
 * PostGIS Keywords Store
 *
 * Speichert geoKeywords und criticalInfraCategoryNorms in einer dedizierten
 * Tabelle der PostGIS-Datenbank (einfo_chatbot_config).
 * Die Tabelle wird beim ersten Zugriff automatisch angelegt.
 *
 * Tabellenschema:
 *   CREATE TABLE einfo_chatbot_config (
 *     key        TEXT PRIMARY KEY,
 *     value      JSONB NOT NULL,
 *     updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
 *   )
 *
 * Gespeicherte Keys:
 *   "geoKeywords"                  → string[]
 *   "criticalInfraCategoryNorms"   → string[]
 */

import pg from "pg";

export const DEFAULT_GEO_KEYWORDS = [
  "adresse", "straße", "strasse", "plz", "postleitzahl",
  "ort", "gemeinde", "stadt",
  "nächste", "naechste", "nähe",
  "wieviele", "wie viele", "anzahl",
  "wo ist", "wo sind", "wo befindet", "wo liegt",
  "gibt es", "im umkreis", "im radius", "entfernung",
  "koordinaten", "standort",
  "gebäude", "gebaeude", "adressen",
  "einsatzgebiet", "einsatzraum", "lage",
  "schwerpunkt", "hotspot",
];

export const DEFAULT_CRITICAL_INFRA_CATEGORY_NORMS = [
  "amenity:hospital",
  "amenity:fire_station",
  "amenity:police",
  "amenity:pharmacy",
  "power:substation",
  "man_made:water_works",
];

const { Pool } = pg;

const TABLE = "einfo_chatbot_config";

// Short-lived pool cache keyed by connection fingerprint
let _pool = null;
let _poolFingerprint = "";

function _connFingerprint(config) {
  return `${config.host}:${config.port}:${config.database}:${config.user}:${config.sslMode}`;
}

function _getPool(config) {
  const fp = _connFingerprint(config);
  if (_pool && _poolFingerprint === fp) return _pool;
  if (_pool) {
    _pool.end().catch(() => {});
  }
  const ssl =
    config.sslMode === "require"
      ? { rejectUnauthorized: false }
      : config.sslMode === "verify-full"
      ? { rejectUnauthorized: true }
      : false;
  _pool = new Pool({
    host: config.host || "127.0.0.1",
    port: Number(config.port) || 5432,
    database: config.database || undefined,
    user: config.user || undefined,
    password: config.password || undefined,
    ssl: ssl || undefined,
    max: 2,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 5000,
    statement_timeout: 5000,
  });
  _poolFingerprint = fp;
  return _pool;
}

/**
 * Legt die Konfigurationstabelle an, falls sie noch nicht existiert.
 * @param {import('pg').PoolClient} client
 */
async function ensureTable(client) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS ${TABLE} (
      key        TEXT PRIMARY KEY,
      value      JSONB NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
}

/**
 * Liest einen Array-Wert aus der Tabelle.
 * @param {import('pg').PoolClient} client
 * @param {string} key
 * @returns {string[]|null}
 */
async function _getKey(client, key) {
  const res = await client.query(
    `SELECT value FROM ${TABLE} WHERE key = $1`,
    [key]
  );
  if (!res.rows.length) return null;
  const val = res.rows[0].value;
  return Array.isArray(val) ? val : null;
}

/**
 * Schreibt einen Array-Wert in die Tabelle (UPSERT).
 * @param {import('pg').PoolClient} client
 * @param {string} key
 * @param {string[]} values
 */
async function _setKey(client, key, values) {
  await client.query(
    `INSERT INTO ${TABLE} (key, value, updated_at)
     VALUES ($1, $2::jsonb, NOW())
     ON CONFLICT (key) DO UPDATE
       SET value = EXCLUDED.value,
           updated_at = EXCLUDED.updated_at`,
    [key, JSON.stringify(values)]
  );
}

/**
 * Prüft ob die Verbindungskonfiguration hinreichend befüllt ist.
 */
function _isConfigUsable(config) {
  return !!(config && config.host && config.database && config.user && config.password);
}

/**
 * Liest geoKeywords und criticalInfraCategoryNorms aus der Datenbank.
 * Legt die Tabelle beim ersten Aufruf automatisch an.
 * Gibt null zurück wenn keine DB-Verbindung konfiguriert ist.
 *
 * @param {object} config - PostGIS-Verbindungskonfiguration
 * @returns {Promise<{geoKeywords: string[]|null, criticalInfraCategoryNorms: string[]|null}|null>}
 */
export async function getKeywordsFromDb(config) {
  if (!_isConfigUsable(config)) return null;
  const pool = _getPool(config);
  const client = await pool.connect();
  try {
    await ensureTable(client);
    const [geoKeywords, criticalInfraCategoryNorms] = await Promise.all([
      _getKey(client, "geoKeywords").then(async (val) => {
        if (val === null) {
          await _setKey(client, "geoKeywords", DEFAULT_GEO_KEYWORDS);
          return DEFAULT_GEO_KEYWORDS;
        }
        return val;
      }),
      _getKey(client, "criticalInfraCategoryNorms").then(async (val) => {
        if (val === null) {
          await _setKey(client, "criticalInfraCategoryNorms", DEFAULT_CRITICAL_INFRA_CATEGORY_NORMS);
          return DEFAULT_CRITICAL_INFRA_CATEGORY_NORMS;
        }
        return val;
      }),
    ]);
    return { geoKeywords, criticalInfraCategoryNorms };
  } finally {
    client.release();
  }
}

/**
 * Speichert keywords in der Datenbank.
 * Nur nicht-undefined Felder werden geschrieben.
 * Legt die Tabelle beim ersten Aufruf automatisch an.
 *
 * @param {object} config - PostGIS-Verbindungskonfiguration
 * @param {{ geoKeywords?: string[], criticalInfraCategoryNorms?: string[] }} updates
 */
export async function saveKeywordsToDb(config, updates) {
  if (!_isConfigUsable(config)) {
    throw new Error(
      "PostGIS-Verbindung nicht konfiguriert – Keywords können nicht gespeichert werden."
    );
  }
  const pool = _getPool(config);
  const client = await pool.connect();
  try {
    await ensureTable(client);
    if (updates.geoKeywords !== undefined) {
      await _setKey(client, "geoKeywords", updates.geoKeywords);
    }
    if (updates.criticalInfraCategoryNorms !== undefined) {
      await _setKey(client, "criticalInfraCategoryNorms", updates.criticalInfraCategoryNorms);
    }
  } finally {
    client.release();
  }
}

/**
 * Gibt den internen Pool frei (für Tests / Shutdown).
 */
export function destroyKeywordsPool() {
  if (_pool) {
    _pool.end().catch(() => {});
    _pool = null;
    _poolFingerprint = "";
  }
}
