// server/utils/speechConfig.js
//
// Konfiguration der Spracheingabe (Browser-Erkennung + Whisper-Dienst):
// Defaults, Bereinigung (Admin-API) und Rollen-Freigabe. Reine Funktionen ohne I/O.

export const DEFAULT_SPEECH_CONFIG = Object.freeze({
  version: 1,
  // Bei Rollen mit beiden Wegen wird dieser zuerst versucht (Rückfall auf den anderen)
  preferred: "browser",
  browser: { requireLocal: true, lang: "de-DE" },
  // Audiodateien (Funk-Mitschnitte, Sprachmemos) -> Text zum Übernehmen; braucht Whisper + ffmpeg
  files: { maxMB: 50, maxMinutes: 30 },
  whisper: {
    enabled: false,        // Dienst an/aus (wird beim Serverstart automatisch gestartet)
    model: "small",
    threads: 4,
    language: "de",
    prompt: "",            // Anfangs-Prompt mit Fachbegriffen (Ortsnamen, Fahrzeugkürzel)
    port: 8178,
    maxSeconds: 120,       // längste erlaubte Aufnahme
    maxQueue: 8,           // wartende Aufträge, darüber HTTP 429
    live: true,            // Live-Diktat: Aufnahme an Sprechpausen in Blöcke teilen, Text erscheint laufend
    liveSilenceMs: 700,    // so lange Pause beendet einen Block
    liveMaxSeconds: 15,    // spätestens nach so vielen Sekunden wird ein Block abgeschickt
  },
  roles: {},               // { "<Rollen-ID>": { browser: bool, whisper: bool, files: bool } }
});

const clampInt = (v, min, max, dflt) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : dflt;
};
const str = (v, max, dflt = "") => (typeof v === "string" ? v.trim().slice(0, max) : dflt);

export function sanitizeSpeechConfig(input) {
  const src = input && typeof input === "object" ? input : {};
  const d = DEFAULT_SPEECH_CONFIG;
  const b = src.browser && typeof src.browser === "object" ? src.browser : {};
  const w = src.whisper && typeof src.whisper === "object" ? src.whisper : {};
  const f = src.files && typeof src.files === "object" ? src.files : {};

  const model = str(w.model, 40, d.whisper.model);
  const language = str(w.language, 8, d.whisper.language).toLowerCase();
  const lang = str(b.lang, 16, d.browser.lang);

  const roles = {};
  if (src.roles && typeof src.roles === "object") {
    for (const [id, v] of Object.entries(src.roles)) {
      const key = String(id).trim().slice(0, 60);
      if (!key || !v || typeof v !== "object") continue;
      const entry = { browser: v.browser === true, whisper: v.whisper === true, files: v.files === true };
      if (entry.browser || entry.whisper || entry.files) roles[key] = entry;
    }
  }

  return {
    version: 1,
    preferred: src.preferred === "whisper" ? "whisper" : "browser",
    browser: {
      requireLocal: b.requireLocal !== false, // nur ausdrücklich false erlaubt Cloud-Erkennung
      lang: /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})?$/.test(lang) ? lang : d.browser.lang,
    },
    files: {
      maxMB: clampInt(f.maxMB, 1, 200, d.files.maxMB),
      maxMinutes: clampInt(f.maxMinutes, 1, 120, d.files.maxMinutes),
    },
    whisper: {
      enabled: w.enabled === true,
      model: /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(model) ? model : d.whisper.model,
      threads: clampInt(w.threads, 1, 32, d.whisper.threads),
      language: language === "auto" || /^[a-z]{2,3}$/.test(language) ? language : d.whisper.language,
      prompt: str(w.prompt, 500),
      port: clampInt(w.port, 1024, 65535, d.whisper.port),
      maxSeconds: clampInt(w.maxSeconds, 5, 300, d.whisper.maxSeconds),
      maxQueue: clampInt(w.maxQueue, 1, 50, d.whisper.maxQueue),
      live: w.live !== false, // Standard an; nur ausdrücklich false schaltet ab (auch für Bestandskonfigurationen)
      liveSilenceMs: clampInt(w.liveSilenceMs, 300, 3000, d.whisper.liveSilenceMs),
      // max. 30 s: ein Block bleibt so unter dem nginx-Standardlimit von 1 MB (30 s * 32 KB/s)
      liveMaxSeconds: clampInt(w.liveMaxSeconds, 5, 30, d.whisper.liveMaxSeconds),
    },
    roles,
  };
}

/** Welche Wege darf dieser Benutzer nutzen? (Vereinigung über alle seine Rollen) */
export function speechAccessForUser(config, user, hasRole) {
  const out = { browser: false, whisper: false, files: false };
  if (!user || !config?.roles) return out;
  for (const [roleId, perm] of Object.entries(config.roles)) {
    if (!hasRole(user, roleId)) continue;
    if (perm.browser) out.browser = true;
    if (perm.whisper) out.whisper = true;
    if (perm.files) out.files = true;
  }
  return out;
}

/** Zeitlimit für eine Transkription: 2x Echtzeit + 60 s Reserve (CPU, große Modelle, parallele KI), mind. 2 min */
export function inferenceTimeoutMs(maxSeconds) {
  return Math.max(120_000, Math.round(maxSeconds) * 2000 + 60_000);
}

/** Kontext eines Live-Blocks (Header X-Speech-Context, URL-kodiert) -> bereinigter Text, max. 200 Zeichen */
export function parseSpeechContext(raw) {
  if (typeof raw !== "string" || !raw) return "";
  let text;
  try { text = decodeURIComponent(raw.slice(0, 2000)); } catch { return ""; }
  // Steuerzeichen entfernen, Leerraum zusammenfassen; nur das Ende ist für Whisper relevant
  return text.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(-200);
}

/** Anfangs-Prompt für whisper.cpp: Fachbegriffe aus dem Adminpanel + bisher erkannter Text */
export function buildWhisperPrompt(basePrompt, context) {
  return [basePrompt, context].map((x) => (x || "").trim()).filter(Boolean).join(" ");
}

/** Änderungen, die einen Neustart des laufenden Whisper-Prozesses erfordern */
export function whisperNeedsRestart(prev, next) {
  return ["model", "threads", "port", "language"].some((k) => prev.whisper[k] !== next.whisper[k]);
}
