import test from "node:test";
import assert from "node:assert/strict";
import { encodeWav } from "../../client/src/utils/wavEncoder.js";
import { parseWav16kMono } from "../utils/wav.js";

test("Client-WAV wird vom Server akzeptiert (16 kHz, mono, 16 Bit)", () => {
  const samples = new Float32Array(16000 * 2).map((_, i) => Math.sin(i / 20));
  const bytes = Buffer.from(encodeWav(samples));
  assert.deepEqual(parseWav16kMono(bytes), { ok: true, seconds: 2 });
});

test("Clipping und Wertebereich", () => {
  const b = Buffer.from(encodeWav(new Float32Array([2, -2, 0])));
  assert.equal(b.readInt16LE(44), 32767);
  assert.equal(b.readInt16LE(46), -32768);
  assert.equal(b.readInt16LE(48), 0);
});
