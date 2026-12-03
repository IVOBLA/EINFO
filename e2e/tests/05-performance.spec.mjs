// PRIO 2 – Performance in jeder Situation. Messwerte landen in perf-report.json (und im HTML-Report).
// Budgets sind bewusst großzügig und mit E2E_PERF_FACTOR (z. B. 2 für langsamere Rechner) skalierbar.
// Zielsystem: ~20 gleichzeitige Benutzer, oft LANGSAMES Netzwerk (wenige/kleine Requests wichtig).
import { test, expect } from "@playwright/test";
import fs from "node:fs";
import zlib from "node:zlib";
import { STABSSTELLEN } from "../support/credentials.mjs";
import { asRole, createProtocolApi, listProtocols, seedProtocols, percentile, rnd, sleep, uniq } from "../support/helpers.mjs";

const F = Number(process.env.E2E_PERF_FACTOR || 1);
const N = Number(process.env.E2E_PERF_N || 300);          // Größe des Protokollbestands
const CLIENTS = Number(process.env.E2E_PERF_CLIENTS || 10); // gleichzeitig offene Browser
const B = {                                                   // Budgets in ms (vor Faktor)
  getP95: 400, postP95: 500, postConcP95: 1500, listLoad: 3500, sortClick: 600, search: 700,
  slowNetLoad: 15_000, longTask: 500, pollGetP95: 800,
};
const report = {};
const note = (k, v) => { report[k] = v; test.info().annotations.push({ type: "messwert", description: `${k}: ${JSON.stringify(v)}` }); };
test.afterAll(() => { try { fs.writeFileSync("perf-report.json", JSON.stringify({ n: N, clients: CLIENTS, factor: F, ...report }, null, 2)); } catch {} });
const stat = (a) => ({ n: a.length, median: Math.round(percentile(a, 50)), p95: Math.round(percentile(a, 95)), max: Math.round(Math.max(...a)) });
const timed = async (fn) => { const t = performance.now(); const r = await fn(); return [performance.now() - t, r]; };
const rows = (page) => page.locator("table tbody tr").filter({ hasNotText: "— keine Einträge —" });

// One worker shares the server; independent measurements continue after a failed budget.
test.describe.configure({ mode: "default" });
let ms, lt;
test.beforeAll(async ({ browser }) => {
  test.setTimeout(240_000);
  ms = await asRole(browser, "MS"); lt = await asRole(browser, "LTSTB");
  const have = (await listProtocols(ms.api)).length;
  if(process.env.E2E_PERF_FIXTURE==="1") expect(have,"isolierter Testbestand").toBeGreaterThanOrEqual(N);
  else if (have < N) {
    const created=await seedProtocols(ms.api,N-have,{concurrency:6});
    expect(created.filter(x=>!x.ok).map(x=>({status:x.status,error:x.error}))).toEqual([]);
    expect((await listProtocols(ms.api)).length).toBeGreaterThanOrEqual(N);
  }
});
test.afterAll(async () => { await ms?.close(); await lt?.close(); });

test(`API: GET /api/protocol bei ${N} Einträgen – Latenz & Nutzlast @perf`, async () => {
  const lat = [];
  let raw = 0;
  for (let i = 0; i < 40; i++) {
    const [ms_, r] = await timed(() => lt.api.get("/api/protocol"));
    expect(r.ok()).toBeTruthy();
    lat.push(ms_);
    if (!raw) raw = (await r.body()).length;
  }
  const body = await (await lt.api.get("/api/protocol")).body();
  note("get_protocol", { ...stat(lat), bytes: body.length, gzipBytes: zlib.gzipSync(body).length, bytesProEintrag: Math.round(body.length / Math.max(1, (await listProtocols(lt.api)).length)) });
  expect(percentile(lat, 95)).toBeLessThan(B.getP95 * F);
  expect(zlib.gzipSync(body).length, "komprimierte Nutzlast pro Poll (langsames Netz)").toBeLessThan(1_500_000 * F);
});

