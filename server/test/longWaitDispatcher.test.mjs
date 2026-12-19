import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { longWaitDispatcher } from "../utils/longWaitDispatcher.mjs";

const serve = async (t, handler) => {
  const server = http.createServer(handler).listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  return `http://127.0.0.1:${server.address().port}`;
};

test("wartet unbegrenzt auf den Beginn der Antwort, Pausen mittendrin bleiben begrenzt", () => {
  const dispatcher = longWaitDispatcher();
  assert.ok(dispatcher, "Node bietet die Klasse nicht mehr an – dann greift wieder die 300-s-Grenze von fetch");
  assert.equal(longWaitDispatcher(), dispatcher, "eine Instanz für alle Anfragen");
  // Verhalten über 300 s lässt sich hier nicht abwarten, deshalb die Einstellung selbst prüfen
  const key = Object.getOwnPropertySymbols(dispatcher).find((symbol) => symbol.description === "options");
  assert.equal(dispatcher[key].headersTimeout, 0);
  assert.equal(dispatcher[key].bodyTimeout, undefined);
});

test("fetch liefert über den Dispatcher die Antwort und hält sich an das Zeitlimit des Aufrufers", async (t) => {
  const url = await serve(t, (req, res) => { if (req.url === "/ok") res.end("fertig"); });
  const dispatcher = longWaitDispatcher();
  const res = await fetch(`${url}/ok`, { dispatcher });
  assert.equal(await res.text(), "fertig");
  await assert.rejects(fetch(`${url}/haengt`, { dispatcher, signal: AbortSignal.timeout(100) }), { name: "TimeoutError" });
});
