import { it } from "vitest";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

// Run the actual legacy GUI module using a minimal DOM and fetch test double.
function setup() {
  const elements = new Map(), calls = [];
  let sse, pending;
  function element() {
    const listeners = new Map();
    return {
      value: "", textContent: "", innerHTML: "", disabled: false,
      children: [], style: {}, parentElement: { scrollTop: 0, scrollHeight: 0 },
      classList: { add() {}, remove() {} },
      addEventListener(name, fn) { listeners.set(name, fn); },
      click() { if (!this.disabled) return listeners.get("click")?.(); },
      querySelector() { return null; }, querySelectorAll() { return []; },
      insertBefore(item) { this.children.unshift(item); },
      appendChild(item) { this.children.push(item); },
      removeChild() { this.children.pop(); }
    };
  }
  const doc = {
    getElementById(id) { if (!elements.has(id)) elements.set(id, element()); return elements.get(id); },
    createElement: element,
    querySelectorAll: () => []
  };
  class FakeEventSource {
    constructor() { sse = this; this.listeners = new Map(); }
    addEventListener(name, fn) { this.listeners.set(name, fn); }
    emit(name, data) { this.listeners.get(name)?.({ data: JSON.stringify(data) }); }
    close() {}
  }
  const fetch = async (url, opts) => {
    if (url !== "/api/chat") return new Response(JSON.stringify({ ok: true, simulation: { paused: true }, roles: [], models: [], events: [], items: [] }), { headers: { "content-type": "application/json" } });
    const body = JSON.parse(opts.body);
    calls.push(body);
    if (body.question === "Fehler") return new Response('{"error":"offline"}', { status: 503, headers: { "content-type": "application/json" } });
    if (body.question === "Abbruch" || body.question === "Lang") {
      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode("Teilantwort"));
          pending = controller;
          if (body.question === "Abbruch") queueMicrotask(() => controller.error(new Error("Abbruch")));
          opts.signal.addEventListener("abort", () => { try { controller.error(new Error("Abbruch")); } catch {} });
        }
      });
      return new Response(stream, { headers: { "content-type": "text/plain" } });
    }
    return new Response("Antwort auf " + body.question, { headers: { "content-type": "text/plain" } });
  };
  const ctx=vm.createContext({
    document: doc, EventSource: FakeEventSource, fetch, TextDecoder, TextEncoder,
    AbortController, URLSearchParams, console: { log() {}, warn() {}, error() {} },
    setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, clearInterval() {}
  });
  const html = fs.readFileSync(new URL("../client/index.html", import.meta.url), "utf8");
  vm.runInContext(html.match(/<script type="module">([\s\S]*?)<\/script>/)[1], ctx);
  const input = doc.getElementById("chat-input"), button = doc.getElementById("chat-send"), log = doc.getElementById("chat-log");
  async function send(question) { input.value = question; await button.click(); }
  return { send, input, button, log, calls, reset: () => doc.getElementById("chat-reset").click(),
    startExercise: () => sse.emit("exercise_started", { exerciseId: "neu" }), getPending: () => pending };
}

it("Legacy-Chat: Folgefragen, chronologische Anzeige, Fehlerausgrenzung und Neuer Chat", async () => {
  const gui = setup();
  await gui.send("Wo?");
  await gui.send("Und dort?");
  assert.deepEqual(gui.calls[1].history, [{ question: "Wo?", answer: "Antwort auf Wo?" }]);
  assert.ok(gui.log.textContent.indexOf("Du: Wo?") < gui.log.textContent.indexOf("Florian: Antwort auf Wo?"));
  await gui.send("Fehler");
  await gui.send("Abbruch");
  await gui.send("Weiter?");
  assert.deepEqual(gui.calls.at(-1).history.map(x => x.question), ["Wo?", "Und dort?"]);
  gui.reset();
  assert.equal(gui.log.textContent, "");
  await gui.send("Neu?");
  assert.deepEqual(gui.calls.at(-1).history, []);
});

it("Legacy-Chat: laufende Antwort wird bei neuer Übung verworfen", async () => {
  const gui = setup();
  await gui.send("Wo?");
  gui.input.value = "Lang";
  const request = gui.button.click();
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(gui.getPending());
  assert.equal(gui.button.disabled, true);
  gui.startExercise();
  await request;
  assert.equal(gui.log.textContent, "");
  await gui.send("Neue Übung?");
  assert.deepEqual(gui.calls.at(-1).history, []);
});
