import test from "node:test";
import assert from "node:assert/strict";
import { lagekarteRequestIdFromUrl, takeLagekarteRequest, REQUEST_PREFIX } from "../src/utils/lagekarteBridge.js";

const store = (entries = {}) => {
  const m = new Map(Object.entries(entries));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), removeItem: (k) => m.delete(k), size: () => m.size };
};

test("Anfrage-ID aus der URL nur in sicherem Format", () => {
  assert.equal(lagekarteRequestIdFromUrl("?lagekarteRequest=abc12345-xyz"), "abc12345-xyz");
  assert.equal(lagekarteRequestIdFromUrl("?lagekarteRequest=<script>"), null);
  assert.equal(lagekarteRequestIdFromUrl(""), null);
});

test("Anfrage wird genau einmal gelesen und danach entfernt", () => {
  const id = "req-12345678";
  const s = store({ [REQUEST_PREFIX + id]: JSON.stringify({ requestId: id, op: "create", lid: "x", expiresAt: Date.now() + 60000 }) });
  assert.equal(takeLagekarteRequest(id, s).op, "create");
  assert.equal(s.size(), 0);
  assert.equal(takeLagekarteRequest(id, s), null, "Neuladen öffnet den Dialog nicht erneut");
});

test("abgelaufene, fremde oder unbekannte Anfragen werden verworfen", () => {
  const id = "req-87654321";
  assert.equal(takeLagekarteRequest(id, store({ [REQUEST_PREFIX + id]: JSON.stringify({ requestId: id, op: "create", expiresAt: Date.now() - 1 }) })), null);
  assert.equal(takeLagekarteRequest(id, store({ [REQUEST_PREFIX + id]: JSON.stringify({ requestId: "anders", op: "create" }) })), null);
  assert.equal(takeLagekarteRequest(id, store({ [REQUEST_PREFIX + id]: JSON.stringify({ requestId: id, op: "delete" }) })), null);
  assert.equal(takeLagekarteRequest(id, store({ [REQUEST_PREFIX + id]: "{kaputt" })), null);
});
