// server/utils/auditLog.mjs  (ESM)
import fs from "fs/promises";
import path from "node:path";
import { fileMutex } from "./utils/fileMutex.mjs";

function looksLikeIp(value) {
  return /^[0-9.]+$/.test(value) || value.includes(":");
}

function looksLikeUuid(value) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function coerceUserName(value) {
  if (value == null) return "";

  if (typeof value === "object") {
    return (
      coerceUserName(value.displayName) ||
      coerceUserName(value.label) ||
      coerceUserName(value.name) ||
      coerceUserName(value.username) ||
      coerceUserName(value.email) ||
      coerceUserName(value.id)
    );
  }

  let s = String(value).trim();
  if (!s) return "";

  if ((s.startsWith("{") && s.endsWith("}")) || (s.startsWith("[") && s.endsWith("]"))) {
    try {
      const parsed = JSON.parse(s);
      const pick = coerceUserName(parsed);
      if (pick) return pick;
    } catch {}
  }

  if (/^Basic\s+/i.test(s)) {
    try {
      const encoded = s.replace(/^Basic\s+/i, "");
      const decoded = Buffer.from(encoded, "base64").toString("utf8");
      const [user] = decoded.split(":", 1);
      const fromAuth = coerceUserName(user);
      if (fromAuth) return fromAuth;
    } catch {}
  }

  if (looksLikeIp(s) || looksLikeUuid(s) || /^[0-9]+$/.test(s)) return "";

  return s;
}

export function resolveUserName(req) {
  const headers = req?.headers || {};
  const body = req?.body || {};

  const candidates = [
    req?.user,
    headers["x-user-display-name"],
    headers["x-user-name"],
    headers["x-remote-user"],
    headers["x-auth-user"],
    headers["x-user"],
    headers["x-user-id"],
    body?.createdBy,
    body?.created_by,
    body?.user,
    body?.userName,
    body?.username,
    body?.actor,
    headers.authorization,
  ];

  for (const cand of candidates) {
    const name = coerceUserName(cand);
    if (name) return name;
  }

  return "";
}

function normCell(v) {
  return String(v ?? "").replace(/\r?\n|\r/g, " ").trim();
}
function toCsvLine(headers, row, delim) {
  const esc = (s) => (s.includes(delim) || s.includes('"') ? `"${s.replaceAll('"','""')}"` : s);
  return headers.map(h => esc(normCell(row[h]))).join(delim) + "\n";
}

async function ensureCsv(file, headers, delim) {
  try {
    await fs.access(file);
    const txt = await fs.readFile(file, "utf8");
    const [first, ...rest] = txt.split(/\r?\n/);
    if (!first) {
      await fs.writeFile(file, headers.join(delim) + "\n", "utf8");
      if (rest.length) await fs.appendFile(file, rest.join("\n"), "utf8");
      return;
    }
    const hadBom = first.startsWith("\uFEFF");
    const headerLine = hadBom ? first.slice(1) : first;
    const have = headerLine.split(delim).map(s => s.trim());
    const want = [
      ...headers,
      ...have.filter(h => !headers.includes(h))
    ];
    const changed =
      want.length !== have.length ||
      want.some((value, index) => value !== have[index]);
    if (changed) {
      const outHeader = (hadBom ? "\uFEFF" : "") + want.join(delim);
      await fs.writeFile(file, [outHeader, ...rest].join("\n"), "utf8");
    }
  } catch (err) {
    // I/O- oder Zugriffsfehler sind kein fehlendes Log. Niemals vorhandene Daten überschreiben.
    if (err?.code !== "ENOENT") throw err;
    await fs.mkdir(path.dirname(file), { recursive: true });
    try { await fs.writeFile(file, headers.join(delim) + "\n", {encoding:"utf8", flag:"wx"}); }
    catch(e) { if(e?.code !== "EEXIST") throw e; else throw new Error("CSV wurde parallel angelegt; Schreibvorgang erneut versuchen", {cause:e}); }
  }
}

/**
 * ZENTRAL: in JEDEM Board aufrufen.
 * - file: Pfad zur board-spezifischen CSV (bleibt getrennt)
 * - headers: board-spezifische Spalten (bleiben erhalten)
 * - payload: bereits "einmal" gebautes Objekt pro Board
 * - opts: { delim, autoTimestampField, autoUserField }
 */
export async function appendCsvRow(file, headers, payload, req, opts = {}) {
  return fileMutex.withLock(`csv:${path.resolve(file)}`, async () => {
  const delim = opts.delim ?? ";";
  await ensureCsv(file, headers, delim);
  await fs.appendFile(file, formatAuditRow(headers, payload, req, opts), "utf8");
  });
}

export function formatAuditRow(headers, payload, req, opts = {}) {
  const {
    delim = ";",
    autoTimestampField = (headers.includes("timestamp") ? "timestamp" :
                          headers.includes("Zeitpunkt") ? "Zeitpunkt" : null),
    autoUserField      = (headers.includes("user") ? "user" :
                          headers.includes("Benutzer") ? "Benutzer" : null),
  } = opts;

  const row = { ...payload };
  // Zeit automatisch
  if (autoTimestampField && !row[autoTimestampField]) {
    if (autoTimestampField === "Zeitpunkt") {
      const d = new Date(), p = n => String(n).padStart(2,"0");
      row.Zeitpunkt = `${p(d.getDate())}.${p(d.getMonth()+1)}.${d.getFullYear()}  ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
    } else {
      row.timestamp = new Date().toISOString();
    }
  }
  // Benutzer automatisch
  if (autoUserField && !row[autoUserField]) {
    const u = resolveUserName(req);
    if (autoUserField === "Benutzer") row.Benutzer = u; else row.user = u;
  }

  return toCsvLine(headers, row, delim);
}
