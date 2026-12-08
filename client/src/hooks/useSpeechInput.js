// client/src/hooks/useSpeechInput.js
//
// Spracheingabe für Textfelder mit zwei Wegen (pro Rolle im Adminpanel freigegeben):
//   "browser": Web Speech API, nur LOKAL im Browser (processLocally) – es gehen keine Audiodaten
//              an Dritte. Ohne lokale Erkennung (Firefox, alte Chrome/Edge) wird der Weg nicht angeboten,
//              außer der Admin erlaubt ausdrücklich die Cloud-Erkennung (requireLocal = false).
//   "whisper": Aufnahme per MediaRecorder -> WAV 16 kHz -> POST /api/speech/transcribe (whisper.cpp am Server)
//              Live-Modus (Adminpanel): Aufnahme wird an Sprechpausen in Blöcke geteilt, jeder Block wird
//              sofort erkannt – der Text erscheint satzweise schon während des Sprechens.
// Bei Fehlern des bevorzugten Weges wird, falls freigegeben, automatisch der andere versucht.

import { useCallback, useEffect, useRef, useState } from "react";
import { blobToPcm16k, encodeWav, resampleTo16k, splitPcm } from "../utils/wavEncoder.js";
import { startLiveChunker } from "../utils/liveChunker.js";
import { getMicId, openMic, peakLevel } from "../utils/micSelect.js";

// Unter diesem Spitzenpegel enthält die Aufnahme praktisch nur Stille (falsches/stummes Mikrofon).
// Whisper würde daraus Phantomtexte wie "Danke." oder "[MUSIK]" machen – deshalb gar nicht erst senden.
const MIN_PEAK = 0.02;
const NO_SIGNAL = "Kein Signal vom Mikrofon – anderes Mikrofon wählen (Zahnrad neben „Sprechen“) oder Eingangspegel im System prüfen.";

const NO_SIGNAL_MS = 3000; // so lange ohne Signal -> Live-Warnung "Kein Signal"

// Spitzenpegel (linear 0..1) -> Anzeige 0..1 über -60 dB … 0 dB (wirkt natürlicher als linear)
const toMeter = (p) => Math.max(0, Math.min(1, (20 * Math.log10(Math.max(p, 1e-6)) + 60) / 60));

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

/** Freigaben/Limits des angemeldeten Benutzers (für Komponenten ohne Mikrofon, z. B. Audiodatei-Import) */
export function useSpeechConfig() {
  const [cfg, setCfg] = useState(null);
  useEffect(() => {
    let alive = true;
    const refresh = () => loadSpeechConfig(false).then((c) => alive && setCfg(c));
    refresh();
    window.addEventListener("focus", refresh);
    return () => { alive = false; window.removeEventListener("focus", refresh); };
  }, []);
  return cfg;
}

function getRecognitionCtor() {
  return typeof window !== "undefined" ? window.SpeechRecognition || window.webkitSpeechRecognition || null : null;
}

/** Kann der Browser Sprache lokal erkennen? (processLocally ab Chrome/Edge 139) */
function browserSupportsLocal(Ctor) {
  try { return !!Ctor && "processLocally" in new Ctor(); } catch { return false; }
}

// Kandidaten für die lokale Erkennung: konfigurierte Sprache zuerst, dann Varianten derselben Sprache.
// Manche Browser haben z. B. nur "de-DE" oder nur "de" als lokales Paket, nicht aber "de-AT".
function langCandidates(lang) {
  const first = lang || "de-DE";
  const base = first.split("-")[0].toLowerCase();
  const list = [first];
  if (base === "de") list.push("de-DE", "de-AT", "de-CH");
  list.push(base);
  return [...new Set(list)];
}

