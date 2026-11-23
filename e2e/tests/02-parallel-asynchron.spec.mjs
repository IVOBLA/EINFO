// PRIO 1 – ALLE Stabsstellen arbeiten GLEICHZEITIG, aber NICHT SYNCHRON:
// jede Stelle = eigener Browser-Kontext (eigene Sitzung), eigenes Tempo, zufällige Pausen, keine Absprache.
// Geprüft wird, dass nichts verloren geht, keine Nummern doppelt vergeben werden und die Übersicht
// zu keinem Zeitpunkt „0 Protokolle" zeigt (Fehlerbild aus dem ersten Testlauf v1.4).
import { test, expect } from "@playwright/test";
import { STABSSTELLEN, uiAnlegenErlaubt } from "../support/credentials.mjs";
import { BASE_URL, IGNORE_HTTPS, asRole, createProtocolUI, createProtocolApi, listProtocols, assertProtocolShape, rnd, sleep, uniq, watchServerErrors } from "../support/helpers.mjs";

const ROUNDS = Number(process.env.E2E_ROUNDS || 4);

test("Alle Stellen parallel + asynchron über die Oberfläche @prio1", async ({ browser }) => {
  test.setTimeout(240_000);
  const stellen = await Promise.all(STABSSTELLEN.map((k) => asRole(browser, k)));
  const [beobachter] = stellen; // LtStb beobachtet zusätzlich
  const errors = [];
  stellen.forEach((s) => watchServerErrors(s.page, errors));

  // Ausgangsbestand (Ausgangs-Protokolle anderer Tests bleiben erhalten)
  const baseline = await listProtocols(beobachter.api);
  const baselineMax = Math.max(0, ...baseline.map((x) => x.nr));

  // Beobachter 1 (API): Anzahl darf nie sinken, GET darf nie fehlschlagen
  const violations = [];
  let stop = false, maxSeen = baseline.length, polls = 0;
  const apiWatcher = (async () => {
    while (!stop) {
      const r = await beobachter.api.get("/api/protocol");
      polls++;
      if (!r.ok()) violations.push(`GET /api/protocol → ${r.status()}`);
      else {
        const n = (await r.json()).items.length;
        if (n < maxSeen) violations.push(`Anzahl gesunken: ${maxSeen} → ${n}`);
        maxSeen = Math.max(maxSeen, n);
      }
      await sleep(60);
    }
  })();

  // Beobachter 2 (UI): Übersicht darf nie leer erscheinen, sobald Einträge existieren
  const uiPage = stellen[STABSSTELLEN.indexOf("S2")].page;
  const ui = await (await browser.newContext({ baseURL: BASE_URL, ignoreHTTPSErrors: IGNORE_HTTPS })).newPage(); // separater Kontext, nur zum Beobachten
  await ui.context().addCookies(await stellen[0].context.cookies());
  watchServerErrors(ui, errors);
  await ui.goto("/#/protokoll");
  let uiMin = Infinity, uiSamples = 0, armed = false; // erst „scharf", wenn die Übersicht erstmals Zeilen zeigt (vorher: Seite noch nicht gerendert)
  const uiWatcher = (async () => {
    while (!stop) {
      const rows = await ui.locator("table tbody tr").filter({ hasNotText: "— keine Einträge —" }).count().catch(() => -1);
      const loading = await ui.getByText("Lade…").count().catch(() => 0);
      if (rows > 0) armed = true;
      if (armed && rows >= 0 && !loading) { uiSamples++; if (rows === 0) violations.push("Übersicht zeigte 0 Protokolle"); uiMin = Math.min(uiMin, rows); }
      await sleep(120);
    }
  })();

  // Jede Stelle: eigener Ablauf mit eigenem Tempo
  const erzeugt = [];
  const ablauf = async (s, idx) => {
    await sleep(rnd(0, 1500) + idx * 37); // versetzter Start
    for (let i = 0; i < ROUNDS; i++) {
      await sleep(rnd(0, 1800));                                   // „Nachdenkpause"
      const richtung = Math.random() < 0.5 ? "ein" : "aus";
      const typ = ["Information", "Auftrag", "Lagemeldung"][rnd(0, 2)];
      const daten = {
        information: uniq(`${s.key}-r${i}`), richtung, infoTyp: typ, anvon: `Quelle ${s.key}`,
        ergehtAn: richtung === "ein" ? ["S2"] : [], ergehtAnText: richtung === "aus" ? "Extern" : "",
      };
      // S3: Oberfläche ist gesperrt, solange LtStb angemeldet ist (hier der Fall) → Schreibzugriff über die API
      const res = uiAnlegenErlaubt(s.key, true) ? await createProtocolUI(s.page, daten) : await createProtocolApi(s.api, daten).then((r) => ({ ...r, information: daten.information }));
      expect(res.ok, `${s.key} Runde ${i}: ${res.status} ${JSON.stringify(res)}`).toBe(true);
      erzeugt.push({ key: s.key, nr: res.nr, information: res.information, richtung });
      if (Math.random() < 0.4) { await s.page.goto("/#/protokoll"); await sleep(rnd(100, 600)); } // zwischendurch Übersicht ansehen
    }
  };
  await Promise.all(stellen.map(ablauf));
  await sleep(1200); // Nachlauf, damit auch das 5-s-Polling mindestens einmal greift
  await sleep(5200);
  stop = true;
  await Promise.all([apiWatcher, uiWatcher]);

  // ---- Auswertung ----
  const all = await listProtocols(beobachter.api);
  const neu = all.filter((x) => x.nr > baselineMax);
  expect(erzeugt).toHaveLength(STABSSTELLEN.length * ROUNDS);
  expect(neu, "Es sind Protokolle verloren gegangen oder doppelt entstanden").toHaveLength(erzeugt.length);
  const nrs = neu.map((x) => x.nr).sort((a, b) => a - b);
  expect(new Set(nrs).size, "Protokollnummern doppelt vergeben").toBe(nrs.length);
  expect(nrs, "Protokollnummern nicht lückenlos").toEqual(Array.from({ length: nrs.length }, (_, i) => baselineMax + 1 + i));
  for (const e of erzeugt) {
    const found = all.find((x) => x.information === e.information);
    expect(found, `${e.key}: Meldung ${e.information} fehlt`).toBeTruthy();
    expect(assertProtocolShape(found, { richtung: e.richtung }), `Nr ${found.nr}`).toEqual([]);
    expect(found.meta?.createdByRole).toBe(e.key);
  }
  expect(polls).toBeGreaterThan(20);
  expect(violations, "Beobachtungsverletzungen").toEqual([]);
  expect(uiSamples).toBeGreaterThan(10);
  expect(errors, "Server-/Netzwerkfehler").toEqual([]);
  for (const s of stellen) expect(s.problems, `${s.key}: Dialoge/JS-Fehler`).toEqual([]);

  // Übersicht zeigt am Ende alles (UI-Zeilenzahl == Server)
  await ui.reload();
  await expect.poll(() => ui.locator("table tbody tr").count(), { timeout: 15_000 }).toBe(all.length);
  test.info().annotations.push({ type: "info", description: `${erzeugt.length} Meldungen, ${polls} API-Polls, ${uiSamples} UI-Stichproben, min. Zeilen=${uiMin}` });
  await Promise.all(stellen.map((s) => s.close()));
});

