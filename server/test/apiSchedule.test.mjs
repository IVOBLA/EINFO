import test from "node:test";
import assert from "node:assert/strict";

import {
  createApiScheduleRunner,
  sanitizeApiScheduleEntry,
  shouldCallApiNow,
  validateApiScheduleEntry,
  resolveScheduleUrl,
  describeFetchError,
} from "../utils/apiSchedule.mjs";

const API_OPTIONS = { defaultIntervalMinutes: 60, minIntervalMinutes: 1 };

function buildBaseEntry(overrides = {}) {
  return sanitizeApiScheduleEntry(
    {
      id: "demo",
      url: "https://example.com/hook",
      ...overrides,
    },
    API_OPTIONS,
  );
}

test("shouldCallApiNow respects time-based schedules once per day", () => {
  const now = Date.UTC(2024, 0, 2, 8, 30, 0);
  const morningTime = "08:00";
  const firstRun = buildBaseEntry({ mode: "time", timeOfDay: morningTime, lastRunAt: null });
  assert.equal(
    shouldCallApiNow(firstRun, { now, ...API_OPTIONS }),
    true,
    "first run should trigger",
  );

  const sentToday = { ...firstRun, lastRunAt: Date.UTC(2024, 0, 2, 8, 5, 0) };
  assert.equal(
    shouldCallApiNow(sentToday, { now, ...API_OPTIONS }),
    false,
    "must not re-run on same day after triggering",
  );

  const sentYesterday = { ...firstRun, lastRunAt: Date.UTC(2024, 0, 1, 8, 5, 0) };
  assert.equal(
    shouldCallApiNow(sentYesterday, { now, ...API_OPTIONS }),
    true,
    "should run again on the next day",
  );
});

test("runApiScheduleSweep calls due URLs and persists lastRunAt", async () => {
  let now = Date.UTC(2024, 0, 1, 12, 0, 0);
  let storage = [
    buildBaseEntry({ id: "interval", mode: "interval", intervalMinutes: 15, lastRunAt: null }),
  ];
  const calledUrls = [];

  const runner = createApiScheduleRunner({
    scheduleFile: "/data/conf/api-schedule.json",
    defaultIntervalMinutes: API_OPTIONS.defaultIntervalMinutes,
    minIntervalMinutes: API_OPTIONS.minIntervalMinutes,
    sweepIntervalMs: 1000,
    appendError: async () => {},
    readJson: async () => storage,
    writeJson: async (_file, next) => {
      storage = next;
      return next;
    },
    fetchImpl: async (url) => {
      calledUrls.push(url);
      return { ok: true, status: 200 };
    },
    nowProvider: () => now,
  });

  await runner.runApiScheduleSweep();
  assert.equal(calledUrls.length, 1);
  assert.equal(storage[0].lastRunAt, now);

  await runner.runApiScheduleSweep();
  assert.equal(calledUrls.length, 1, "should not re-run before interval passes");

  now += 16 * 60 * 1000;
  await runner.runApiScheduleSweep();
  assert.equal(calledUrls.length, 2, "should run again after interval elapsed");
  assert.equal(storage[0].lastRunAt, now);
});

test("runApiScheduleSweep serializes object bodies to JSON", async () => {
  let now = Date.UTC(2024, 0, 1, 10, 0, 0);
  const bodyPayload = { hello: "world", answer: 42 };
  let storage = [
    buildBaseEntry({
      id: "json", mode: "interval", intervalMinutes: 5, lastRunAt: null, body: bodyPayload,
    }),
  ];
  const receivedBodies = [];
  const receivedMethods = [];

  const runner = createApiScheduleRunner({
    scheduleFile: "/data/conf/api-schedule.json",
    defaultIntervalMinutes: API_OPTIONS.defaultIntervalMinutes,
    minIntervalMinutes: API_OPTIONS.minIntervalMinutes,
    sweepIntervalMs: 1000,
    appendError: async () => {},
    readJson: async () => storage,
    writeJson: async (_file, next) => {
      storage = next;
      return next;
    },
    fetchImpl: async (_url, opts) => {
      receivedBodies.push(opts?.body);
      receivedMethods.push(opts?.method);
      return { ok: true, status: 200 };
    },
    nowProvider: () => now,
  });

  await runner.runApiScheduleSweep();
  assert.deepEqual(receivedBodies, [JSON.stringify(bodyPayload)]);
  assert.deepEqual(receivedMethods, ["POST"]);
});


