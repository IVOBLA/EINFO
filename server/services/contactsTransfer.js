// server/services/contactsTransfer.js
//
// Import/Export der Kontakte als CSV (Excel, Semikolon, UTF-8 mit BOM) und JSON.
// Reine Umwandlungsfunktionen ohne Datenbankzugriff (dadurch ohne PostGIS testbar).
//
// CSV-Spalten:
//   Name;Funktion;Organisation;Notizen;Aktiv;Sichtbar für;Kanal1 Typ;Kanal1 Wert;Kanal1 Label;Kanal1 Primär;Kanal2 Typ;…
//   - "Aktiv" / "Primär": ja/nein
//   - "Sichtbar für": Rollen mit Komma getrennt, leer = für alle sichtbar
//   - Kanal-Typ: Telefon / E-Mail
// JSON: Array von Kontakten (Format der API) oder { "contacts": [...] } / { "items": [...] }.
//   Ältere Dateien mit "unmasked_roles"/"masked_roles" werden akzeptiert (beide zusammen = "Sichtbar für").

export const CONTACTS_EXPORT_VERSION = 2;
const BASE_HEADERS = ["Name", "Funktion", "Organisation", "Notizen", "Aktiv", "Sichtbar für"];
const MAX_IMPORT_RECORDS = 5000;

function roleList(values) {
  const list = Array.isArray(values)
    ? values
    : typeof values === "string"
      ? values.split(/[,;|]/)
      : [];
  const out = [];
  const seen = new Set();
  for (const v of list) {
    const r = String(v ?? "").trim().toUpperCase();
    if (!r || seen.has(r)) continue;
    seen.add(r);
    out.push(r);
  }
  return out;
}

function boolFrom(value, fallback) {
  if (typeof value === "boolean") return value;
  const raw = String(value ?? "").trim().toLowerCase();
  if (!raw) return fallback;
  if (["ja", "j", "yes", "y", "true", "1", "x", "wahr"].includes(raw)) return true;
  if (["nein", "n", "no", "false", "0", "falsch"].includes(raw)) return false;
  return fallback;
}

function channelTypeFrom(value) {
  const raw = String(value ?? "").trim().toLowerCase();
  if (["telefon", "phone", "tel", "handy", "mobil"].includes(raw)) return "phone";
  if (["e-mail", "email", "mail"].includes(raw)) return "email";
  return raw;
}

function channelTypeLabel(type) {
  if (type === "phone") return "Telefon";
  if (type === "email") return "E-Mail";
  return type || "";
}

// Keine Verifizierung aus Freitext-Labels ableiten. Nur ein explizites,
 // gültiges Prüfdatum mit Quelle gilt als bestätigt.
export function normalizeChannelMetadata(channel) {
  const availability = ["office", "on_call", "emergency"].includes(channel?.availability)
    ? channel.availability : "unknown";
  const verification_source = String(channel?.verification_source ?? "").trim();
  const raw = String(channel?.verified_at ?? "").trim();
  const date = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? new Date(raw + "T00:00:00Z") : null;
  const verified_at = date && Number.isFinite(date.getTime()) &&
    date.toISOString().slice(0, 10) === raw && verification_source ? raw : null;
  return { availability, verified_at, verification_source };
}

/** Einen Datensatz (JSON oder aus CSV) in das interne Format bringen. */
export function normalizeImportRecord(raw) {
  if (!raw || typeof raw !== "object") return null;
  const visible = raw.visible_roles !== undefined
    ? roleList(raw.visible_roles)
    : roleList([...(roleList(raw.unmasked_roles)), ...(roleList(raw.masked_roles))]);
  const channels = Array.isArray(raw.channels)
    ? raw.channels
      .filter((c) => c && typeof c === "object")
      .map((c, idx) => ({
        type: channelTypeFrom(c.type),
        value: String(c.value ?? "").trim(),
        label: String(c.label ?? "").trim(),
        priority: Number.isFinite(Number(c.priority)) ? Number(c.priority) : idx + 1,
        is_primary: c.is_primary === true || c.isPrimary === true || boolFrom(c.is_primary, false),
        ...normalizeChannelMetadata(c),
      }))
      .filter((c) => c.type && c.value)
    : [];
  return {
    display_name: String(raw.display_name ?? raw.name ?? "").trim(),
    role_function: String(raw.role_function ?? "").trim(),
    organization: String(raw.organization ?? "").trim(),
    notes: String(raw.notes ?? "").trim(),
    is_active: boolFrom(raw.is_active, true),
    visible_roles: visible,
    channels,
  };
}

