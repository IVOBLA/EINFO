// client/src/utils/wavEncoder.js
//
// Wandelt eine Browser-Aufnahme (webm/opus, mp4 ...) in 16 kHz / mono / 16 Bit WAV um –
// das Format, das whisper.cpp ohne ffmpeg verarbeitet. Die Umrechnung läuft im Browser:
// entlastet den Server und die Uploads bleiben klein (32 KB je Sekunde).

export const WHISPER_SAMPLE_RATE = 16000;

/** Float32-PCM (-1..1) -> WAV-Bytes (16 Bit, mono) */
export function encodeWav(samples, sampleRate = WHISPER_SAMPLE_RATE) {
  const dataLen = samples.length * 2;
  const buf = new ArrayBuffer(44 + dataLen);
  const v = new DataView(buf);
  const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, "RIFF"); v.setUint32(4, 36 + dataLen, true); w(8, "WAVE");
  w(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * 2, true);
  v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  w(36, "data"); v.setUint32(40, dataLen, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Uint8Array(buf);
}

/** Aufnahme-Blob -> Float32-PCM (16 kHz, mono) */
export async function blobToPcm16k(blob) {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  const ctx = new Ctx();
  let decoded;
  try {
    decoded = await ctx.decodeAudioData(await blob.arrayBuffer());
  } finally {
    ctx.close?.();
  }
  const length = Math.max(1, Math.ceil(decoded.duration * WHISPER_SAMPLE_RATE));
  const off = new OfflineAudioContext(1, length, WHISPER_SAMPLE_RATE); // mischt Stereo automatisch auf mono
  const src = off.createBufferSource();
  src.buffer = decoded;
  src.connect(off.destination);
  src.start();
  const rendered = await off.startRendering();
  return rendered.getChannelData(0);
}

/** Aufnahme-Blob -> WAV-Blob (16 kHz mono) */
export async function blobToWav16k(blob) {
  return new Blob([encodeWav(await blobToPcm16k(blob))], { type: "audio/wav" });
}

/** PCM in Teile von höchstens `seconds` Sekunden teilen (Rückfall bei kleinem Upload-Limit des Proxys) */
export function splitPcm(pcm, seconds = 24, sampleRate = WHISPER_SAMPLE_RATE) {
  const size = Math.max(1, Math.floor(seconds * sampleRate));
  const out = [];
  for (let i = 0; i < pcm.length; i += size) out.push(pcm.subarray(i, Math.min(pcm.length, i + size)));
  return out;
}

/** Float32-PCM mit beliebiger Abtastrate -> 16 kHz (für Live-Blöcke aus dem AudioContext) */
export async function resampleTo16k(samples, sampleRate) {
  if (sampleRate === WHISPER_SAMPLE_RATE) return samples;
  const length = Math.max(1, Math.ceil((samples.length * WHISPER_SAMPLE_RATE) / sampleRate));
  const off = new OfflineAudioContext(1, length, WHISPER_SAMPLE_RATE);
  const buf = off.createBuffer(1, samples.length, sampleRate);
  buf.copyToChannel(samples, 0);
  const src = off.createBufferSource();
  src.buffer = buf;
  src.connect(off.destination);
  src.start();
  return (await off.startRendering()).getChannelData(0);
}
