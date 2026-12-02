let current = null;
export async function loadProtocolSnapshot(scope, signal) {
  if (!scope) throw new Error("Nicht angemeldet");
  if (!current || current.scope !== scope) current = { scope, etag: null, items: null, pending: null };
  const slot = current;
  if (!slot.pending) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20000);
    slot.pending = (async () => {
      const headers = slot.etag && slot.items ? { "If-None-Match": slot.etag } : {};
      const response = await fetch("/api/protocol", { credentials: "include", cache: "no-store", headers, signal: controller.signal });
      if (response.status === 304 && slot.items) return slot.items;
      if (!response.ok) {
        if (response.status === 401 || response.status === 403) { slot.etag = null; slot.items = null; }
        throw new Error(`HTTP ${response.status}`);
      }
      const payload = await response.json();
      if (!payload?.ok || !Array.isArray(payload.items)) throw new Error("Ungültige Antwort");
      slot.etag = response.headers.get("etag");
      slot.items = payload.items;
      return slot.items;
    })().finally(() => { clearTimeout(timeout); slot.pending = null; });
  }
  const items = await slot.pending;
  if (signal?.aborted || current !== slot) throw new DOMException("Abgebrochen", "AbortError");
  return items;
}