test("Fehlgeschlagener Uhrzeit-Eintrag wird nicht jede Minute wiederholt", async () => {
  let now = Date.UTC(2024, 0, 2, 12, 0, 30);
  let storage = [buildBaseEntry({ id: "t", mode: "time", timeOfDay: "00:01", lastRunAt: null })];
  let calls = 0;
  const errors = [];
  const runner = createApiScheduleRunner({
    scheduleFile: "/x.json", ...API_OPTIONS, sweepIntervalMs: 1000,
    appendError: async (_scope, err) => { errors.push(err.message); },
    readJson: async () => storage,
    writeJson: async (_f, next) => { storage = next; return next; },
    fetchImpl: async () => {
      calls++;
      const cause = Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED", address: "127.0.0.1", port: 4000 });
      throw new TypeError("fetch failed", { cause });
    },
    nowProvider: () => now,
  });
  await runner.runApiScheduleSweep();
  now += 60_000;
  await runner.runApiScheduleSweep();
  now += 60_000;
  await runner.runApiScheduleSweep();
  assert.equal(calls, 1, "nur ein Versuch pro Tag");
  assert.equal(errors.length, 1);
  assert.match(errors[0], /fetch failed \(ECONNREFUSED 127\.0\.0\.1:4000\)/);
  assert.match(storage[0].lastError, /ECONNREFUSED/);
  assert.equal(storage[0].lastRunAt, Date.UTC(2024, 0, 2, 12, 0, 30));

  now += 24 * 3600 * 1000; // nächster Tag
  await runner.runApiScheduleSweep();
  assert.equal(calls, 2);
});

test("Relative URL geht an den eigenen Server, Erfolg löscht den Fehler", async () => {
  let storage = [{ ...buildBaseEntry({ id: "r", url: "/api/internal/feldkirchen-map?show=all&hours=24", mode: "interval", intervalMinutes: 5, lastRunAt: null }), lastError: "alt" }];
  const urls = [];
  const runner = createApiScheduleRunner({
    scheduleFile: "/x.json", ...API_OPTIONS, sweepIntervalMs: 1000,
    appendError: async () => {},
    readJson: async () => storage,
    writeJson: async (_f, next) => { storage = next; return next; },
    fetchImpl: async (url) => { urls.push(url); return { ok: true, status: 200 }; },
    nowProvider: () => Date.UTC(2024, 0, 1),
    baseUrl: "http://127.0.0.1:4040",
  });
  await runner.runApiScheduleSweep();
  assert.deepEqual(urls, ["http://127.0.0.1:4040/api/internal/feldkirchen-map?show=all&hours=24"]);
  assert.equal(storage[0].lastError, null);
});

test("Prüfung und Auflösung relativer URLs", () => {
  const opts = { minIntervalMinutes: 1 };
  assert.equal(validateApiScheduleEntry(buildBaseEntry({ url: "/api/x" }), opts), null);
  assert.equal(validateApiScheduleEntry(buildBaseEntry({ url: "//evil.example/x" }), opts), "Ungültige URL.");
  assert.equal(validateApiScheduleEntry(buildBaseEntry({ url: "ftp://x" }), opts), "Nur http/https URLs erlaubt.");
  assert.equal(resolveScheduleUrl("https://a.example/x", "http://127.0.0.1:4040"), "https://a.example/x");
  assert.throws(() => resolveScheduleUrl("/api/x", ""), /Basis-URL/);
  assert.equal(describeFetchError(new Error("boom")), "boom");
});