const ERRORS = {
  "not-allowed": "Mikrofon-Zugriff verweigert (Browser-Berechtigung prüfen).",
  "service-not-allowed": "Spracherkennung im Browser nicht erlaubt.",
  "language-not-supported":
    "Dieser Browser hat kein lokales Sprachmodell für die eingestellte Sprache ({lang}) (z. B. Chrome auf Android). " +
    "Spracheingabe hier nur mit Whisper möglich – bitte den Admin, Whisper für diese Rolle freizugeben.",
  "audio-capture": "Kein Mikrofon gefunden.",
  network: "Spracherkennung im Browser nicht erreichbar.",
};

// Fehlertext; {lang} = eingestellte Sprache (nicht fest „Deutsch“ – der Admin kann z. B. en-US einstellen)
function errorText(code, lang) {
  const t = ERRORS[code];
  return t ? t.replace("{lang}", lang || "de-DE") : "";
}

// Kontext für Live-Blöcke: Ende des bisher erkannten Textes (hilft Whisper bei Schreibweise und Satzfluss)
const CONTEXT_CHARS = 200;

async function postWav(pcm, context = "") {
  const headers = { "Content-Type": "audio/wav" };
  // Header sind nur ASCII-sicher -> URL-kodiert übertragen
  if (context) headers["X-Speech-Context"] = encodeURIComponent(context.slice(-CONTEXT_CHARS));
  const res = await fetch("/api/speech/transcribe", {
    method: "POST", credentials: "include", headers, body: new Blob([encodeWav(pcm)], { type: "audio/wav" }),
  });
  const data = await res.json().catch(() => ({}));
  return { res, data };
}

// Eine Aufnahme transkribieren. Weist ein Proxy den Upload als zu groß ab (nginx-Standard 1 MB ≈ 30 s),
// wird die Aufnahme in Teile von ca. 24 s geschickt und der Text zusammengesetzt.
async function transcribePcm(pcm, context = "") {
  const first = await postWav(pcm, context);
  if (first.res.ok && first.data.ok) return first.data.text || "";
  if (first.res.status !== 413 || pcm.length <= 24 * 16000) throw new Error(first.data.error || `Fehler ${first.res.status}`);
  const parts = [];
  for (const piece of splitPcm(pcm, 24)) {
    const { res, data } = await postWav(piece, context);
    if (!res.ok || !data.ok) throw new Error(data.error || `Fehler ${res.status}`);
    if (data.text) parts.push(data.text);
  }
  return parts.join(" ");
}