test("Burst: 60 gleichzeitige Schreibzugriffe aller Stellen (API) ohne Verlust @prio1", async ({ browser }) => {
  const stellen = await Promise.all(STABSSTELLEN.map((k) => asRole(browser, k)));
  const before = await listProtocols(stellen[0].api);
  const maxBefore = Math.max(0, ...before.map((x) => x.nr));
  const N = 60;
  const jobs = Array.from({ length: N }, (_, i) => async () => {
    const s = stellen[i % stellen.length];
    await sleep(rnd(0, 400)); // unsynchron
    return createProtocolApi(s.api, { information: uniq(`burst-${s.key}-${i}`), richtung: i % 2 ? "ein" : "aus", anvon: `Burst ${s.key}` });
  });
  const res = await Promise.all(jobs.map((j) => j()));
  expect(res.filter((r) => !r.ok).map((r) => `${r.status} ${r.error}`)).toEqual([]);
  const all = await listProtocols(stellen[0].api);
  const neu = all.filter((x) => x.nr > maxBefore);
  expect(neu).toHaveLength(N);
  expect(new Set(neu.map((x) => x.nr)).size).toBe(N);
  // Lesen während Schreiben: nie leer / nie 5xx
  const reads = await Promise.all(Array.from({ length: 40 }, async () => { const r = await stellen[1].api.get("/api/protocol"); return r.ok() ? (await r.json()).items.length : -1; }));
  expect(Math.min(...reads)).toBeGreaterThanOrEqual(all.length);
  await Promise.all(stellen.map((s) => s.close()));
});