test("Config-backed API sweep preserves concurrent administrator changes",async()=>{
  let rows=[{id:"first",url:"https://example.invalid",method:"GET",enabled:true,mode:"interval",intervalMinutes:1}];
  const configStore={
    async get(){return structuredClone(rows);},
    async update(fn,actor){assert.equal(actor,"system:api-schedule");rows=fn(structuredClone(rows));return rows;},
  };
  const runner=createApiScheduleRunner({
    configStore,defaultIntervalMinutes:1,minIntervalMinutes:1,sweepIntervalMs:1000,
    appendError:async()=>{},nowProvider:()=>600000,
    fetchImpl:async()=>{
      rows=[{...rows[0],enabled:false},{id:"other",enabled:false,url:"https://example.invalid/other"}];
      return {ok:true};
    },
  });
  await runner.runApiScheduleSweep();
  assert.equal(rows.length,2);
  assert.equal(rows[0].enabled,false);
  assert.equal(rows[0].lastRunAt,null);
  assert.equal(rows[1].id,"other");
});

test("Config outage never triggers a scheduled HTTP request",async()=>{
  let calls=0;
  const runner=createApiScheduleRunner({
    configStore:{get:async()=>{throw Object.assign(Error("down"),{status:503});}},
    defaultIntervalMinutes:1,minIntervalMinutes:1,sweepIntervalMs:1000,
    appendError:async()=>{},fetchImpl:async()=>{calls++;return {ok:true};},
  });
  await assert.rejects(runner.runApiScheduleSweep(),{status:503});
  assert.equal(calls,0);
});

test("Absolute Loopback-URL auf /api/internal/ geht an den eigenen Server (Port vom NUC übernommen)", async () => {
  const base = "http://127.0.0.1:4040";
  const map = "/api/internal/feldkirchen-map?show=all&hours=24";
  for (const host of ["localhost:4000", "127.0.0.1:4000", "[::1]:4000", "localhost"])
    assert.equal(resolveScheduleUrl("http://" + host + map, base), base + map, host);
  // Andere lokale Dienste und fremde Hosts bleiben unverändert.
  for (const url of ["http://localhost:3100/api/chat", "http://localhost:4000/api/protocol", "https://example.org/api/internal/x",
    "http://user:pw@localhost:4000/api/internal/x", "http://192.168.1.5:4000/api/internal/x"])
    assert.equal(resolveScheduleUrl(url, base), url, url);
  // Lauf: der eigene Server wird mit dem Map-Token aufgerufen (mapScheduleFetch prüft den Ursprung).
  const { mapScheduleFetch } = await import("../utils/realtimeSecurity.mjs");
  let storage = [{ ...buildBaseEntry({ id: "n", url: "http://localhost:4000" + map, mode: "interval", intervalMinutes: 5, lastRunAt: null }), lastError: "fetch failed (ECONNREFUSED 127.0.0.1:4000)" }];
  const calls = [];
  const runner = createApiScheduleRunner({
    scheduleFile: "/x.json", ...API_OPTIONS, sweepIntervalMs: 1000, appendError: async () => {},
    readJson: async () => storage, writeJson: async (_f, next) => { storage = next; return next; },
    fetchImpl: mapScheduleFetch(async (url, opts) => { calls.push([url, new Headers(opts.headers).get("x-einfo-map-token")]); return { ok: true, status: 200 }; }, base, "tok"),
    nowProvider: () => Date.UTC(2024, 0, 1), baseUrl: base,
  });
  await runner.runApiScheduleSweep();
  assert.deepEqual(calls, [[base + map, "tok"]]);
  assert.equal(storage[0].lastError, null);
  assert.equal(storage[0].url, "http://localhost:4000" + map, "gespeicherte Konfiguration bleibt unverändert");
});
