import test from "node:test";
import assert from "node:assert/strict";
import { readQuestionStream } from "../src/utils/chatQuestionStream.mjs";

const encoder = new TextEncoder();
const event = (type, data) => `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
function stream(chunks, fail = false) {
  let index = 0;
  return new ReadableStream({
    pull(controller) {
      if (index < chunks.length) controller.enqueue(encoder.encode(chunks[index++]));
      else if (fail) controller.error(new Error("network"));
      else controller.close();
    }
  });
}
test("split events preserve tokens and completed answer", async () => {
  const token = event("token", { t: "Glan" });
  const updates = [];
  assert.deepEqual(await readQuestionStream(stream([
    token.slice(0, 9), token.slice(9), event("done", { answer: "Glan" })
  ]), { onText: text => updates.push(text) }), { ok: true, answer: "Glan" });
  assert.deepEqual(updates, ["Glan"]);
});
test("network failure after tokens excludes the partial answer and prevents retry", async () => {
  const result = await readQuestionStream(stream([event("token", { t: "Teil" })], true));
  assert.match(result.error, /unterbrochen/);
  assert.equal(result.answer, undefined);
});
test("EOF after tokens also excludes the partial answer", async () => {
  assert.match((await readQuestionStream(stream([event("token", { t: "Teil" })]))).error, /unterbrochen/);
});
test("network failure before tokens remains eligible for JSON fallback", async () => {
  await assert.rejects(readQuestionStream(stream([event("meta", {})], true)), /network/);
  await assert.rejects(readQuestionStream(stream([])), /keine Events/);
});
test("server error is returned without retry even before tokens", async () => {
  assert.deepEqual(await readQuestionStream(stream([event("error", { message: "Modellfehler" })])), { error: "Modellfehler" });
});
test("scope cancellation prevents further rendering and releases stream", async () => {
  const controller = new AbortController();
  const updates = [];
  let cancelled = false;
  const body = new ReadableStream({
    start(c) { c.enqueue(encoder.encode(event("token", { t: "Alt" }))); },
    cancel() { cancelled = true; }
  });
  await assert.rejects(readQuestionStream(body, { signal: controller.signal, onText: text => {
    updates.push(text);
    controller.abort();
  } }), { name: "AbortError" });
  assert.deepEqual(updates, ["Alt"]);
  assert.equal(cancelled, true);
  assert.equal(body.locked, false);
});