// Callbacks:
//   onText(text)    – endgültig erkannter Text (Browser: je Äußerung, Whisper: gesamte Aufnahme bzw. je Live-Block)
//   onInterim(text) – vorläufiger Text der laufenden Äußerung (nur Browser), wird laufend ersetzt
//   onEnd()         – Diktat beendet (Live-Text bleibt stehen, nichts mehr ersetzen)
export default function useSpeechInput({ onText, onInterim, onEnd } = {}) {
  const [cfg, setCfg] = useState(null);
  const [state, setState] = useState("idle"); // idle | listening | processing
  const [error, setError] = useState("");
  const [activeMode, setActiveMode] = useState(null);
  // Live-Rückmeldung während der Aufnahme
  const [level, setLevel] = useState(0);          // Pegel 0..1 für die Anzeige
  const [noSignal, setNoSignal] = useState(false); // seit NO_SIGNAL_MS kein Ton vom Mikrofon
  const [heard, setHeard] = useState("none");      // Browser: none | sound | speech
  const meterRef = useRef(null);
  const meterSession = useRef(0); // verhindert, dass eine verspätet gestartete Anzeige weiterläuft

  const cbRef = useRef({ onText, onInterim, onEnd });
  cbRef.current = { onText, onInterim, onEnd };
  const recRef = useRef(null);
  const browserStreamRef = useRef(null); // Stream des gewählten Mikrofons für die Browser-Erkennung
  const mediaRef = useRef({ recorder: null, stream: null, chunks: [], timer: null, finish: null });
  const stoppedByUser = useRef(false);
  const pendingLiveRef = useRef(null);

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

  // ---- Pegelanzeige -------------------------------------------------------------
  // Misst den Mikrofon-Pegel mit einem AnalyserNode (nur lokal im Browser, nichts geht an den Server).
  // Ohne eigenen Stream (Browser-Erkennung mit Standard-Mikrofon) wird das Mikrofon parallel geöffnet.
  // Die Anzeige wird höchstens alle 100 ms aktualisiert (wenige Re-Renders).
  const killMeter = () => {
    meterSession.current++;
    const m = meterRef.current;
    meterRef.current = null;
    if (m) {
      cancelAnimationFrame(m.raf);
      try { m.ctx.close(); } catch { /* schon zu */ }
      m.own?.getTracks().forEach((t) => t.stop());
    }
  };
  const stopMeter = () => { killMeter(); setLevel(0); setNoSignal(false); setHeard("none"); };

  const startMeter = async (stream) => {
    killMeter(); // "heard" nicht zurücksetzen – der Browser kann schon Ton gemeldet haben
    const session = meterSession.current;
    let own = null;
    try {
      if (!stream) { own = await openMic(); stream = own; }
      if (session !== meterSession.current) { own?.getTracks().forEach((t) => t.stop()); return; } // Aufnahme schon beendet
      const Ctx = window.AudioContext || window.webkitAudioContext;
      const ctx = new Ctx();
      if (ctx.state === "suspended") await ctx.resume().catch(() => {});
      // Ohne laufenden AudioContext liefert der Analyser nur Nullen -> keine falsche "Kein Signal"-Warnung
      if (ctx.state !== "running" || session !== meterSession.current) { ctx.close().catch(() => {}); own?.getTracks().forEach((t) => t.stop()); return; }
      const an = ctx.createAnalyser();
      an.fftSize = 1024;
      ctx.createMediaStreamSource(stream).connect(an);
      const buf = new Float32Array(an.fftSize);
      const m = { ctx, own, raf: 0 };
      meterRef.current = m;
      let lastSignal = performance.now(), lastUi = 0, hold = 0;
      const tick = (now) => {
        if (meterRef.current !== m) return;
        an.getFloatTimeDomainData(buf);
        let p = 0;
        for (let i = 0; i < buf.length; i++) { const a = Math.abs(buf[i]); if (a > p) p = a; }
        if (p >= MIN_PEAK) lastSignal = now;
        hold = Math.max(p, hold * 0.85); // sanft abfallen statt flackern
        if (now - lastUi > 100) { lastUi = now; setLevel(toMeter(hold)); setNoSignal(now - lastSignal > NO_SIGNAL_MS); }
        m.raf = requestAnimationFrame(tick);
      };
      m.raf = requestAnimationFrame(tick);
    } catch {
      own?.getTracks().forEach((t) => t.stop()); // Anzeige ist Zusatz – Aufnahme läuft trotzdem
    }
  };

  const cleanupMedia = () => {
    const m = mediaRef.current;
    clearTimeout(m.timer);
    m.stream?.getTracks().forEach((t) => t.stop());
    mediaRef.current = { recorder: null, stream: null, chunks: [], timer: null, finish: null };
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
    // Lokales Sprachpaket suchen und ggf. einmalig nachladen (Chrome/Edge).
    // Alle deutschen Varianten probieren, bevor aufgegeben wird; die erste nutzbare wird verwendet.
    if (forceLocal && "processLocally" in rec && typeof Ctor.available === "function") {
      // 1. Nur abfragen (braucht keine Nutzeraktion): bereits vorhandenes Paket bevorzugen
      const states = [];
      let apiError = false;
      for (const lang of langCandidates(rec.lang)) {
        try { states.push([lang, await Ctor.available({ langs: [lang], processLocally: true })]); }
        catch { apiError = true; break; } // API weicht ab: einfach mit der konfigurierten Sprache versuchen
      }
      let chosen = states.find(([, st]) => st === "available")?.[0] || null;
      // 2. Höchstens EIN install(): er verbraucht die Nutzeraktion (Klick); ein zweiter würde mit
      //    NotAllowedError scheitern. Daher nur die erste herunterladbare Variante nachladen.
      if (!chosen && !apiError && typeof Ctor.install === "function") {
        const dl = states.find(([, st]) => st === "downloadable" || st === "downloading");
        if (dl) {
          try { if ((await Ctor.install({ langs: [dl[0]], processLocally: true })) !== false) chosen = dl[0]; }
          catch { /* Installation abgelehnt/fehlgeschlagen -> unten Meldung */ }
        }
      }
      if (chosen) rec.lang = chosen;
      else if (!apiError) throw Object.assign(new Error("lang"), { speech: "language-not-supported" });
    }
    await new Promise((resolve, reject) => {
      let started = false;
      rec.onstart = () => { started = true; resolve(); };
      // Rückmeldung des Browsers: Ton bzw. Sprache wird gehört
      rec.onsoundstart = () => setHeard("sound");
      rec.onspeechstart = () => setHeard("speech");
      rec.onspeechend = () => setHeard("sound");
      rec.onsoundend = () => setHeard("none");
      rec.onresult = (ev) => {
        let interim = "";
        setHeard("speech");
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
        setError(errorText(code, rec.lang) || `Spracherkennung: ${code}`);
      };
      rec.onend = () => {
        stopMeter();
        browserStreamRef.current?.getTracks().forEach((t) => t.stop());
        browserStreamRef.current = null;
        // Nicht mehr onInterim("") – sonst würde der live im Feld stehende Text wieder gelöscht.
        cbRef.current.onEnd?.();
        recRef.current = null;
        setState((s) => (s === "listening" ? "idle" : s));
        // Vom Nutzer vor dem Start beendet: kein Fehler und kein Rückfall auf Whisper
        if (!started) { if (stoppedByUser.current) resolve(); else reject(Object.assign(new Error("end"), { speech: "network" })); }
      };
      recRef.current = rec;
      (async () => {
        // Gewähltes Mikrofon an die Browser-Erkennung übergeben (start(MediaStreamTrack), neuere Chrome/Edge).
        // Kann der Browser das nicht, nimmt er das Standard-Mikrofon des Systems.
        let track = null;
        if (getMicId() && navigator.mediaDevices?.getUserMedia) {
          try { const st = await openMic(); browserStreamRef.current = st; track = st.getAudioTracks()[0] || null; } catch { /* Standard */ }
        }
        // Während das Mikrofon geöffnet wurde, hat der Nutzer "Stopp" geklickt (oder das Feld wurde
        // geschlossen): nicht mehr starten, Mikrofon wieder freigeben (Codex-Review).
        if (stoppedByUser.current) {
          browserStreamRef.current?.getTracks().forEach((t) => t.stop());
          browserStreamRef.current = null;
          recRef.current = null;
          setState("idle");
          resolve();
          return;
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

  // Live-Modus: Blöcke an Sprechpausen, der Reihe nach an Whisper (je Benutzer nur eine Transkription
  // gleichzeitig am Server – deshalb strikt nacheinander). Text jedes Blocks geht sofort an onText.
  const startWhisperLive = async (cfg, stream) => {
    let chain = Promise.resolve();
    let context = "";
    let anySignal = false, anyText = false, cancelled = false, failed = "";
    const send = (block, rate) => {
      chain = chain.then(async () => {
        if (cancelled) return;
        const pcm = await resampleTo16k(block, rate);
        if (cancelled || stoppedByUser.current === "cancel" || peakLevel(pcm) < MIN_PEAK) return; // nur Rauschen -> nicht senden
        anySignal = true;
        try {
          const text = await transcribePcm(pcm, context);
          if (cancelled || !text) return;
          anyText = true;
          context = (context + " " + text).slice(-CONTEXT_CHARS);
          cbRef.current.onText?.(text);
        } catch (e) {
          failed = e.message; // weiterdiktieren – der nächste Block kann wieder klappen
          setError(`Whisper: ${e.message}`);
        }
      });
    };
    let chunker;
    const pending = {controller: new AbortController(), stream};
    pendingLiveRef.current = pending;
    try {
      chunker = await startLiveChunker(stream, { silenceMs: cfg.liveSilenceMs || 700, maxSeconds: cfg.liveMaxSeconds || 15, onChunk: send, signal: pending.controller.signal });
    } catch (e) {
      stream.getTracks().forEach((t) => t.stop());
      throw e;
    } finally { if (pendingLiveRef.current === pending) pendingLiveRef.current = null; }
    // Stopp/Unmount während AudioContext.resume(): keine Aufnahme mehr installieren.
    if (!chunker || pending.controller.signal.aborted || stoppedByUser.current) {
      cancelled = true;
      try { chunker?.stop({ flush: false }); }
      finally { stream.getTracks().forEach((t) => t.stop()); }
      setState("idle");
      return;
    }
    const m = { recorder: null, stream, chunks: [], timer: null, finish: null };
    mediaRef.current = m;
    let finished = false;
    m.finish = async () => {
      if (finished) return;
      finished = true;
      cancelled = stoppedByUser.current === "cancel";
      chunker.stop({ flush: !cancelled }); // letzten Block noch ausliefern
      stopMeter();
      cleanupMedia();
      setState(cancelled ? "idle" : "processing");
      try { await chain; } finally {
        if (!cancelled && !failed) {
          if (!anySignal) setError(NO_SIGNAL);
          else if (!anyText) setError("Keine Sprache erkannt – näher ans Mikrofon oder anderes Mikrofon wählen.");
        }
        cbRef.current.onEnd?.();
        setState("idle");
      }
    };
    startMeter(stream);
    m.timer = setTimeout(() => stop(), (cfg.maxSeconds || 120) * 1000);
  };

  const startWhisper = useCallback(async (cfg) => {
    if (!window.isSecureContext) throw Object.assign(new Error("insecure"), { speech: "insecure" });
    const stream = await openMic(); // gewähltes Mikrofon (sonst Standard)
    // "Stopp" während der Berechtigungsabfrage/Geräteöffnung: Aufnahme nicht mehr beginnen
    if (stoppedByUser.current) { stream.getTracks().forEach((t) => t.stop()); setState("idle"); return; }
    if (cfg.live) return startWhisperLive(cfg, stream);
    const mime = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"].find((t) => MediaRecorder.isTypeSupported?.(t));
    const recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    const m = { recorder, stream, chunks: [], timer: null };
    mediaRef.current = m;
    recorder.ondataavailable = (e) => { if (e.data?.size) m.chunks.push(e.data); };
    recorder.onstop = async () => {
      const blob = new Blob(m.chunks, { type: recorder.mimeType || "audio/webm" });
      stopMeter();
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
    startMeter(stream);
    m.timer = setTimeout(() => stop(), (cfg.maxSeconds || 120) * 1000);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const stop = useCallback((cancel = false) => {
    stoppedByUser.current = cancel ? "cancel" : true;
    const pending = pendingLiveRef.current;
    if (pending) {
      pending.controller.abort();
      pending.stream.getTracks().forEach(t => t.stop());
    }
    try { recRef.current?.stop(); } catch { /* schon beendet */ }
    const rec = mediaRef.current.recorder;
    if (rec && rec.state !== "inactive") { try { rec.stop(); } catch { /* weg */ } }
    mediaRef.current.finish?.(); // Live-Modus beenden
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
        if (mode === "browser") { await startBrowser(fresh); if (!stoppedByUser.current) startMeter(browserStreamRef.current); }
        else await startWhisper(fresh);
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
        : errorText(code, fresh.lang) || lastErr?.message || "Spracheingabe konnte nicht gestartet werden."
    );
  }, [computeModes, startBrowser, startWhisper]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => () => { stop(true); stopMeter(); cleanupMedia(); }, [stop]); // eslint-disable-line react-hooks/exhaustive-deps

  return { available, state, error, activeMode, level, noSignal, heard, start, stop, clearError: () => setError("") };
}
