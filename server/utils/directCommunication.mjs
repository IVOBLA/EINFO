// server/utils/directCommunication.mjs
//
// "Direkt kommuniziert": Eine Stabsstelle hat eine Meldung selbst nach außen geschickt (E-Mail aus ihrem
// Postfach). Dann ist keine Bestätigung durch den LtStb nötig – die Meldestelle kann den Protokolleintrag
// drucken und abschließen. Auf dem Druck und im Protokoll steht statt "Bestätigt durch Leiter Stab":
//   "Durch <Stabsstelle> direkt kommuniziert <Datum Zeit>"
//
// Das Feld wird NUR vom Postfach-Dienst gesetzt (interner, signierter Aufruf) – nie aus dem Browser.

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
export function sanitizeDirectCommunication(input, { now = Date.now() } = {}) {
  if (!input || typeof input !== "object") return null;
  const role = String(input.role || "").trim();
  if (!ROLE_RE.test(role)) return null;
  let at = Number(input.at);
  if (!Number.isFinite(at) || at <= 0 || at > now + 5 * 60_000) at = now;
  const by = typeof input.by === "string" ? input.by.trim().slice(0, 120) : "";
  const dc = { role, at, ...(by ? { by } : {}), via: "mail" };
  dc.text = directCommunicationText({ role, at });
  return dc;
}

export const hasDirectCommunication = (item) => !!(item?.directCommunication && item.directCommunication.role);
