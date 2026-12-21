// PRIO 1 – Verkürzter Verlauf eines Übungslaufs (Hochwasser), wie im Testlauf ESAS v1.4:
//   Meldestelle nimmt Lagemeldungen entgegen → LtStb bestätigt und erteilt Aufträge mit Maßnahmen →
//   S2 legt Einsatzstellen an und führt sie → S1/S3–S6 arbeiten ihre Aufgaben ab (Neu → In Bearbeitung → Erledigt).
// ALLE Stellen laufen gleichzeitig, aber NICHT synchron: eigener Browser-Kontext, eigenes Tempo, keine Absprache –
// sie erfahren voneinander nur über den Serverzustand (wie im echten Einsatz).
import { test, expect } from "@playwright/test";
import { operationalOptions, protocolOptions, cardOptions, taskOptions, asRole, createProtocolApi, createProtocolUI, listProtocols, assertProtocolShape, uniq, rnd, sleep, watchServerErrors } from "../support/helpers.mjs";
import { uiAnlegenErlaubt } from "../support/credentials.mjs";

const LAGEN = [
  { ort: "Tiebelbrücke, 10.-Oktober-Straße", text: "Tiebel führt Hochwasser, Brücke gesperrt", massnahmen: [["Sandsäcke liefern", "S4"], ["Sperre einrichten", "S3"]] },
  { ort: "Ossiach, Uferstraße", text: "Keller überflutet, Pumpen benötigt", massnahmen: [["Pumpen bereitstellen", "S3"], ["Verpflegung Einsatzkräfte", "S4"]] },
  { ort: "Feldkirchen, Waiern", text: "Straße unterspült, Verkehrsumleitung erforderlich", massnahmen: [["Umleitung planen", "S5"], ["Information Bevölkerung", "S6"]] },
];
const ARBEITER = ["S1", "S3", "S4", "S5", "S6", "LTSTBSTV"]; // arbeiten ihre Aufgaben ab

async function waitFor(fn, { timeout = 60_000, interval = 250, what = "Bedingung" } = {}) {
  const t0 = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - t0 > timeout) throw new Error(`Timeout (${timeout} ms) beim Warten auf: ${what}`);
    await sleep(interval);
  }
}

