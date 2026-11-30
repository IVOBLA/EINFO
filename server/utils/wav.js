// server/utils/wav.js
//
// Prüft den WAV-Kopf einer Aufnahme. whisper.cpp (ohne --convert) erwartet
// 16 kHz, mono, 16 Bit PCM – der Client liefert genau dieses Format.

export function parseWav16kMono(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 44) return { ok: false, error: "Audio zu kurz" };
  if (buf.toString("ascii", 0, 4) !== "RIFF" || buf.toString("ascii", 8, 12) !== "WAVE") {
    return { ok: false, error: "Kein WAV-Audio" };
  }
  const format = buf.readUInt16LE(20);
  const channels = buf.readUInt16LE(22);
  const sampleRate = buf.readUInt32LE(24);
  const bits = buf.readUInt16LE(34);
  if (format !== 1 || channels !== 1 || sampleRate !== 16000 || bits !== 16) {
    return { ok: false, error: "Erwartet: WAV 16 kHz, mono, 16 Bit" };
  }
  return { ok: true, seconds: (buf.length - 44) / 32000 };
}

/** Int16-PCM (16 kHz, mono) -> WAV-Bytes */
export function makeWav16kMono(pcm) {
  const data = Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  const h = Buffer.alloc(44);
  h.write("RIFF", 0, "ascii"); h.writeUInt32LE(36 + data.length, 4); h.write("WAVE", 8, "ascii");
  h.write("fmt ", 12, "ascii"); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(16000, 24); h.writeUInt32LE(32000, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
  h.write("data", 36, "ascii"); h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}

/** Findet den Beginn der PCM-Daten (ffmpeg kann zusätzliche Kopf-Blöcke schreiben) */
export function wavDataOffset(buf) {
  let p = 12;
  while (p + 8 <= buf.length) {
    const id = buf.toString("ascii", p, p + 4);
    const size = buf.readUInt32LE(p + 4);
    if (id === "data") return p + 8;
    p += 8 + size + (size % 2);
  }
  return -1;
}

/**
 * Teilt PCM in Abschnitte von ca. `targetSec` Sekunden – geschnitten wird an der leisesten Stelle
 * (±`searchSec`) um den Zielpunkt, damit keine Wörter zerrissen werden.
 * Liefert [[start, ende], ...] in Samples.
 */
export function splitAtSilence(pcm, { sampleRate = 16000, targetSec = 60, searchSec = 6, winSec = 0.25 } = {}) {
  const total = pcm.length;
  const target = targetSec * sampleRate;
  const search = searchSec * sampleRate;
  const win = Math.max(1, Math.round(winSec * sampleRate));
  const step = Math.max(1, Math.round(win / 2));
  const cuts = [];
  let pos = 0;
  while (total - pos > target + search) {
    const from = pos + target - search;
    const to = pos + target + search - win;
    let best = pos + target;
    let bestEnergy = Infinity;
    for (let s = from; s <= to; s += step) {
      let e = 0;
      for (let i = s; i < s + win; i++) e += pcm[i] * pcm[i];
      if (e < bestEnergy) { bestEnergy = e; best = s + (win >> 1); }
    }
    cuts.push([pos, best]);
    pos = best;
  }
  cuts.push([pos, total]);
  return cuts;
}
