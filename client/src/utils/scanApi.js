// client/src/utils/scanApi.js
// Meldezettel-Scan: Aufrufe des Scan-Eingangs (nur Meldestelle) und Live-Aktualisierung.
import { useCallback, useEffect, useRef, useState } from "react";
import { acquireLiveSocket } from "./liveSocket.js";

async function call(path, { method = "GET", body, headers } = {}) {
  const res = await fetch(`/api/scan${path}`, {
    method, credentials: "include", cache: "no-store",
    headers: body && !(body instanceof Blob) ? { "Content-Type": "application/json", ...headers } : headers,
    body: body && !(body instanceof Blob) ? JSON.stringify(body) : body,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.ok === false) throw new Error(data.error || `Fehler ${res.status}`);
  return data;
}

export const getScanConfig = () => call("/config");
export const getScanInbox = () => call("/inbox");
export const startScan = (source) => call("/scan", { method: "POST", body: { source } });
export const uploadScan = (file) => call("/upload", { method: "POST", body: file, headers: { "Content-Type": file.type || "application/octet-stream" } });
export const getScanItem = (id) => call(`/inbox/${encodeURIComponent(id)}`).then((d) => d.item);
export const discardScan = (id) => call(`/inbox/${encodeURIComponent(id)}`, { method: "DELETE" });
export const retryScanAi = (id) => call(`/inbox/${encodeURIComponent(id)}/ai`, { method: "POST" });
export const completeScan = (id, nr) => call(`/inbox/${encodeURIComponent(id)}/complete`, { method: "POST", body: { nr } });
export const scanImageUrl = (id, name = "page.png") => `/api/scan/inbox/${encodeURIComponent(id)}/image?name=${encodeURIComponent(name)}`;

/** Einstellungen für die Meldestelle (Schaltfläche nur zeigen, wenn Scannen erlaubt ist) */
export function useScanConfig() {
  const [config, setConfig] = useState(null);
  useEffect(() => {
    let alive = true;
    getScanConfig().then((c) => { if (alive) setConfig(c); }).catch(() => { if (alive) setConfig(null); });
    return () => { alive = false; };
  }, []);
  return config;
}

/** Scan-Eingang mit Live-Aktualisierung (Socket „scan:inbox“, während eines Scans zusätzlich alle 3 s) */
export function useScanInbox(enabled = true) {
  const [state, setState] = useState({ items: [], job: null, lastJob: null, loading: true, error: "" });
  const runningRef = useRef(false);
  const load = useCallback(async () => {
    if (!enabled) return;
    try {
      const data = await getScanInbox();
      runningRef.current = !!data.job?.running;
      setState({ items: data.items || [], job: data.job || null, lastJob: data.lastJob || null, loading: false, error: "" });
    } catch (e) {
      setState((s) => ({ ...s, loading: false, error: e.message || "Scan-Eingang nicht verfügbar" }));
    }
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return undefined;
    load();
    let socket = null, destroyed = false;
    (async () => {
      try {
        socket = await acquireLiveSocket();
        if (destroyed) { socket.disconnect(); return; }
        socket.on("scan:inbox", () => load());
        socket.on("connect", () => load());
        socket.connect();
      } catch { /* ohne Socket: Abfrage unten */ }
    })();
    const timer = setInterval(() => { if (runningRef.current) load(); }, 3000);
    return () => { destroyed = true; clearInterval(timer); socket?.disconnect(); };
  }, [enabled, load]);

  return { ...state, reload: load };
}
