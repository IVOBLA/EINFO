import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { readFile } from "node:fs/promises";
import { HTTP_HEADERS_TIMEOUT_MS, HTTP_KEEP_ALIVE_TIMEOUT_MS } from "../utils/httpServerTimeouts.mjs";

test("Keep-Alive des Servers überdauert Client-Pausen von über 5 s (ECONNRESET-Ursache)", async () => {
  assert.ok(HTTP_KEEP_ALIVE_TIMEOUT_MS > 60000);
  assert.ok(HTTP_HEADERS_TIMEOUT_MS > HTTP_KEEP_ALIVE_TIMEOUT_MS);
  const source = await readFile(new URL("../server.js", import.meta.url), "utf8");
  assert.match(source, /httpServer\.keepAliveTimeout = HTTP_KEEP_ALIVE_TIMEOUT_MS;/);
  assert.match(source, /headersTimeout: HTTP_HEADERS_TIMEOUT_MS,/);
  // Behaviour: a reused connection after a 5.5 s pause is still open.
  const server = http.createServer({ headersTimeout: HTTP_HEADERS_TIMEOUT_MS }, (req, res) => res.end("ok"));
  server.keepAliveTimeout = HTTP_KEEP_ALIVE_TIMEOUT_MS;
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
  const get = () => new Promise((resolve, reject) => http.get({ host: "127.0.0.1", port: server.address().port, agent }, res => {
    res.resume(); res.on("end", () => resolve(res.socket ?? null));
  }).on("error", reject));
  let closed = 0;
  server.on("connection", socket => socket.on("close", () => closed++));
  try {
    await get();
    await new Promise(resolve => setTimeout(resolve, 5500));
    assert.equal(closed, 0);
    await get();
    assert.equal(closed, 0);
  } finally {
    agent.destroy();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
});
