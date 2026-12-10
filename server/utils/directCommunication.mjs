// server/utils/directCommunication.mjs
//
// "Direkt kommuniziert": Eine Stabsstelle hat eine Meldung selbst nach außen geschickt (E-Mail aus ihrem
// Postfach). Dann ist keine Bestätigung durch den LtStb nötig – die Meldestelle kann den Protokolleintrag
// drucken und abschließen. Auf dem Druck und im Protokoll steht statt "Bestätigt durch Leiter Stab":
//   "Durch <Stabsstelle> direkt kommuniziert <Datum Zeit>"
//
// Das Feld wird NUR vom Server gesetzt – nie aus dem Browser übernommen:
//   via "mail":    vom Postfach-Dienst (interner, signierter Aufruf), wenn eine Stabsstelle eine E-Mail versendet;
//   via "eingang": beim Anlegen, wenn eine Stabsstelle (S1–S6) selbst einen Eingang erfasst – etwa ein Telefonat
//                  oder eine Funk-Abklärung mit einer Stelle außerhalb des Stabes. Auch dann ist keine
//                  Bestätigung durch den LtStb nötig und es steht derselbe Text unten.

const ROLE_RE = /^[A-Za-z0-9_-]{1,40}$/;
const pad = (n) => String(n).padStart(2, "0");

/** 30.11.2026 13:05 (Ortszeit des Servers = Zeitzone des Stabs) */
export function formatDirectTime(at) {
  const d = new Date(Number(at));
  if (Number.isNaN(d.getTime())) return "";
  return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function directCommunicationText(dc) {
  if (!dc || typeof dc !== "object" || !dc.role) return "";
  if (typeof dc.text === "string" && dc.text.trim()) return dc.text.trim();
  const when = formatDirectTime(dc.at);
  return `Durch ${dc.role} direkt kommuniziert${when ? ` ${when}` : ""}`;
}

/** Gültiger Eintrag oder null */
export function sanitizeDirectCommunication(input, { now = Date.now(), via = "mail" } = {}) {
  if (!input || typeof input !== "object") return null;
  const role = String(input.role || "").trim();
  if (!ROLE_RE.test(role)) return null;
  let at = Number(input.at);
  if (!Number.isFinite(at) || at <= 0 || at > now + 5 * 60_000) at = now;
  const by = typeof input.by === "string" ? input.by.trim().slice(0, 120) : "";
  const dc = { role, at, ...(by ? { by } : {}), via: via === "eingang" ? "eingang" : "mail" };
  dc.text = directCommunicationText({ role, at });
  return dc;
}

export const hasDirectCommunication = (item) => !!(item?.directCommunication && item.directCommunication.role);

// Stabsstellen im Sinne der Regel: nicht Meldestelle, nicht LtStb/Stellvertreter, nicht Einsatzleitung.
const STAFF_ROLES = new Set(["S1", "S2", "S3", "S4", "S5", "S6"]);
const NON_STAFF_ROLES = new Set(["MS", "MELDESTELLE", "LTSTB", "LTSTBSTV", "EL"]);

/**
 * Eingang, den eine Stabsstelle selbst erfasst (Telefonat, Funk, direkte Abklärung mit einer Stelle
 * außerhalb des Stabes) → "Durch <Stabsstelle> direkt kommuniziert <Datum Zeit>", keine LtStb-Bestätigung.
 * roles: kanonische Rollen-IDs des angemeldeten Benutzers. Liefert null, wenn die Regel nicht greift
 * (Meldestelle/LtStb beteiligt, Ausgang, Ein- und Ausgang gleichzeitig).
 */
export function staffIncomingCommunication(payload, roles, { now = Date.now(), by = "" } = {}) {
  const u = payload?.uebermittlungsart || {};
  if (u.ein !== true || u.aus === true) return null;
  const list = (Array.isArray(roles) ? roles : [...(roles || [])]).map((r) => String(r || "").trim().toUpperCase());
  if (list.some((r) => NON_STAFF_ROLES.has(r))) return null;
  const role = list.find((r) => STAFF_ROLES.has(r));
  if (!role) return null;
  return sanitizeDirectCommunication({ role, at: now, by }, { now, via: "eingang" });
}