/** Kontakt für den Export (ohne interne IDs/Sichtbarkeitsauswertung). */
function exportRecord(contact) {
  return {
    display_name: contact.display_name || "",
    role_function: contact.role_function || "",
    organization: contact.organization || "",
    notes: contact.notes || "",
    is_active: contact.is_active !== false,
    visible_roles: roleList(contact.visible_roles),
    channels: (Array.isArray(contact.channels) ? contact.channels : []).map((c, idx) => ({
      type: c.type,
      value: c.value,
      label: c.label || "",
      priority: Number.isFinite(Number(c.priority)) ? Number(c.priority) : idx + 1,
      is_primary: c.is_primary === true,
      ...normalizeChannelMetadata(c),
    })),
  };
}

export function contactsToJson(contacts) {
  return JSON.stringify(
    {
      format: "einfo-contacts",
      version: CONTACTS_EXPORT_VERSION,
      exportedAt: new Date().toISOString(),
      contacts: (contacts || []).map(exportRecord),
    },
    null,
    2
  );
}

export function parseContactsJson(text) {
  let data;
  try {
    data = JSON.parse(String(text ?? "").replace(/^﻿/, ""));
  } catch {
    throw Object.assign(new Error("invalid_json"), { status: 400 });
  }
  const list = Array.isArray(data)
    ? data
    : Array.isArray(data?.contacts)
      ? data.contacts
      : Array.isArray(data?.items)
        ? data.items
        : null;
  if (!list) throw Object.assign(new Error("invalid_format"), { status: 400 });
  return limitRecords(list.map(normalizeImportRecord).filter(Boolean));
}

function limitRecords(records) {
  if (records.length > MAX_IMPORT_RECORDS) {
    throw Object.assign(new Error("too_many_records"), { status: 413 });
  }
  return records;
}

// ---------- CSV ----------

function csvCell(value) {
  let s = String(value ?? "");
  // Formel-Injektion in Excel verhindern (=, +, -, @ am Zellanfang), Telefonnummern "+43…" bleiben lesbar
  if (/^[=+\-@]/.test(s) && !/^\+?[\d\s/()-]+$/.test(s)) s = `'${s}`;
  return /[";\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function contactsToCsv(contacts) {
  const records = (contacts || []).map(exportRecord);
  const maxChannels = Math.max(1, ...records.map((r) => r.channels.length));
  const headers = [...BASE_HEADERS];
  for (let i = 1; i <= maxChannels; i += 1) {
    headers.push(`Kanal${i} Typ`, `Kanal${i} Wert`, `Kanal${i} Label`, `Kanal${i} Primär`, `Kanal${i} Erreichbarkeit`, `Kanal${i} Geprüft am`, `Kanal${i} Prüfquelle`);
  }
  const lines = [headers.map(csvCell).join(";")];
  for (const r of records) {
    const row = [r.display_name, r.role_function, r.organization, r.notes, r.is_active ? "ja" : "nein", r.visible_roles.join(", ")];
    const sorted = [...r.channels].sort((a, b) => a.priority - b.priority);
    for (let i = 0; i < maxChannels; i += 1) {
      const c = sorted[i];
      row.push(c ? channelTypeLabel(c.type) : "", c ? c.value : "", c ? c.label : "", c ? (c.is_primary ? "ja" : "nein") : "", c?.availability || "", c?.verified_at || "", c?.verification_source || "");
    }
    lines.push(row.map(csvCell).join(";"));
  }
  // BOM, damit Excel Umlaute korrekt erkennt
  return `﻿${lines.join("\r\n")}\r\n`;
}

/** CSV mit Anführungszeichen/Zeilenumbrüchen in Feldern parsen. Trennzeichen ; oder , (automatisch). */
export function parseCsv(text) {
  const src = String(text ?? "").replace(/^﻿/, "");
  const firstLine = src.split(/\r?\n/, 1)[0] || "";
  const delimiter = (firstLine.match(/;/g) || []).length >= (firstLine.match(/,/g) || []).length ? ";" : ",";
  const rows = [];
  let row = [];
  let cell = "";
  let inQuotes = false;
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') { cell += '"'; i += 1; } else inQuotes = false;
      } else cell += ch;
      continue;
    }
    if (ch === '"') inQuotes = true;
    else if (ch === delimiter) { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i += 1;
      row.push(cell); cell = "";
      if (row.some((c) => c !== "")) rows.push(row);
      row = [];
    } else cell += ch;
  }
  if (cell !== "" || row.length) {
    row.push(cell);
    if (row.some((c) => c !== "")) rows.push(row);
  }
  return rows;
}

