// client/src/hooks/useSpeechInput.js
//
// Spracheingabe für Textfelder mit zwei Wegen (pro Rolle im Adminpanel freigegeben):
//   "browser": Web Speech API, nur LOKAL im Browser (processLocally) – es gehen keine Audiodaten
//              an Dritte. Ohne lokale Erkennung (Firefox, alte Chrome/Edge) wird der Weg nicht angeboten,
//              außer der Admin erlaubt ausdrücklich die Cloud-Erkennung (requireLocal = false).
//   "whisper": Aufnahme per MediaRecorder -> WAV 16 kHz -> POST /api/speech/transcribe (whisper.cpp am Server)
// Bei Fehlern des bevorzugten Weges wird, falls freigegeben, automatisch der andere versucht.

import { useCallback, useEffect, useRef, useState } from "react";
import { blobToPcm16k, encodeWav, splitPcm } from "../utils/wavEncoder.js";
import { getMicId, openMic, peakLevel } from "../utils/micSelect.js";

// Unter diesem Spitzenpegel enthält die Aufnahme praktisch nur Stille (falsches/stummes Mikrofon).
// Whisper würde daraus Phantomtexte wie "Danke." oder "[MUSIK]" machen – deshalb gar nicht erst senden.
const MIN_PEAK = 0.02;
const NO_SIGNAL = "Kein Signal vom Mikrofon – anderes Mikrofon wählen (Zahnrad neben „Sprechen“) oder Eingangspegel im System prüfen.";

const CONFIG_TTL_MS = 15000;
let cfgCache = { at: 0, value: null, inflight: null };

