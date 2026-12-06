import test from "node:test";
import assert from "node:assert/strict";
import { securityHeaders, viaLocalHttpsProxy, HSTS_MAX_AGE_SECONDS } from "../middleware/securityHeaders.mjs";

const run = (req) => { const headers = {}; let called = false;
  securityHeaders()(req, { setHeader: (k, v) => { headers[k] = v; } }, () => { called = true; });
  assert.equal(called, true); return headers; };

test("Sicherheits-Header immer gesetzt (LAN/HTTP)", () => {
  const h = run({ socket: { remoteAddress: "192.168.1.20" }, headers: {} });
  assert.equal(h["X-Content-Type-Options"], "nosniff");
  assert.equal(h["X-Frame-Options"], "SAMEORIGIN");
  assert.equal(h["Referrer-Policy"], "same-origin");
  assert.equal(h["Strict-Transport-Security"], undefined, "kein HSTS über HTTP");
});

test("HSTS nur über den lokalen HTTPS-Proxy, nie aufgrund fremder X-Forwarded-Proto", () => {
  const viaNginx = run({ socket: { remoteAddress: "127.0.0.1" }, headers: { "x-forwarded-proto": "https" } });
  assert.equal(viaNginx["Strict-Transport-Security"], "max-age=" + HSTS_MAX_AGE_SECONDS);
  assert.doesNotMatch(viaNginx["Strict-Transport-Security"], /includeSubDomains/);
  assert.equal(run({ socket: { remoteAddress: "192.168.1.20" }, headers: { "x-forwarded-proto": "https" } })["Strict-Transport-Security"], undefined);
  assert.equal(run({ socket: { remoteAddress: "::1" }, headers: { "x-forwarded-proto": "http" } })["Strict-Transport-Security"], undefined);
  assert.equal(viaLocalHttpsProxy({ socket: { remoteAddress: "::ffff:127.0.0.1" }, headers: { "x-forwarded-proto": "https, http" } }), true);
});
