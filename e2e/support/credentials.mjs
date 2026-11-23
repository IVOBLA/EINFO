// Zentrale Zugangsdaten-Verwaltung für alle Tests.
// Quelle: config/credentials.json (oder E2E_CREDENTIALS_FILE), Einzelwerte per Umgebungsvariable überschreibbar:
//   E2E_USER_<KEY>, E2E_PASS_<KEY>  (KEY = ADMIN, MS, LTSTB, LTSTBSTV, S1..S6, VIEWER)
//   E2E_MASTER_KEY
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const file = process.env.E2E_CREDENTIALS_FILE
  ? path.resolve(process.env.E2E_CREDENTIALS_FILE)
  : path.join(here, "..", "config", "credentials.json");
const raw = JSON.parse(fs.readFileSync(file, "utf8"));

export const MASTER_KEY = process.env.E2E_MASTER_KEY || raw.masterKey;
/** Standard-URL für den Remote-Lauf (überschreibbar mit E2E_BASE_URL) */
export const REMOTE_BASE_URL = raw.remoteBaseUrl;
export const ROLE_DEFINITIONS = raw.roles;
export const STABSSTELLEN = raw.stabsstellen;
export const REGELN = { s3NurOhneLtStb: true, ...(raw.regeln ?? {}) };
/** Darf diese Stelle gerade über die OBERFLÄCHE anlegen? (S3-Regel, solange LtStb online ist) */
export const uiAnlegenErlaubt = (key, ltStbOnline) => !(REGELN.s3NurOhneLtStb && key === "S3" && ltStbOnline);

export const USERS = Object.fromEntries(
  Object.entries(raw.users).map(([key, u]) => [
    key,
    {
      key,
      ...u,
      username: process.env[`E2E_USER_${key}`] || u.username,
      password: process.env[`E2E_PASS_${key}`] || u.password,
    },
  ]),
);

export function user(key) {
  const u = USERS[String(key).toUpperCase()];
  if (!u) throw new Error(`Unbekannter Test-Benutzer "${key}" – in ${file} definieren.`);
  return u;
}