async function loadSpeechConfig(force = false) {
  const now = Date.now();
  if (!force && cfgCache.value && now - cfgCache.at < CONFIG_TTL_MS) return cfgCache.value;
  if (!cfgCache.inflight) {
    cfgCache.inflight = fetch("/api/speech/config", { credentials: "include", cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null)
      .then((v) => { cfgCache = { at: Date.now(), value: v?.ok ? v : { browser: false, whisper: false }, inflight: null }; return cfgCache.value; });
  }
  return cfgCache.inflight;
}

function getRecognitionCtor() {
  return typeof window !== "undefined" ? window.SpeechRecognition || window.webkitSpeechRecognition || null : null;
}

/** Kann der Browser Sprache lokal erkennen? (processLocally ab Chrome/Edge 139) */
function browserSupportsLocal(Ctor) {
  try { return !!Ctor && "processLocally" in new Ctor(); } catch { return false; }
}

const ERRORS = {
  "not-allowed": "Mikrofon-Zugriff verweigert (Browser-Berechtigung prüfen).",
  "service-not-allowed": "Spracherkennung im Browser nicht erlaubt.",
  "language-not-supported": "Sprache wird vom lokalen Browser-Modell nicht unterstützt.",
  "audio-capture": "Kein Mikrofon gefunden.",
  network: "Spracherkennung im Browser nicht erreichbar.",
};

async function postWav(pcm) {
  const res = await fetch("/api/speech/transcribe", {
    method: "POST", credentials: "include", headers: { "Content-Type": "audio/wav" }, body: new Blob([encodeWav(pcm)], { type: "audio/wav" }),
  });
  const data = await res.json().catch(() => ({}));
  return { res, data };
}

// Eine Aufnahme transkribieren. Weist ein Proxy den Upload als zu groß ab (nginx-Standard 1 MB ≈ 30 s),
// wird die Aufnahme in Teile von ca. 24 s geschickt und der Text zusammengesetzt.
async function transcribePcm(pcm) {
  const first = await postWav(pcm);
  if (first.res.ok && first.data.ok) return first.data.text || "";
  if (first.res.status !== 413 || pcm.length <= 24 * 16000) throw new Error(first.data.error || `Fehler ${first.res.status}`);
  const parts = [];
  for (const piece of splitPcm(pcm, 24)) {
    const { res, data } = await postWav(piece);
    if (!res.ok || !data.ok) throw new Error(data.error || `Fehler ${res.status}`);
    if (data.text) parts.push(data.text);
  }
  return parts.join(" ");
}

// Callbacks:
//   onText(text)    – endgültig erkannter Text (Browser: je Äußerung, Whisper: gesamte Aufnahme)
//   onInterim(text) – vorläufiger Text der laufenden Äußerung (nur Browser), wird laufend ersetzt
//   onEnd()         – Diktat beendet (Live-Text bleibt stehen, nichts mehr ersetzen)
export default function useSpeechInput({ onText, onInterim, onEnd } = {}) {
  const [cfg, setCfg] = useState(null);
  const [state, setState] = useState("idle"); // idle | listening | processing
  const [error, setError] = useState("");
  const [activeMode, setActiveMode] = useState(null);

  const cbRef = useRef({ onText, onInterim, onEnd });
  cbRef.current = { onText, onInterim, onEnd };
  const recRef = useRef(null);
  const browserStreamRef = useRef(null); // Stream des gewählten Mikrofons für die Browser-Erkennung
  const mediaRef = useRef({ recorder: null, stream: null, chunks: [], timer: null });
  const stoppedByUser = useRef(false);

  useEffect(() => {
    let alive = true;
    const refresh = (force) => loadSpeechConfig(force).then((c) => alive && setCfg(c));
    refresh(false);
    const onFocus = () => refresh(false);
    window.addEventListener("focus", onFocus);
    return () => { alive = false; window.removeEventListener("focus", onFocus); };
  }, []);

  const Ctor = getRecognitionCtor();
  // Welche Wege sind für diese Konfiguration nutzbar? (Reihenfolge = Versuchsreihenfolge)
  const computeModes = useCallback((c) => {
    if (!c) return [];
    const browserOk = !!c.browser && !!Ctor && (browserSupportsLocal(Ctor) || c.browserRequireLocal === false);
    const whisperOk = !!c.whisper && !!c.whisperReady && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== "undefined";
    const modes = [];
    if (c.preferred === "whisper") { if (whisperOk) modes.push("whisper"); if (browserOk) modes.push("browser"); }
    else { if (browserOk) modes.push("browser"); if (whisperOk) modes.push("whisper"); }
    return modes;
  }, [Ctor]);
  const available = computeModes(cfg).length > 0;

  const cleanupMedia = () => {
    const m = mediaRef.current;
    clearTimeout(m.timer);
    m.stream?.getTracks().forEach((t) => t.stop());
    mediaRef.current = { recorder: null, stream: null, chunks: [], timer: null };
  };

  const startBrowser = useCallback(async (cfg) => {
    const rec = new Ctor();
    rec.lang = cfg.lang || "de-DE";
    rec.continuous = true;
    rec.interimResults = true;
    // Lokal erzwingen, wenn der Admin es verlangt (Standard: Audio bleibt im Browser).
    // Ist die Cloud-Erkennung ausdrücklich erlaubt, entscheidet der Browser selbst (kein Zwang, kein Paket-Check).
    const forceLocal = cfg.browserRequireLocal !== false;
    if (forceLocal && "processLocally" in rec) rec.processLocally = true;
    // Sprachpaket für lokale Erkennung ggf. einmalig nachladen (Chrome/Edge)
    if (forceLocal && "processLocally" in rec && typeof Ctor.available === "function") {
      try {
        const opts = { langs: [rec.lang], processLocally: true };
        const st = await Ctor.available(opts);
        if (st === "unavailable") throw Object.assign(new Error("lang"), { speech: "language-not-supported" });
        if (st === "downloadable" && typeof Ctor.install === "function") await Ctor.install(opts);
      } catch (e) { if (e?.speech) throw e; /* API weicht ab: einfach versuchen */ }
    }
    await new Promise((resolve, reject) => {
      let started = false;
      rec.onstart = () => { started = true; resolve(); };
      rec.onresult = (ev) => {
        let interim = "";
        for (let i = ev.resultIndex; i < ev.results.length; i++) {
          const t = ev.results[i][0]?.transcript || "";
          if (ev.results[i].isFinal) { const x = t.trim(); if (x) cbRef.current.onText?.(x); } else interim += t;
        }
        cbRef.current.onInterim?.(interim.trim());
      };
      rec.onerror = (ev) => {
        const code = ev.error;
        if (code === "no-speech" || code === "aborted") return;
        if (!started) return reject(Object.assign(new Error(code), { speech: code }));
        setError(ERRORS[code] || `Spracherkennung: ${code}`);
      };
      rec.onend = () => {
        browserStreamRef.current?.getTracks().forEach((t) => t.stop());
        browserStreamRef.current = null;
        // Nicht mehr onInterim("") – sonst würde der live im Feld stehende Text wieder gelöscht.
        cbRef.current.onEnd?.();
        recRef.current = null;
        setState((s) => (s === "listening" ? "idle" : s));
        if (!started) reject(Object.assign(new Error("end"), { speech: "network" }));
      };
      recRef.current = rec;
      (async () => {
        // Gewähltes Mikrofon an die Browser-Erkennung übergeben (start(MediaStreamTrack), neuere Chrome/Edge).
        // Kann der Browser das nicht, nimmt er das Standard-Mikrofon des Systems.
        let track = null;
        if (getMicId() && navigator.mediaDevices?.getUserMedia) {
          try { const st = await openMic(); browserStreamRef.current = st; track = st.getAudioTracks()[0] || null; } catch { /* Standard */ }
        }
        try {
          if (track) {
            try { rec.start(track); return; } catch { browserStreamRef.current?.getTracks().forEach((t) => t.stop()); browserStreamRef.current = null; }
          }
          rec.start();
        } catch (e) { reject(e); }
      })();
    });
  }, [Ctor]);

  const startWhisper = useCallback(async (cfg) => {
    if (!window.isSecureContext) throw Object.assign(new Error("insecure"), { speech: "insecure" });
    const stream = await openMic(); // gewähltes Mikrofon (sonst Standard)
    const mime = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"].find((t) => MediaRecorder.isTypeSupported?.(t));
    const recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    const m = { recorder, stream, chunks: [], timer: null };
    mediaRef.current = m;
    recorder.ondataavailable = (e) => { if (e.data?.size) m.chunks.push(e.data); };
    recorder.onstop = async () => {
      const blob = new Blob(m.chunks, { type: recorder.mimeType || "audio/webm" });
      cleanupMedia();
      if (stoppedByUser.current === "cancel" || blob.size < 2000) { cbRef.current.onEnd?.(); setState("idle"); return; }
      setState("processing");
      try {
        const pcm = await blobToPcm16k(blob);
        if (peakLevel(pcm) < MIN_PEAK) { setError(NO_SIGNAL); return; }
        const text = await transcribePcm(pcm);
        if (text) cbRef.current.onText?.(text);
        else setError("Keine Sprache erkannt – näher ans Mikrofon oder anderes Mikrofon wählen.");
      } catch (e) {
        setError(`Whisper: ${e.message}`);
      } finally {
        cbRef.current.onEnd?.();
        setState("idle");
      }
    };
    recorder.start();
    m.timer = setTimeout(() => stop(), (cfg.maxSeconds || 120) * 1000);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const stop = useCallback((cancel = false) => {
    stoppedByUser.current = cancel ? "cancel" : true;
    try { recRef.current?.stop(); } catch { /* schon beendet */ }
    const rec = mediaRef.current.recorder;
    if (rec && rec.state !== "inactive") { try { rec.stop(); } catch { /* weg */ } }
  }, []);

  const start = useCallback(async () => {
    setError("");
    stoppedByUser.current = false;
    const fresh = await loadSpeechConfig(true); // Admin-Änderungen sofort berücksichtigen
    setCfg(fresh);
    const modes = computeModes(fresh);
    if (!modes.length) { setError("Spracheingabe ist nicht verfügbar."); return; }
    setState("listening");
    let lastErr = null;
    for (const mode of modes) {
      try {
        setActiveMode(mode);
        if (mode === "browser") await startBrowser(fresh); else await startWhisper(fresh);
        return;
      } catch (e) {
        lastErr = e;
        cleanupMedia();
      }
    }
    setState("idle");
    const code = lastErr?.speech || lastErr?.name;
    setError(
      code === "insecure" ? "Mikrofon nur über HTTPS (oder localhost) möglich."
        : code === "NotAllowedError" ? ERRORS["not-allowed"]
        : code === "NotFoundError" ? ERRORS["audio-capture"]
        : ERRORS[code] || lastErr?.message || "Spracheingabe konnte nicht gestartet werden."
    );
  }, [computeModes, startBrowser, startWhisper]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => () => { stop(true); cleanupMedia(); }, [stop]);

  return { available, state, error, activeMode, start, stop, clearError: () => setError("") };
}
