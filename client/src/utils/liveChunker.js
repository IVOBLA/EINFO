// client/src/utils/liveChunker.js
//
// Live-Diktat mit Whisper: Die Mikrofonaufnahme wird an Sprechpausen in kurze Blöcke geteilt.
// Jeder Block wird sofort transkribiert, der Text erscheint also satzweise noch während des Sprechens.
//
// Warum nicht MediaRecorder mit "timeslice"? Nur der erste WebM-Teil hat einen Header – die weiteren
// Teile lassen sich einzeln nicht dekodieren. Deshalb wird hier das rohe PCM direkt abgegriffen.

// Ab diesem Spitzenpegel gilt ein Audioframe als "Ton" (gleicher Wert wie MIN_PEAK in useSpeechInput)
export const LIVE_THRESHOLD = 0.02;

/**
 * Reine Schnittlogik (ohne Browser-APIs, daher testbar).
 * push(frame) nimmt einen Float32-Frame entgegen und liefert fertige Blöcke (Array von Float32Array).
 *   - Schnitt, wenn nach Sprache `silenceMs` lang Stille herrscht
 *   - Zwangsschnitt nach `maxSeconds` (damit ein Block nie zu groß wird)
 *   - Reine Stille wird nie als Block geliefert (Whisper erfindet sonst Texte wie "Danke.")
 *   - `preRollMs` Stille vor dem ersten Ton bleibt erhalten, damit der Wortanfang nicht abgeschnitten wird
 */
export function createSegmenter({ rate, silenceMs = 700, maxSeconds = 15, preRollMs = 300, threshold = LIVE_THRESHOLD }) {
  let frames = [];
  let len = 0;
  let silentSamples = 0;
  let hadSpeech = false;
  const silenceLimit = Math.round((silenceMs / 1000) * rate);
  const maxSamples = Math.round(maxSeconds * rate);
  const preRoll = Math.round((preRollMs / 1000) * rate);

  const take = () => {
    const out = new Float32Array(len);
    let o = 0;
    for (const f of frames) { out.set(f, o); o += f.length; }
    frames = []; len = 0; silentSamples = 0; hadSpeech = false;
    return out;
  };

  return {
    push(frame) {
      let peak = 0;
      for (let i = 0; i < frame.length; i++) { const a = Math.abs(frame[i]); if (a > peak) peak = a; }
      frames.push(frame); len += frame.length;
      if (peak >= threshold) { hadSpeech = true; silentSamples = 0; }
      else silentSamples += frame.length;

      if (!hadSpeech) {
        // Nur Stille: ältere Frames verwerfen, nur den Vorlauf behalten
        while (frames.length > 1 && len - frames[0].length >= preRoll) len -= frames.shift().length;
        return [];
      }
      if (silentSamples >= silenceLimit || len >= maxSamples) return [take()];
      return [];
    },
    /** Rest beim Beenden: nur wenn darin gesprochen wurde */
    flush() { return hadSpeech && len ? [take()] : (take(), []); },
  };
}

/**
 * Startet das Live-Teilen auf einem geöffneten Mikrofon-Stream.
 * onChunk(float32, sampleRate) wird je Block aufgerufen (Abtastrate des AudioContext, nicht 16 kHz).
 * Rückgabe: { stop() } – liefert den letzten Block noch aus und gibt die Audio-Ressourcen frei
 * (der Stream selbst wird vom Aufrufer geschlossen).
 */
export async function startLiveChunker(stream, { silenceMs, maxSeconds, onChunk, signal }) {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  const ctx = new Ctx(); // native Abtastrate – 16 kHz direkt geht nicht in allen Browsern mit Mikrofon
  if (ctx.state === "suspended" && !signal?.aborted) {
    let abort;
    const cancelled = new Promise(resolve => {
      abort = resolve;
      signal?.addEventListener("abort", abort, { once: true });
    });
    try { await Promise.race([ctx.resume().catch(() => {}), cancelled]); }
    finally { signal?.removeEventListener("abort", abort); }
  }
  if (signal?.aborted) {
    ctx.close().catch(() => {});
    return null;
  }
  const rate = ctx.sampleRate;
  const seg = createSegmenter({ rate, silenceMs, maxSeconds });
  const src = ctx.createMediaStreamSource(stream);
  // ScriptProcessor ist veraltet, aber in allen Browsern vorhanden und braucht keine eigene Worklet-Datei
  const proc = ctx.createScriptProcessor(4096, 1, 1);
  const mute = ctx.createGain();
  mute.gain.value = 0; // Verarbeitung braucht eine Verbindung zum Ausgang – aber nichts hörbar ausgeben
  let stopped = false;
  proc.onaudioprocess = (e) => {
    if (stopped) return;
    const frame = new Float32Array(e.inputBuffer.getChannelData(0)); // Kopie: der Puffer wird wiederverwendet
    for (const block of seg.push(frame)) onChunk(block, rate);
  };
  src.connect(proc); proc.connect(mute); mute.connect(ctx.destination);

  return {
    stop({ flush = true } = {}) {
      if (stopped) return;
      stopped = true;
      try { proc.disconnect(); src.disconnect(); mute.disconnect(); } catch { /* schon getrennt */ }
      ctx.close().catch(() => {});
      const rest = seg.flush();
      if (flush) for (const block of rest) onChunk(block, rate);
    },
  };
}
