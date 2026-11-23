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
