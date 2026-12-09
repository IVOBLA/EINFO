// chatbot/server/scan_gpu_priority.js
//
// GPU-Vorrang für den Meldezettel-Scan (Vorgabe Anwender 09.12.2026):
//  - Laufen am Hauptserver Scan-Aufträge (Handschrift mit KI) auf demselben Ollama-Server, wartet jede KI-Anfrage
//    des Chatbots (Chat, Lageanalyse, Simulation), bis alle Aufträge abgearbeitet sind.
//  - Danach – oder wenn kein Scan läuft – wird das Scan-Modell entladen, falls es noch geladen ist, damit das
//    Chat-Modell die volle GPU bekommt (8 GB VRAM reichen nicht für beide; Ollama würde teilweise auf die CPU
//    auslagern).
// Der Hauptserver entlädt seinerseits vor jedem Scan-Feld die anderen Modelle und nach dem letzten Zettel das
// Scan-Modell (server/services/scan/scanAi.mjs).
// Ist der Hauptserver nicht erreichbar oder fehlt das Service-Token, läuft die Anfrage ohne Wartezeit weiter.

const MAX_WAIT_MS = 10 * 60 * 1000;
const POLL_MS = 2000;

const mainServerUrl = () => process.env.MAIN_SERVER_URL || `http://127.0.0.1:${process.env.PORT || 4040}`;

/** Modellnamen vergleichbar machen ("modell" = "modell:latest") */
export const modelKey = (value) => {
  const name = String(value || "");
  return name.lastIndexOf(":") > name.lastIndexOf("/") ? name : `${name}:latest`;
};

/** Ollama-Adressen vergleichbar machen (localhost = 127.0.0.1, ohne abschließenden Schrägstrich) */
export const serverKey = (url) => String(url || "").trim().toLowerCase().replace(/\/+$/, "")
  .replace("://localhost", "://127.0.0.1").replace("://[::1]", "://127.0.0.1");

const sleepDefault = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function fetchJson(fetchFn, url, options, timeoutMs) {
  const res = await fetchFn(url, { ...options, signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

/**
 * Vor einer KI-Anfrage aufrufen.
 * @param baseUrl Ollama-Server der Anfrage
 * @param model   Modell der Anfrage (wird nie entladen)
 * @returns {{ waitedMs: number, unloaded: string|null }}
 */
export async function yieldGpuToScan(baseUrl, model, {
  fetchFn = fetch, sleep = sleepDefault, now = Date.now, log = () => {},
  mainUrl = mainServerUrl(), token = process.env.EINFO_INTERNAL_SERVICE_TOKEN || "",
  maxWaitMs = MAX_WAIT_MS, pollMs = POLL_MS,
} = {}) {
  // Ohne Service-Token (Chatbot nicht vom Hauptserver gestartet) gibt es keinen Scan-Status (401) – nicht fragen
  if (!token) return { waitedMs: 0, unloaded: null };
  const readStatus = () => fetchJson(fetchFn, `${mainUrl}/api/internal/scan-ai-status`,
    { headers: { Accept: "application/json", "X-EINFO-Service-Token": token } }, 3000);
  let status;
  try { status = await readStatus(); } catch { return { waitedMs: 0, unloaded: null }; }
  if (!status?.baseUrl || serverKey(status.baseUrl) !== serverKey(baseUrl)) return { waitedMs: 0, unloaded: null };

  const start = now();
  if (status.busy) log("Scan-Aufträge laufen – KI-Anfrage wartet", { model });
  while (status.busy && now() - start < maxWaitMs) {
    await sleep(pollMs);
    try { status = await readStatus(); } catch { break; }
  }
  const waitedMs = now() - start;
  if (status.busy) log("Wartezeit auf Scan überschritten – KI-Anfrage läuft trotzdem", { model, waitedMs });

  // Scan fertig: Scan-Modell entladen, falls noch geladen (z. B. Entladen am Hauptserver fehlgeschlagen)
  const scanModel = status.model;
  if (status.busy || !scanModel || modelKey(scanModel) === modelKey(model)) return { waitedMs, unloaded: null };
  try {
    const ps = await fetchJson(fetchFn, `${baseUrl}/api/ps`, {}, 3000);
    const loaded = (Array.isArray(ps?.models) ? ps.models : []).some((m) => modelKey(m.name || m.model) === modelKey(scanModel));
    if (!loaded) return { waitedMs, unloaded: null };
    await fetchJson(fetchFn, `${baseUrl}/api/generate`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: scanModel, keep_alive: 0 }),
    }, 15000);
    log("Scan-Modell entladen (Chat benötigt die GPU)", { scanModel, model });
    return { waitedMs, unloaded: scanModel };
  } catch {
    return { waitedMs, unloaded: null };
  }
}
