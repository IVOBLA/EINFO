/**
 * Mail Configuration Store
 * Speichert SMTP-Konfiguration in server/data/conf/mail.json.
 * Passwort wird server-seitig gespeichert, nie ans Frontend zurückgegeben.
 * Env-Variablen (MAIL_HOST etc.) dienen als Fallback falls kein JSON-Wert gesetzt.
 * getMailConfig() liest immer frisch aus Datei – kein Neustart nötig.
 */
import fs from "fs/promises";
import path from "path";
import os from "os";

const DEFAULT_CONFIG = {
  host: "",
  port: 587,
  secure: false,
  starttls: true,
  user: "",
  pass: "",
  from: "",
  replyTo: "",
  clientId: "",
  timeoutMs: 15000,
  rejectUnauthorized: true,
};

let configFilePath = "";

function toBool(value, fallback = false) {
  if (value == null || value === "") return fallback;
  const n = String(value).trim().toLowerCase();
  if (["1", "true", "yes", "y", "on"].includes(n)) return true;
  if (["0", "false", "no", "n", "off"].includes(n)) return false;
  return fallback;
}

function toInt(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

export function initMailConfigStore(dataDir) {
  configFilePath = path.join(dataDir, "conf", "mail.json");
}

async function ensureDir() {
  await fs.mkdir(path.dirname(configFilePath), { recursive: true });
}

/**
 * Liest Mail-Config: JSON-Datei hat Vorrang, Env-Variablen als Fallback.
 * Wird von sendMail() bei JEDEM Versand frisch aufgerufen – kein Neustart nötig.
 */
export async function loadMailConfig() {
  let fileConfig = {};
  try {
    const raw = await fs.readFile(configFilePath, "utf8");
    fileConfig = JSON.parse(raw);
  } catch {
    // Datei nicht vorhanden – nur Env-Vars verwenden
  }

  // Env-Fallbacks (werden überschrieben wenn JSON-Wert gesetzt ist)
  const envPort = toInt(process.env.MAIL_PORT, null);
  const envSecureDefault = envPort === 465;

  const merged = {
    ...DEFAULT_CONFIG,
    host:               fileConfig.host      ?? process.env.MAIL_HOST ?? "",
    port:               fileConfig.port      ?? envPort ?? 587,
    secure:             fileConfig.secure    ?? toBool(process.env.MAIL_SECURE, envSecureDefault),
    starttls:           fileConfig.starttls  ?? toBool(process.env.MAIL_STARTTLS, false),
    user:               fileConfig.user      ?? process.env.MAIL_USER ?? process.env.MAIL_USERNAME ?? "",
    pass:               fileConfig.pass      ?? process.env.MAIL_PASSWORD ?? process.env.MAIL_PASS ?? "",
    from:               fileConfig.from      ?? process.env.MAIL_FROM ?? process.env.MAIL_USER ?? "",
    replyTo:            fileConfig.replyTo   ?? process.env.MAIL_REPLY_TO ?? "",
    clientId:           fileConfig.clientId  ?? process.env.MAIL_CLIENT_ID ?? os.hostname() ?? "localhost",
    timeoutMs:          fileConfig.timeoutMs ?? toInt(process.env.MAIL_TIMEOUT_MS, 15000),
    rejectUnauthorized: fileConfig.rejectUnauthorized ?? toBool(process.env.MAIL_TLS_REJECT_UNAUTHORIZED, true),
  };

  return merged;
}

export async function saveMailConfig(partial) {
  await ensureDir();
  let existing = {};
  try {
    const raw = await fs.readFile(configFilePath, "utf8");
    existing = JSON.parse(raw);
  } catch { /* neu anlegen */ }

  // Passwort nur überschreiben wenn explizit mitgegeben (nicht leer)
  if (partial.pass === undefined || partial.pass === "") {
    delete partial.pass;
  }

  const merged = { ...existing, ...partial };

  // Typen normalisieren
  if (merged.port !== undefined) merged.port = toInt(merged.port, 587);
  if (merged.secure !== undefined) merged.secure = !!merged.secure;
  if (merged.starttls !== undefined) merged.starttls = !!merged.starttls;
  if (merged.timeoutMs !== undefined) merged.timeoutMs = Math.max(1000, toInt(merged.timeoutMs, 15000));
  if (merged.rejectUnauthorized !== undefined) merged.rejectUnauthorized = !!merged.rejectUnauthorized;

  await fs.writeFile(configFilePath, JSON.stringify(merged, null, 2), "utf8");
  return merged;
}

export async function isMailConfigured() {
  const cfg = await loadMailConfig();
  return Boolean(cfg.host && cfg.port && cfg.from);
}

/** Config für Frontend: Passwort durch Flag ersetzen */
export function sanitizeMailConfigForFrontend(config) {
  const { pass, ...rest } = config;
  return { ...rest, passwordSet: !!pass };
}
