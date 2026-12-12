// Rückkanal zwischen Lagekarte (lagekarte.info über den ESAS-Asset-Proxy, gleiche Herkunft) und dem
// ESAS-Standarddialog. Die Lagekarte öffnet ESAS in einem eigenen Dialogfenster mit
// ?lagekarteRequest=<id>; die Anfrage (Geometrie, Bezeichnung, Kachelart) liegt einmalig im
// localStorage und wird nach dem Lesen gelöscht. Das Ergebnis geht über einen BroadcastChannel
// an genau diese Anfrage-ID zurück. Gegenstück: server/public/esas/lagekarte-esas-link.js.
export const LAGEKARTE_CHANNEL = "esas-lagekarte";
export const REQUEST_PREFIX = "esas.lagekarte.request.";
const ID = /^[a-z0-9-]{8,64}$/i;

export function lagekarteRequestIdFromUrl(search = typeof window !== "undefined" ? window.location.search : "") {
  try {
    const id = new URLSearchParams(search).get("lagekarteRequest");
    return id && ID.test(id) ? id : null;
  } catch { return null; }
}

/** Anfrage einmalig lesen und entfernen (verhindert doppelte Bearbeitung beim Neuladen). */
export function takeLagekarteRequest(id, storage = typeof window !== "undefined" ? window.localStorage : null) {
  if (!id || !storage) return null;
  const key = REQUEST_PREFIX + id;
  let raw = null;
  try { raw = storage.getItem(key); storage.removeItem(key); } catch { return null; }
  if (!raw) return null;
  try {
    const req = JSON.parse(raw);
    if (!req || typeof req !== "object" || req.requestId !== id) return null;
    if (!["create", "link", "open"].includes(req.op)) return null;
    if (Number.isFinite(req.expiresAt) && req.expiresAt < Date.now()) return null;
    return req;
  } catch { return null; }
}

export function postLagekarteMessage(message) {
  try {
    const ch = new BroadcastChannel(LAGEKARTE_CHANNEL);
    ch.postMessage(message);
    ch.close();
    return true;
  } catch { return false; }
}

export function replyToLagekarte(requestId, result) {
  return postLagekarteMessage({ type: "result", requestId, ...result });
}

/**
 * Verknüpfte Fläche in einer geöffneten Lagekarte anzeigen; antwortet keine Lagekarte innerhalb
 * kurzer Zeit, wird sie mit Sprungziel geöffnet.
 */
export function showInLagekarte(lid, openUrl) {
  if (!lid) return;
  let answered = false, ch = null;
  try {
    ch = new BroadcastChannel(LAGEKARTE_CHANNEL);
    ch.onmessage = (e) => { if (e.data?.type === "focus-ack" && e.data.lid === lid) answered = true; };
    ch.postMessage({ type: "focus", lid });
  } catch { /* BroadcastChannel nicht verfügbar */ }
  setTimeout(() => {
    try { ch?.close(); } catch {}
    if (!answered && openUrl) window.open(`${openUrl}#esas-lid=${encodeURIComponent(lid)}`, "_blank", "noopener");
  }, 600);
}