function headerKey(h) {
  return String(h ?? "").trim().toLowerCase().replace(/\s+/g, " ");
}

const HEADER_ALIASES = {
  display_name: ["name", "anzeigename", "display_name"],
  role_function: ["funktion", "role_function"],
  organization: ["organisation", "organization"],
  notes: ["notizen", "notes"],
  is_active: ["aktiv", "is_active"],
  visible_roles: ["sichtbar für", "sichtbar fuer", "visible_roles"],
};

export function parseContactsCsv(text) {
  const rows = parseCsv(text);
  if (!rows.length) return [];
  const headers = rows[0].map(headerKey);
  const idx = {};
  for (const [field, aliases] of Object.entries(HEADER_ALIASES)) {
    idx[field] = headers.findIndex((h) => aliases.includes(h));
  }
  if (idx.display_name < 0) throw Object.assign(new Error("csv_missing_name_column"), { status: 400 });
  const channelCols = new Map(); // n -> { typ, wert, label, primaer }
  headers.forEach((h, col) => {
    const m = h.match(/^kanal\s*(\d+)\s*(typ|wert|label|primär|primaer|erreichbarkeit|geprüft am|geprueft am|prüfquelle|pruefquelle)$/);
    if (!m) return;
    const n = Number(m[1]);
    const entry = channelCols.get(n) || {};
    const key = ({ primaer: "primär", "geprueft am": "geprüft am", pruefquelle: "prüfquelle" })[m[2]] || m[2];
    entry[key] = col;
    channelCols.set(n, entry);
  });
  const get = (row, col) => (col >= 0 && col < row.length ? String(row[col]).replace(/^'(?=[=+\-@])/, "") : "");
  const records = [];
  for (const row of rows.slice(1)) {
    const channels = [];
    for (const [n, cols] of [...channelCols.entries()].sort((a, b) => a[0] - b[0])) {
      const value = get(row, cols.wert ?? -1).trim();
      if (!value) continue;
      channels.push({
        type: get(row, cols.typ ?? -1) || (value.includes("@") ? "email" : "phone"),
        value,
        label: get(row, cols.label ?? -1),
        priority: n,
        is_primary: boolFrom(get(row, cols["primär"] ?? -1), false),
        availability: get(row, cols.erreichbarkeit ?? -1),
        verified_at: get(row, cols["geprüft am"] ?? -1),
        verification_source: get(row, cols["prüfquelle"] ?? -1),
      });
    }
    const record = normalizeImportRecord({
      display_name: get(row, idx.display_name),
      role_function: get(row, idx.role_function),
      organization: get(row, idx.organization),
      notes: get(row, idx.notes),
      is_active: get(row, idx.is_active),
      visible_roles: get(row, idx.visible_roles),
      channels,
    });
    if (record) records.push(record);
  }
  return limitRecords(records);
}

/** Format anhand Dateiname/Inhalt erkennen und parsen. */
export function parseContactsImport(text, { fileName = "", format = "" } = {}) {
  const fmt = String(format || "").toLowerCase();
  const name = String(fileName || "").toLowerCase();
  const trimmed = String(text ?? "").replace(/^﻿/, "").trimStart();
  if (fmt === "json" || name.endsWith(".json") || (!fmt && (trimmed.startsWith("[") || trimmed.startsWith("{")))) {
    return parseContactsJson(text);
  }
  return parseContactsCsv(text);
}
