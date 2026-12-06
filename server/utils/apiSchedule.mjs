import crypto from "node:crypto";

const MODE_ALIASES = new Map([
  ["time", "time"],
  ["uhrzeit", "time"],
  ["clock", "time"],
  ["daily", "time"],
  ["daily-at", "time"],
  ["interval", "interval"],
  ["intervall", "interval"],
]);

const ALLOWED_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"];

/** Relative URL ("/api/…") = Aufruf am eigenen Server; unabhängig vom Port (4000/4040). */
export function isRelativeScheduleUrl(url) {
  return typeof url === "string" && url.startsWith("/") && !url.startsWith("//");
}

/** Relative URLs gegen die Basis des eigenen Servers (z. B. http://127.0.0.1:4040) auflösen. */
// Interne Endpunkte gibt es nur im EINFO-Server. Absolute Loopback-Adressen darauf
// (z. B. vom NUC übernommen: http://localhost:4000/api/internal/…) gehen daher immer an
// den eigenen Server – unabhängig vom dort konfigurierten Port (4000/4040).
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
export function isOwnInternalScheduleUrl(url) {
  try {
    const parsed = new URL(url);
    return ["http:", "https:"].includes(parsed.protocol) && LOOPBACK_HOSTS.has(parsed.hostname)
      && !parsed.username && !parsed.password && parsed.pathname.startsWith("/api/internal/");
  } catch { return false; }
}

export function resolveScheduleUrl(url, baseUrl) {
  if (baseUrl && isOwnInternalScheduleUrl(url)) {
    const parsed = new URL(url);
    return new URL(parsed.pathname + parsed.search, baseUrl).toString();
  }
  if (!isRelativeScheduleUrl(url)) return url;
  if (!baseUrl) throw new Error("Relative URL, aber keine Server-Basis-URL konfiguriert");
  return new URL(url, baseUrl).toString();
}

/** "fetch failed" um die eigentliche Ursache ergänzen (z. B. ECONNREFUSED 127.0.0.1:4000). */
export function describeFetchError(err) {
  const base = err?.name === "AbortError" ? "Zeitüberschreitung" : (err?.message || String(err));
  const c = err?.cause;
  if (!c) return base;
  const where = c.address ? ` ${c.address}${c.port ? `:${c.port}` : ""}` : "";
  const code = c.code || c.message || "";
  return code ? `${base} (${code}${where})` : base;
}

function normalizeBody(value) {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (["number", "boolean", "bigint"].includes(typeof value)) return String(value);
  if (typeof value === "object") {
    try {
      return JSON.stringify(value);
    } catch (_err) {
      return "";
    }
  }
  return "";
}

export function normalizeApiMode(value) {
  if (typeof value !== "string") return "interval";
  const normalized = value.trim().toLowerCase();
  if (MODE_ALIASES.has(normalized)) return MODE_ALIASES.get(normalized);
  return "interval";
}

export function normalizeTimeOfDay(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const match = trimmed.match(/^([01]?\d|2[0-3]):([0-5]\d)$/);
  if (!match) return null;
  const hh = match[1].padStart(2, "0");
  const mm = match[2].padStart(2, "0");
  return `${hh}:${mm}`;
}

function normalizeMethod(value) {
  if (typeof value !== "string") return "GET";
  const upper = value.trim().toUpperCase();
  return ALLOWED_METHODS.includes(upper) ? upper : "GET";
}