test("Verkürzter Simulationsverlauf: alle Stellen parallel, unsynchron @prio1", async ({ browser }) => {
  test.setTimeout(180_000);
  const RUN = uniq("SIM");
  const keys = ["MS", "LTSTB", "S2", ...ARBEITER];
  const st = Object.fromEntries((await Promise.all(keys.map((k) => asRole(browser, k)))).map((s) => [s.key, s]));
  const errors = [];
  Object.values(st).forEach((s) => watchServerErrors(s.page, errors));
  const mine = (all) => all.filter((x) => String(x.information).includes(RUN));
  const protocols = async () => mine(await listProtocols(st.LTSTB.api));
  const ltOnline = true; // LtStb arbeitet im Szenario → S3 schreibt über API (Oberfläche gesperrt)

  // ---------- Meldestelle ----------
  const meldestelle = async () => {
    for (const [i, lage] of LAGEN.entries()) {
      await sleep(rnd(300, 1600));
      const res = await createProtocolUI(st.MS.page, {
        infoTyp: "Lagemeldung", richtung: "ein", anvon: "Gemeinde Feldkirchen", kanalNr: "bot",
        information: `${RUN} Lage ${i + 1}: ${lage.text} (${lage.ort})`, ergehtAn: ["LtStb", "S2"],
      });
      expect(res.ok, `MS Lage ${i + 1}: ${JSON.stringify(res)}`).toBe(true);
      if (Math.random() < 0.7) { // Rückmeldung nach außen (Ausgang)
        await sleep(rnd(200, 900));
        const out = await createProtocolUI(st.MS.page, {
          infoTyp: "Information", richtung: "aus", anvon: "Gemeinde Feldkirchen", kanalNr: "bot",
          information: `${RUN} Rückmeldung zu Lage ${i + 1}: Einheiten sind unterwegs`, ergehtAnText: "Gemeinde Feldkirchen",
        });
        expect(out.ok, JSON.stringify(out)).toBe(true);
      }
    }
  };

  // ---------- LtStb: bestätigt jede Lage, erteilt Auftrag mit Maßnahmen ----------
  const ltstb = async () => {
    const done = new Set();
    await waitFor(async () => {
      for (const e of (await protocols()).filter((x) => x.infoTyp === "Lagemeldung" && x.uebermittlungsart?.ein)) {
        if (done.has(e.nr)) continue;
        await sleep(rnd(200, 1200)); // liest erst, dann handelt
        const c = await st.LTSTB.api.put(`/api/protocol/${e.nr}`, await protocolOptions(st.LTSTB.api,e.nr,{otherRecipientConfirmation:{confirmed:true}}));
        // Real concurrent editing is allowed to hold a transient lock. The
        // final confirmation and timeout still fail if it never becomes free.
        if(c.status()===423)continue;
        expect(c.ok(), `Bestätigung Nr ${e.nr}: ${c.status()} ${await c.text()}`).toBeTruthy();
        const idx = Number(/Lage (\d+)/.exec(e.information)?.[1]) - 1;
        const a = await createProtocolApi(st.LTSTB.api, {
          infoTyp: "Auftrag", richtung: "aus", anvon: "S3/S4/S5/S6", kanalNr: "bot", zu: String(e.nr),
          information: `${RUN} Auftrag zu Lage ${idx + 1}: ${LAGEN[idx].text}`, ergehtAn: [], ergehtAnText: "Stab",
          massnahmen: LAGEN[idx].massnahmen.map(([massnahme, verantwortlich]) => ({ massnahme, verantwortlich, done: false })),
        });
        expect(a.ok, JSON.stringify(a)).toBe(true);
        done.add(e.nr);
      }
      return done.size === LAGEN.length;
    }, { what: "LtStb: alle Lagen bearbeitet", timeout: 90_000 });
  };

  // ---------- S2: Einsatzstellen + Aufgaben + Statuswechsel ----------
  const s2 = async () => {
    const cards = []; // {id}
    await waitFor(async () => {
      const lagen = (await protocols()).filter((x) => x.infoTyp === "Lagemeldung");
      while (cards.length < lagen.length) {
        const idx = cards.length;
        await sleep(rnd(200, 1000));
        const r = await st.S2.api.post("/api/cards", await operationalOptions(st.S2.api,{title:`${RUN} ${LAGEN[idx].ort}`,ort:LAGEN[idx].ort,typ:"Hochwasser",columnId:"neu"}));
        expect(r.ok(), await r.text()).toBeTruthy();
        cards.push((await r.json()).card.id);
      }
      return cards.length === LAGEN.length;
    }, { what: "S2: Einsatzstellen angelegt" });
    // Statuswechsel nacheinander: neu → in-bearbeitung; alle außer der letzten → erledigt (eine bleibt „In Bearbeitung")
    for (const [i, id] of cards.entries()) {
      await sleep(rnd(300, 1500));
      let r = await st.S2.api.post(`/api/cards/${id}/move`, await cardOptions(st.S2.api,id,{from:"neu",to:"in-bearbeitung",toIndex:0}));
      expect(r.ok(), await r.text()).toBeTruthy();
      if (i < cards.length - 1) {
        await sleep(rnd(300, 1500));
        r = await st.S2.api.post(`/api/cards/${id}/move`, await cardOptions(st.S2.api,id,{from:"in-bearbeitung",to:"erledigt",toIndex:0}));
        expect(r.ok(), await r.text()).toBeTruthy();
      }
    }
    // S2-Aufgaben (automatisch aus eingehenden Lagemeldungen) abarbeiten
    await arbeiteAufgaben(st.S2, "S2", LAGEN.length);
  };

  // ---------- Aufgaben abarbeiten: Neu → In Bearbeitung → Erledigt, jede Stelle in eigenem Tempo ----------
  const stand = {}; // key → Anzahl bearbeiteter Aufgaben
  async function arbeiteAufgaben(s, key, erwartet) {
    const gesehen = new Set();
    await waitFor(async () => {
      // Ursache der früheren ECONNRESET (Node-Keep-Alive 5 s) ist im Server
      // behoben (httpServerTimeouts.mjs). Die einmalige Wiederholung bleibt
      // nur für diesen lesenden Poll; Statuswechsel werden nie wiederholt.
      const response = await s.api.get(`/api/aufgaben?role=${key}`, { maxRetries: 1 });
      expect(response.ok(), `${key}: Aufgaben laden (HTTP ${response.status()})`).toBeTruthy();
      const items = (await response.json()).items.filter((t) => t.meta?.protoNr && mine(allCache).some((p) => p.nr === t.meta.protoNr));
      for (const t of items) {
        if (gesehen.has(t.id)) continue;
        gesehen.add(t.id);
        await sleep(rnd(200, 1400));
        let r = await s.api.post(`/api/aufgaben/${t.id}/status`, await taskOptions(s.api,key,t.id,{status:"In Bearbeitung",role:key}));
        expect(r.ok(), `${key}: ${await r.text()}`).toBeTruthy();
        await sleep(rnd(300, 1800));
        r = await s.api.post(`/api/aufgaben/${t.id}/status`, await taskOptions(s.api,key,t.id,{status:"Erledigt",role:key}));
        expect(r.ok(), `${key}: ${await r.text()}`).toBeTruthy();
      }
      stand[key] = gesehen.size;
      return gesehen.size >= erwartet;
    }, { what: `${key}: ${erwartet} Aufgaben erledigt`, timeout: 120_000, interval: 400 });
  }
  let allCache = [];
  const cacheLoop = (async () => { while (!allCache.stop) { allCache = Object.assign(await protocols(), { stop: allCache.stop }); await sleep(300); } })();

  // Erwartete Aufgaben je Stelle aus den Maßnahmen
  const erwartet = {};
  for (const l of LAGEN) for (const [, v] of l.massnahmen) erwartet[v] = (erwartet[v] ?? 0) + 1;

  const arbeiterTasks = ARBEITER.map(async (key, i) => {
    await sleep(rnd(0, 1500) + i * 31);
    // Jede Stelle legt außerdem eine eigene Meldung an (S3: Oberfläche gesperrt → API)
    const daten = { infoTyp: "Information", richtung: "ein", anvon: `Stelle ${key}`, kanalNr: "bot", information: `${RUN} Meldung von ${key}`, ergehtAn: ["S2"] };
    const res = uiAnlegenErlaubt(key, ltOnline) ? await createProtocolUI(st[key].page, daten) : await createProtocolApi(st[key].api, daten);
    expect(res.ok, `${key}: ${JSON.stringify(res)}`).toBe(true);
    if (erwartet[key]) await arbeiteAufgaben(st[key], key, erwartet[key]);
  });

  try {
    await Promise.all([meldestelle(), ltstb(), s2(), ...arbeiterTasks]);
  } finally {
    allCache.stop = true; await cacheLoop;
  }

  // ======================= Endprüfung =======================
  const all = await protocols();
  const lagen = all.filter((x) => x.infoTyp === "Lagemeldung");
  const auftraege = all.filter((x) => x.infoTyp === "Auftrag");
  expect(lagen).toHaveLength(LAGEN.length);
  expect(auftraege).toHaveLength(LAGEN.length);
  const nrs = (await listProtocols(st.LTSTB.api)).map((x) => x.nr);
  expect(new Set(nrs).size, "doppelte Protokollnummern").toBe(nrs.length);

  for (const e of all) {
    expect(assertProtocolShape(e), `Nr ${e.nr} (${e.information})`).toEqual([]);
  }
  for (const e of lagen) {
    expect(e.otherRecipientConfirmation, `Lage Nr ${e.nr} nicht von LtStb bestätigt`).toMatchObject({ confirmed: true, byRole: "LTSTB" });
    expect(e.meta?.createdByRole).toBe("MS");
  }
  for (const e of auftraege) expect(e.zu, "Auftrag nicht mit Lage verknüpft").toBeTruthy();

  // Aufgaben: jede Stelle hat alle erwarteten Aufgaben, alle „Erledigt"
  for (const [key, n] of Object.entries(erwartet)) {
    const items = (await (await st[key].api.get(`/api/aufgaben?role=${key}`)).json()).items.filter((t) => t.meta?.protoNr && all.some((p) => p.nr === t.meta.protoNr));
    expect(items.length, `${key}: erwartete Aufgaben`).toBeGreaterThanOrEqual(n);
    expect(items.filter((t) => t.status !== "Erledigt"), `${key}: offene Aufgaben`).toEqual([]);
  }
  // Einsatzboard: mindestens eine Einsatzstelle bleibt „In Bearbeitung"
  const board = await (await st.S2.api.get("/api/board")).json();
  const meineKarten = (c) => (board.columns[c]?.items || []).filter((k) => String(k.content).includes(RUN));
  expect(meineKarten("in-bearbeitung").length, "mind. eine Einsatzstelle muss In Bearbeitung bleiben").toBeGreaterThanOrEqual(1);
  expect(meineKarten("erledigt")).toHaveLength(LAGEN.length - 1);
  expect(meineKarten("neu")).toHaveLength(0);

  // Übersichten zeigen am Ende alles korrekt
  const lt = st.LTSTB.page;
  await lt.goto("/#/protokoll");
  const offene = (await listProtocols(st.LTSTB.api)).filter((x) => !x.DuMeBest).length;
  await expect.poll(() => lt.locator("table tbody tr").filter({ hasNotText: "— keine Einträge —" }).count(), { timeout: 15_000 }).toBe(offene);
  await st.S2.page.goto("/");
  const boardView = st.S2.page.getByRole("switch", { name: "Ansicht Stab / BAWZ" });
  if (await boardView.getAttribute("aria-checked") !== "true") await boardView.click();
  await expect(boardView).toHaveAttribute("aria-checked", "true");
  for (const k of meineKarten("in-bearbeitung")) await expect(st.S2.page.getByText(k.content)).toBeVisible({ timeout: 15_000 });
  await st.S3.page.goto("/aufgaben");
  const s3items = (await (await st.S3.api.get("/api/aufgaben?role=S3")).json()).items;
  await expect.poll(async () => (await st.S3.page.locator(".kpi-badge").allInnerTexts()).map((t) => parseInt(t, 10)), { timeout: 15_000 })
    .toEqual(["Neu", "In Bearbeitung", "Erledigt"].map((s) => s3items.filter((t) => t.status === s).length));

  expect(errors, "Server-/Netzwerkfehler").toEqual([]);
  for (const s of Object.values(st)) expect(s.problems, `${s.key}`).toEqual([]);
  test.info().annotations.push({ type: "info", description: `${all.length} Protokolle, Aufgaben je Stelle: ${JSON.stringify(stand)}` });
  await Promise.all(Object.values(st).map((s) => s.close()));
});
