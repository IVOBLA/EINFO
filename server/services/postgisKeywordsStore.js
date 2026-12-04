import { withConfigDbClient, configTransaction } from "../db/runtime.mjs";

const TABLE = "public.einfo_chatbot_config";
const KEYS = ["geoKeywords", "criticalInfraCategoryNorms"];

export async function getKeywordsFromDb() {
  return withConfigDbClient(async client => {
    const result = await client.query(`SELECT key,value FROM ${TABLE} WHERE key=ANY($1::text[])`, [KEYS]);
    const values = Object.fromEntries(result.rows.map(row => [row.key,row.value]));
    for (const key of KEYS) {
      if (!Array.isArray(values[key]) || values[key].some(value => typeof value !== "string")) {
        throw new Error("Ungültige oder fehlende Schlüsselwortkonfiguration");
      }
    }
    return {geoKeywords:values.geoKeywords,criticalInfraCategoryNorms:values.criticalInfraCategoryNorms};
  });
}

export async function saveKeywordsToDb(updates) {
  for (const key of Object.keys(updates)) {
    if (!KEYS.includes(key) || !Array.isArray(updates[key]) || updates[key].some(value => typeof value !== "string")) {
      throw new Error("Ungültige Schlüsselwortkonfiguration");
    }
  }
  return configTransaction(async client => {
    for (const key of KEYS) {
      if (updates[key] === undefined) continue;
      const result = await client.query(`UPDATE ${TABLE} SET value=$2::jsonb,updated_at=now() WHERE key=$1`,
        [key,JSON.stringify(updates[key])]);
      if (result.rowCount !== 1) throw new Error("Schlüsselwortkonfiguration fehlt");
    }
  });
}