export function sanitizeApiScheduleEntry(entry, { defaultIntervalMinutes, minIntervalMinutes }) {
  const mode = normalizeApiMode(entry?.mode);
  const intervalRaw = Number(entry?.intervalMinutes ?? entry?.interval ?? defaultIntervalMinutes);
  const intervalMinutes = Number.isFinite(intervalRaw)
    ? Math.max(minIntervalMinutes, Math.floor(intervalRaw))
    : defaultIntervalMinutes;

  const methodInput = entry?.method ?? (entry?.body ? "POST" : "GET");
  const method = normalizeMethod(methodInput);

  return {
    id: typeof entry?.id === "string" && entry.id.trim() ? entry.id.trim() : crypto.randomUUID(),
    label: typeof entry?.label === "string" ? entry.label.trim() : "",
    url: typeof entry?.url === "string" ? entry.url.trim() : "",
    method,
    body: normalizeBody(entry?.body),
    mode,
    intervalMinutes,
    timeOfDay: mode === "time" ? normalizeTimeOfDay(entry?.timeOfDay ?? entry?.time ?? entry?.clock) : null,
    enabled: entry?.enabled === false ? false : true,
    // lastRunAt = letzter Versuch (auch bei Fehler) -> ein fehlgeschlagener Termin wird nicht jede Minute wiederholt
    lastRunAt: (() => {
      if(entry?.lastRunAt==null)return null;
      const ts = Number(entry.lastRunAt);
      return Number.isFinite(ts)&&ts>0 ? ts : null;
    })(),
    lastError: typeof entry?.lastError === "string" && entry.lastError ? entry.lastError.slice(0, 300) : null,
  };
}

export function validateApiScheduleEntry(entry, { minIntervalMinutes }) {
  if (!entry.url) return "URL fehlt.";
  try {
    // Relative URL ("/api/…") wird später gegen den eigenen Server aufgelöst
    const parsed = isRelativeScheduleUrl(entry.url) ? new URL(entry.url, "http://127.0.0.1") : new URL(entry.url);
    if (![`http:`, `https:`].includes(parsed.protocol)) {
      return "Nur http/https URLs erlaubt.";
    }
  } catch (_err) {
    return "Ungültige URL.";
  }

  if (!ALLOWED_METHODS.includes(entry.method)) return "Ungültige HTTP-Methode.";

  if (entry.mode === "time") {
    if (!entry.timeOfDay) return "Uhrzeit im Format HH:MM benötigt.";
  }
  if (entry.mode === "interval") {
    const minutes = Number(entry.intervalMinutes);
    if (!Number.isFinite(minutes) || minutes < minIntervalMinutes) {
      return `Intervall muss mindestens ${minIntervalMinutes} Minute(n) betragen.`;
    }
  }
  return null;
}

export function shouldCallApiNow(entry, { now = Date.now(), defaultIntervalMinutes, minIntervalMinutes }) {
  if (!entry?.enabled) return false;
  if (!entry.url) return false;
  const normalizedMode = normalizeApiMode(entry.mode);
  if (normalizedMode === "time") {
    const timeValue = normalizeTimeOfDay(entry.timeOfDay);
    if (!timeValue) return false;
    const [hh, mm] = timeValue.split(":").map((v) => Number(v));
    const target = new Date(now);
    target.setHours(hh, mm, 0, 0);
    const targetMs = target.getTime();
    const last = Number(entry.lastRunAt);
    if (now >= targetMs && (!Number.isFinite(last) || last < targetMs)) return true;
    return false;
  }

  const intervalMinutes = Number.isFinite(Number(entry.intervalMinutes))
    ? Math.max(minIntervalMinutes, Math.floor(entry.intervalMinutes))
    : defaultIntervalMinutes;
  const intervalMs = intervalMinutes * 60_000;
  const last = Number(entry.lastRunAt);
  if (!Number.isFinite(last)) return true;
  return now - last >= intervalMs;
}

