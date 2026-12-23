import { withConfigDbClient, configTransaction } from "../db/runtime.mjs";
import { lockConfigModule } from "./configModuleStore.mjs";

const TABLE = "public.einfo_chatbot_config";
const KEYS = ["geoKeywords", "criticalInfraCategoryNorms"];

const MAX_BYTES = 65536;
const isTextList = value => Array.isArray(value) && value.every(entry => typeof entry === "string");

// Einheitliche Schreibweise für Konsole und Import: Schlüsselwörter klein, Kategorien ohne Doppeleinträge.
const CLEAN = {
  geoKeywords: list => list.map(entry => entry.trim().toLowerCase()).filter(Boolean),
  criticalInfraCategoryNorms: list => [...new Set(list.map(entry => entry.trim()).filter(Boolean))],
};
export function normalizeKeywords(values) {
  return Object.fromEntries(KEYS.filter(key => values[key] !== undefined).map(key =>
    [key, CLEAN[key](Array.isArray(values[key]) ? values[key].filter(entry => typeof entry === "string") : [])]));
}

// Strenge Prüfung für importierte Dateien: beide Listen vollständig, nur Texte.
export function validateKeywords(values) {
  if (!KEYS.every(key => isTextList(values?.[key])) || Buffer.byteLength(JSON.stringify(values)) > MAX_BYTES) {
    throw Object.assign(new Error("Schlüsselwörter sind ungültig"), {status:400});
  }
  return normalizeKeywords(values);
}

// Lesen und Schreiben in einer bereits offenen Config-Verbindung (Einzelspeicherung und KI-Einstellungsimport).
export async function readKeywords(client) {
  const result = await client.query(`SELECT key,value FROM ${TABLE} WHERE key=ANY($1::text[])`, [KEYS]);
  const values = Object.fromEntries(result.rows.map(row => [row.key,row.value]));
  if (!KEYS.every(key => isTextList(values[key]))) throw new Error("Ungültige oder fehlende Schlüsselwortkonfiguration");
  return Object.fromEntries(KEYS.map(key => [key, values[key]]));
}
export const lockKeywords = client => lockConfigModule(client, "geoKeywords");
export async function writeKeywords(client, updates) {
  await lockKeywords(client);
  for (const key of KEYS) {
    if (updates[key] === undefined) continue;
    const result = await client.query(`UPDATE ${TABLE} SET value=$2::jsonb,updated_at=now() WHERE key=$1`,
      [key,JSON.stringify(updates[key])]);
    if (result.rowCount !== 1) throw new Error("Schlüsselwortkonfiguration fehlt");
  }
}

export const getKeywordsFromDb = () => withConfigDbClient(readKeywords);

export async function saveKeywordsToDb(updates) {
  for (const key of Object.keys(updates)) {
    if (!KEYS.includes(key) || !isTextList(updates[key])) {
      throw new Error("Ungültige Schlüsselwortkonfiguration");
    }
  }
  return configTransaction(client => writeKeywords(client, updates));
}
