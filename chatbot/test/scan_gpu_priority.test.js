// GPU-Vorrang für den Meldezettel-Scan: Chat-Anfragen warten, bis die Scan-Aufträge abgearbeitet sind,
// danach wird das Scan-Modell entladen.
import { describe, it, expect } from "vitest";
import { yieldGpuToScan, serverKey } from "../server/scan_gpu_priority.js";

const json = (body, status = 200) => ({ ok: status < 300, status, json: async () => body });

function setup({ busySequence, loaded = ["qwen3-vl:8b"], scanBaseUrl = "http://127.0.0.1:11434" }) {
  const calls = [];
  let i = 0, clock = 0;
  const fetchFn = async (url, opts = {}) => {
    calls.push(url);
    if (url.endsWith("/api/internal/scan-ai-status")) {
      expect(opts.headers["X-EINFO-Service-Token"]).toBe("geheim");
      const busy = busySequence[Math.min(i++, busySequence.length - 1)];
      return json({ ok: true, busy, model: "qwen3-vl:8b", baseUrl: scanBaseUrl });
    }
    if (url.endsWith("/api/ps")) return json({ models: loaded.map((name) => ({ name })) });
    if (url.endsWith("/api/generate")) {
      const { model, keep_alive } = JSON.parse(opts.body);
      expect(keep_alive).toBe(0);
      loaded = loaded.filter((m) => m !== model);
      return json({});
    }
    throw new Error("unerwartet " + url);
  };
  const opts = { fetchFn, token: "geheim", mainUrl: "http://127.0.0.1:4040", sleep: async (ms) => { clock += ms; }, now: () => clock, pollMs: 2000 };
  return { calls, opts, loaded: () => loaded };
}

describe("GPU-Vorrang Scan", () => {
  it("wartet, solange Scan-Aufträge laufen, und entlädt danach das Scan-Modell", async () => {
    const t = setup({ busySequence: [true, true, false] });
    const r = await yieldGpuToScan("http://localhost:11434/", "einfo-balanced", t.opts);
    expect(r).toEqual({ waitedMs: 4000, unloaded: "qwen3-vl:8b" });
    expect(t.loaded()).toEqual([]);
  });

  it("kein Scan aktiv, Scan-Modell nicht geladen: sofort weiter, nichts entladen", async () => {
    const t = setup({ busySequence: [false], loaded: ["einfo-balanced:latest"] });
    expect(await yieldGpuToScan("http://127.0.0.1:11434", "einfo-balanced", t.opts)).toEqual({ waitedMs: 0, unloaded: null });
  });

  it("Scan auf einem anderen KI-Rechner: kein Warten", async () => {
    const t = setup({ busySequence: [true], scanBaseUrl: "http://10.0.0.20:11434" });
    expect(await yieldGpuToScan("http://127.0.0.1:11434", "einfo-balanced", t.opts)).toEqual({ waitedMs: 0, unloaded: null });
    expect(t.calls).toHaveLength(1);
  });

  it("höchstens maxWaitMs warten; ohne Token oder Hauptserver keine Blockade", async () => {
    const t = setup({ busySequence: [true] });
    const r = await yieldGpuToScan("http://127.0.0.1:11434", "einfo-balanced", { ...t.opts, maxWaitMs: 6000 });
    expect(r).toEqual({ waitedMs: 6000, unloaded: null });
    expect(await yieldGpuToScan("http://127.0.0.1:11434", "x", { ...t.opts, token: "" })).toEqual({ waitedMs: 0, unloaded: null });
    const down = await yieldGpuToScan("http://127.0.0.1:11434", "x", { ...t.opts, fetchFn: async () => { throw new Error("ECONNREFUSED"); } });
    expect(down).toEqual({ waitedMs: 0, unloaded: null });
  });

  it("Scan-Modell = Chat-Modell wird nie entladen; Adressen werden vereinheitlicht", async () => {
    const t = setup({ busySequence: [false] });
    expect(await yieldGpuToScan("http://127.0.0.1:11434", "qwen3-vl:8b", t.opts)).toEqual({ waitedMs: 0, unloaded: null });
    expect(serverKey("http://LOCALHOST:11434/")).toBe("http://127.0.0.1:11434");
  });
});
