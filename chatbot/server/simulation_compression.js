import { CONFIG } from "./config.js";

export function parseProtocolDateTimeMs(entry = {}) {
  const dateRaw = String(entry.datum || "").trim();
  const timeRaw = String(entry.zeit || "").trim();
  let year;
  let month;
  let day;

  if (/^\d{4}-\d{2}-\d{2}$/.test(dateRaw)) {
    [year, month, day] = dateRaw.split("-").map(Number);
  } else if (/^\d{2}\.\d{2}\.\d{4}$/.test(dateRaw)) {
    [day, month, year] = dateRaw.split(".").map(Number);
  } else {
    return 0;
  }

  let hour = 0;
  let minute = 0;
  let second = 0;
  if (timeRaw) {
    const match = timeRaw.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
    if (!match) return 0;
    hour = Number(match[1]);
    minute = Number(match[2]);
    second = Number(match[3] || 0);
  }

  const dateTime = Date.UTC(year, month - 1, day, hour, minute, second);
  return Number.isNaN(dateTime) ? 0 : dateTime;
}

// Board kommt bereits als flache Liste aus einfo_io (flattenBoard)
export function compressBoard(board) {
  if (!Array.isArray(board)) return "[]";

  // Nur nicht-erledigte Items, limitiert
  const maxItems = CONFIG.prompt?.maxBoardItems || 25;

  const filtered = board
    .filter((i) => i.status !== "erledigt" && i.column !== "erledigt")
    .slice(0, maxItems);

  // Kompaktes Format: nur notwendige Felder, keine null-Werte
  const compact = filtered.map((i) => {
    const entry = {
      id: i.id,
      content: (i.desc ?? i.content ?? "").slice(0, 80),
      status: i.status ?? i.column ?? "",
      ort: (i.location ?? i.ort ?? "").slice(0, 40)
    };
    // Nur hinzufügen wenn vorhanden
    if (i.typ) entry.typ = i.typ;
    return entry;
  });

  return JSON.stringify(compact);
}
// S2-Aufgabenboard: S2-Aufgaben
// Nur relevante Felder für LLM-Kontext (read-only)

export function compressAufgaben(aufgaben, activeRoles = []) {
  if (!Array.isArray(aufgaben)) return "[]";

  const maxItems = CONFIG.prompt?.maxAufgabenItems || 30;
  const activeSet = new Set(activeRoles.map(r => String(r).toUpperCase()));

  // Nur Aufgaben der aktiven Rollen, nicht-erledigte zuerst
  const filtered = aufgaben
    .filter(a => {
      // Nur Aufgaben der aktiven Rollen
      const responsible = String(a.responsible || "").toUpperCase();
      return activeSet.has(responsible);
    })
    .filter(a => a.status !== "Erledigt" && a.status !== "Storniert")
    .slice(0, maxItems);

  // Kompaktes Format: nur desc, status + optionale Referenzen
  const compact = filtered.map((a) => {
    const entry = {
      desc: (a.desc || a.title || a.description || "").slice(0, 80),
      status: a.status || ""
    };
    // Nur hinzufügen wenn vorhanden (Referenzen)
    if (a.originProtocolNr) entry.protNr = a.originProtocolNr;
    if (a.relatedIncidentId) entry.incidentId = a.relatedIncidentId;
    return entry;
  });

  return JSON.stringify(compact);
}

// SQL-Protokoll: Protokolleinträge

export function compressProtokoll(protokoll) {
  if (!Array.isArray(protokoll)) return "[]";

  const maxItems = CONFIG.prompt?.maxProtokollItems || 30;

  // Neueste zuerst
  const sorted = [...protokoll].sort((a, b) => {
    return parseProtocolDateTimeMs(b) - parseProtocolDateTimeMs(a);
  });

  // Kompaktes Format: nur notwendige Felder, keine leeren Arrays
  const compact = sorted.slice(0, maxItems).map((p) => {
    const entry = {
      id: p.id,
      information: (p.information || "").slice(0, 100),
      datum: p.datum,
      zeit: p.zeit,
      anvon: p.anvon || "",
      infoTyp: p.infoTyp || p.typ || ""
    };
    // Nur hinzufügen wenn nicht leer
    if (p.ergehtAn && p.ergehtAn.length > 0) entry.ergehtAn = p.ergehtAn;
    return entry;
  });

  return JSON.stringify(compact);
}