async function callScheduledApi(entry, { fetchImpl, baseUrl, timeoutMs = 10_000 }) {
  if (typeof fetchImpl !== "function") {
    throw new Error("fetch nicht verfügbar");
  }
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const opts = { method: entry.method || "GET" };
    if (controller) opts.signal = controller.signal;
    if (entry.body && entry.method !== "GET") {
      opts.body = entry.body;
      opts.headers = { "Content-Type": "application/json" };
    }
    let res;
    try {
      res = await fetchImpl(resolveScheduleUrl(entry.url, baseUrl), opts);
    } catch (err) {
      throw new Error(describeFetchError(err), { cause: err });
    }
    if (!res?.ok) {
      throw new Error(`HTTP ${res?.status || ""}`.trim());
    }
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function createApiScheduleRunner({
  runBackground = fn => fn(),
  scheduleFile,
  configStore,
  defaultIntervalMinutes,
  minIntervalMinutes,
  sweepIntervalMs,
  appendError,
  readJson,
  writeJson,
  fetchImpl = globalThis?.fetch,
  nowProvider = () => Date.now(),
  baseUrl = "",          // eigener Server für relative URLs, z. B. http://127.0.0.1:4040
}) {
  let apiScheduleTimer = null;
  let apiScheduleRunning = false;

  const sanitize = (entry) => sanitizeApiScheduleEntry(entry, { defaultIntervalMinutes, minIntervalMinutes });

  function normalize(raw) {
    if(!Array.isArray(raw))throw Object.assign(new Error("Ungültiger Zeitplan"),{status:503});
    const seen=new Set();
    return raw.map(entry=>{
      const next=sanitize(entry);
      if(seen.has(next.id))throw Object.assign(new Error("Doppelte Zeitplan-ID"),{status:503});
      seen.add(next.id);
      return next;
    });
  }
  async function readApiSchedule() {
    return normalize(configStore?await configStore.get():await readJson(scheduleFile,[]));
  }
  async function updateApiSchedule(transform,actor) {
    if(configStore)return configStore.update(raw=>normalize(transform(normalize(raw))),actor);
    // Explicit injected storage for independent runner tests, never a runtime fallback.
    const next=normalize(transform(await readApiSchedule()));
    await writeJson(scheduleFile,next);
    return next;
  }

  async function runApiScheduleSweep() {
    if (apiScheduleRunning) return;
    apiScheduleRunning = true;
    try {
      const schedules = await readApiSchedule();
      if (!schedules.length) return;
      const now = nowProvider();
      let changed = false;
      const outcomes = new Map();
      for (const entry of schedules) {
        const normalized = sanitize(entry);
        if (shouldCallApiNow(normalized, { now, defaultIntervalMinutes, minIntervalMinutes })) {
          try {
            await callScheduledApi(normalized, { fetchImpl, baseUrl });
            normalized.lastError = null;
          } catch (err) {
            normalized.lastError = err?.message || String(err);
            await appendError("api-schedule/call", err, { id: normalized.id, url: normalized.url });
          }
          // Auch ein Fehlschlag zählt als Lauf: Uhrzeit-Einträge höchstens 1× pro Tag, Intervall-Einträge
          // erst nach dem Intervall erneut (vorher: Wiederholung bei jedem Durchlauf, also jede Minute).
          normalized.lastRunAt = now;
          changed = true;
        }
        if(JSON.stringify(entry)!==JSON.stringify(normalized))outcomes.set(entry.id,{before:entry,after:normalized});
      }
      if (changed) {
        await updateApiSchedule(current=>current.map(entry=>{
          const result=outcomes.get(entry.id);
          return result&&JSON.stringify(result.before)===JSON.stringify(entry)?result.after:entry;
        }),"system:api-schedule");
      }
    } finally {
      apiScheduleRunning = false;
    }
  }

  function clearApiScheduleTimer() {
    if (apiScheduleTimer) {
      clearInterval(apiScheduleTimer);
      apiScheduleTimer = null;
    }
  }

  async function startApiScheduleTimer({ immediate = false } = {}) {
    clearApiScheduleTimer();
    const runner = async () => {
      try {
        await runBackground(runApiScheduleSweep);
      } catch (err) {
        await appendError("api-schedule/run", err);
      }
    };
    apiScheduleTimer = setInterval(runner, sweepIntervalMs);
    apiScheduleTimer.unref?.();
    if (immediate) await runner();
  }

  return {
    readApiSchedule,
    updateApiSchedule,
    runApiScheduleSweep,
    startApiScheduleTimer,
    clearApiScheduleTimer,
    sanitize,
  };
}