test("API: Schreiblatenz einzeln und gleichzeitig (alle Stellen) @perf", async ({ browser }) => {
  test.setTimeout(180_000);
  const seq = [];
  for (let i = 0; i < 20; i++) { const [t, r] = await timed(() => createProtocolApi(ms.api, { information: uniq("perf-seq") })); expect(r.ok).toBe(true); seq.push(t); }
  note("post_einzeln", stat(seq));
  expect(percentile(seq, 95)).toBeLessThan(B.postP95 * F);

  const stellen = await Promise.all(STABSSTELLEN.map((k) => asRole(browser, k)));
  const conc = [];
  const failures = [];
  await Promise.all(Array.from({ length: 45 }, async (_, i) => {
    const s = stellen[i % stellen.length];
    await sleep(rnd(0, 300));
    const [t, r] = await timed(() => createProtocolApi(s.api, { information: uniq(`perf-conc-${s.key}`) }));
    if (!r.ok) failures.push(`${s.key}: ${r.status} ${r.error}`); else conc.push(t);
  }));
  note("post_gleichzeitig", stat(conc));
  expect(failures).toEqual([]);
  expect(percentile(conc, 95)).toBeLessThan(B.postConcP95 * F);
  await Promise.all(stellen.map((s) => s.close()));
});

test("UI: Übersicht lädt, sortiert und filtert flüssig (kein Hänger > 500 ms) @perf", async ({ browser }) => {
  const s = await asRole(browser, "S2");
  await s.page.addInitScript(() => {
    window.__long = [];
    try { new PerformanceObserver((l) => l.getEntries().forEach((e) => window.__long.push(Math.round(e.duration)))).observe({ entryTypes: ["longtask"] }); } catch {}
  });
  const expected = (await listProtocols(s.api)).filter((x) => !x.DuMeBest).length;
  const t0 = performance.now();
  await s.page.goto("/#/protokoll");
  await expect.poll(() => rows(s.page).count(), { timeout: 30_000 }).toBe(expected);
  const load = performance.now() - t0;

  const nrHeader = s.page.locator("th", { hasText: "NR." });
  const [sortT] = await timed(async () => { await nrHeader.click(); await expect(nrHeader).toHaveAttribute("aria-sort", "ascending"); await expect(rows(s.page).first().locator("td").nth(1)).toHaveText("1"); });
  const token = uniq("tok");
  await createProtocolApi(s.api, { information: `x ${token}` });
  await s.page.reload();
  await expect.poll(() => rows(s.page).count(), { timeout: 30_000 }).toBeGreaterThan(expected - 1);
  const [searchT] = await timed(async () => { await s.page.locator("#protocolSearch").fill(token); await expect.poll(() => rows(s.page).count()).toBe(1); });
  const long = await s.page.evaluate(() => window.__long);
  note("uebersicht_ui", { zeilen: expected, ladeMs: Math.round(load), sortMs: Math.round(sortT), sucheMs: Math.round(searchT), longTasks: long });
  expect(load).toBeLessThan(B.listLoad * F);
  expect(sortT).toBeLessThan(B.sortClick * F);
  expect(searchT).toBeLessThan(B.search * F);
  expect(Math.max(0, ...long), "Hänger im Browser (Long Task)").toBeLessThan(B.longTask * F);
  await s.close();
});

test(`Last: ${CLIENTS} Browser gleichzeitig offen + alle Stellen schreiben @perf`, async ({ browser }) => {
  test.setTimeout(240_000);
  const keys = Array.from({ length: CLIENTS }, (_, i) => STABSSTELLEN[i % STABSSTELLEN.length]);
  const viewers = await Promise.all(keys.map((k) => asRole(browser, k)));
  const reqs = viewers.map(() => ({ n: 0, bytes: 0, byUrl: {} }));
  const getLat = [];
  viewers.forEach((v, i) => v.page.on("response", async (r) => {
    const u = new URL(r.url());
    if (!u.pathname.startsWith("/api/")) return;
    reqs[i].n++; reqs[i].byUrl[u.pathname] = (reqs[i].byUrl[u.pathname] || 0) + 1;
    try { const t = r.request().timing(); if (u.pathname === "/api/protocol" && r.request().method() === "GET" && t.responseEnd > 0) getLat.push(t.responseEnd); } catch {}
  }));
  await Promise.all(viewers.map((v, i) => sleep(i * 120).then(() => v.page.goto("/#/protokoll"))));
  const expected = (await listProtocols(lt.api)).filter((x) => !x.DuMeBest).length;
  await Promise.all(viewers.map((v) => expect.poll(() => rows(v.page).count(), { timeout: 45_000 }).toBeGreaterThanOrEqual(expected)));

  // Messfenster 15 s: Ruhelast (nur Polling) + gleichzeitig 30 Schreibzugriffe
  reqs.forEach((r) => { r.n = 0; r.byUrl = {}; });
  const failures = [], writeLat = [];
  const t0 = Date.now();
  await Promise.all([
    sleep(15_000),
    ...Array.from({ length: 30 }, async (_, i) => { await sleep(rnd(0, 12_000)); const [t, r] = await timed(() => createProtocolApi(viewers[i % viewers.length].api, { information: uniq("perf-last") })); r.ok ? writeLat.push(t) : failures.push(`${r.status} ${r.error}`); }),
  ]);
  const sec = (Date.now() - t0) / 1000;
  const perClient = reqs.map((r) => +(r.n / sec).toFixed(2));
  note("last", { clients: CLIENTS, requestsProSekundeProClient: { max: Math.max(...perClient), avg: +(perClient.reduce((a, b) => a + b, 0) / perClient.length).toFixed(2) }, topEndpoints: reqs[0].byUrl, schreibLatenz: stat(writeLat), getProtocolMs: getLat.length ? stat(getLat) : null });
  expect(failures).toEqual([]);
  expect(Math.max(...perClient), "Requests/s pro Client (langsames Netz!)").toBeLessThan(6);
  if (getLat.length) expect(percentile(getLat, 95)).toBeLessThan(B.pollGetP95 * F);

  // Alle sehen nach kurzer Zeit denselben, vollständigen Stand
  const total = (await listProtocols(lt.api)).filter((x) => !x.DuMeBest).length;
  await Promise.all(viewers.map((v) => expect.poll(() => rows(v.page).count(), { timeout: 15_000 }).toBe(total)));
  await Promise.all(viewers.map((v) => v.close()));
});

test("Langsames Netz (1,5 Mbit/s, 150 ms RTT): Übersicht kalt laden @perf", async ({ browser }) => {
  test.setTimeout(120_000);
  const s = await asRole(browser, "S5");
  const cdp = await s.context.newCDPSession(s.page);
  await cdp.send("Network.enable");
  await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 150, downloadThroughput: (1.5 * 1024 * 1024) / 8, uploadThroughput: (0.75 * 1024 * 1024) / 8 });
  await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
  let bytes = 0, count = 0;
  cdp.on("Network.loadingFinished", (e) => { bytes += e.encodedDataLength; count++; });
  const expected = (await listProtocols(s.api)).filter((x) => !x.DuMeBest).length;
  const t0 = performance.now();
  await s.page.goto("/#/protokoll");
  await expect.poll(() => rows(s.page).count(), { timeout: 60_000 }).toBe(expected);
  const ms_ = performance.now() - t0;
  note("langsames_netz", { zeilen: expected, ladeMs: Math.round(ms_), uebertragenKB: Math.round(bytes / 1024), requests: count });
  expect(ms_).toBeLessThan(B.slowNetLoad * F);
  expect(bytes, "Übertragungsvolumen kalter Start").toBeLessThan(4 * 1024 * 1024 * F);
  await s.close();
});

test("Alle Seiten im Überblick: Erstladezeit je Ansicht @perf", async ({ browser }) => {
  const s = await asRole(browser, "S2");
  const ansichten = { Einsatzboard: ["/", "h1"], Aufgaben: ["/aufgaben", "h1"], Meldungsübersicht: ["/#/protokoll", "table"] };
  const out = {};
  for (const [name, [url, sel]] of Object.entries(ansichten)) {
    const t0 = performance.now();
    await s.page.goto(url);
    await expect(s.page.locator(sel).first()).toBeVisible({ timeout: 20_000 });
    out[name] = Math.round(performance.now() - t0);
    expect(out[name], name).toBeLessThan(5000 * F);
  }
  note("erstladen", out);
  await s.close();
});
