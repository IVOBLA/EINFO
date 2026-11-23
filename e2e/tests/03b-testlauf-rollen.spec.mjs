// PRIO 1 – Nachspielen des Übungslaufs ESAS v1.4 (17.–20.11.2026), verkürzt.
// Jede PERSON ist ein EIGENER Playwright-Worker (eigener Browser, eigene Sitzung; die Meldestelle hat 3 Personen = 3 Worker) und spielt NUR ihre eigenen Handlungen
// aus dem echten Übungslauf nach (Meldungen, Aufgaben, Bestätigungen) – im Zeitverlauf des Originals, aber stark gestaucht.
// Die Stellen sprechen sich nicht ab: Wer auf eine Meldung antwortet (Feld „zu"), wartet, bis sie auf dem Server steht.
// Start:  npm run test:testlauf   (Auswertung danach in tests/03c)
import { test, expect } from "@playwright/test";
import { asRole, createProtocolApi, createProtocolUI, listProtocols, rnd, sleep, watchServerErrors } from "../support/helpers.mjs";
import { uiAnlegenErlaubt } from "../support/credentials.mjs";
import { PERSONEN_LISTE } from "../support/testlauf-config.mjs";
import { WARTE_ALLE_MS, NACHLAUF_AUFGABEN_MS, ENDANSICHT_MS } from "../support/laufzeit.mjs";
import { FX, RUN, START, MS_PRO_MIN, UI_ANTEIL, DAUER_S, AUTO_AUFGABEN, erwarteteAutoAufgaben, pruefeStart, text, taskTitle, empfaenger, laufEintraege, waitFor, warteBis } from "../support/testlauf.mjs";

test.describe.configure({ mode: "parallel" });

const N = FX.protokolle.length;

for (const person of PERSONEN_LISTE) {
  const { key, name } = person;
  test(`Übungslauf v1.4 nachspielen: ${name} @prio1`, async ({ browser }) => {
    pruefeStart();
    const s = await asRole(browser, key);
    const errors = [];
    watchServerErrors(s.page, errors);
    const obsPage = await s.context.newPage(); // Beobachter-Seite: Stelle schaut ständig in ihre Übersichten
    obsPage.on("pageerror", (e) => s.problems.push(`pageerror(obs): ${e.message}`));
    watchServerErrors(obsPage, errors);

    // ------------------------------------------------------------- eigene Handlungen aus dem Übungslauf
    const events = [];
    // Meldungen einer Stelle werden reihum auf ihre Personen verteilt; Aufgaben, Bestätigungen und Auto-Aufgaben gehören zur Stelle
    // (nicht zur einzelnen Person) → nur die erste Person der Stelle bearbeitet sie
    const erste = person.nr === 1;
    FX.protokolle.filter((e) => e.von === key).filter((_, i) => i % person.anzahl === person.nr - 1).forEach((e) => events.push({ t: e.t, run: () => legeMeldungAn(e) }));
    if (erste) FX.aufgaben.forEach((a, i) => { if (a.rolle === key) events.push({ t: a.t, run: () => bearbeiteEigeneAufgabe(i, a) }); });
    if (erste && key === "LTSTB") FX.protokolle.filter((e) => e.bestaetigt).forEach((e) => events.push({ t: e.t + 1.5, run: () => bestaetige(e) }));
    events.sort((a, b) => a.t - b.t);
    const versatz = rnd(0, Math.round(MS_PRO_MIN * 3)); // jede Stelle „tickt" leicht anders → nicht synchron

    // Die Oberfläche kann nur eine Eingabe gleichzeitig (eine Seite) → UI-Anlagen dieser Stelle laufen nacheinander
    let uiReihe = Promise.resolve();
    const uiEinzeln = (fn) => { const p = uiReihe.then(fn); uiReihe = p.catch(() => {}); return p; };
    // Prüft einmal, ob das Eingabeformular für diese Stelle bedienbar ist (Rolle mit Protokoll-Schreibrecht)
    let uiFaehig;
    async function kannOberflaeche() {
      if (uiFaehig === undefined) {
        await s.page.goto("/#/protokoll/neu");
        uiFaehig = await expect(s.page.locator('input[name="datum"]')).toBeEnabled({ timeout: 6000 }).then(() => true, () => false);
      }
      return uiFaehig;
    }
    const zeit = { ui: 0, uiN: 0, api: 0, apiN: 0, zuWarten: 0, takt: 0 };
    async function legeMeldungAn(e) {
      let zu = null;
      const tz = Date.now();
      if (e.zu) { // Antwort auf eine frühere Meldung: warten, bis sie existiert (sie kann von einer anderen Stelle stammen)
        zu = (await waitFor(async () => (await laufEintraege(s.api)).map.get(e.zu), { what: `Meldung ${e.zu} (Bezug von ${e.n})` })).nr;
      }
      zeit.zuWarten += Date.now() - tz;
      const daten = {
        infoTyp: e.infoTyp, richtung: e.richtung, anvon: e.anvon, kanalNr: e.kanalNr, information: text(e),
        ergehtAn: empfaenger(e), ergehtAnText: e.ergehtAnText, prioritaet: e.prioritaet, massnahmen: e.massnahmen,
      };
      const ui = !zu && uiAnlegenErlaubt(key, true) && Math.random() < UI_ANTEIL && (await kannOberflaeche());
      const t0 = Date.now();
      let res;
      if (ui) {
        res = await uiEinzeln(() => createProtocolUI(s.page, daten));
      } else {
        res = await createProtocolApi(s.api, { ...daten, zu });
        // Hat die Rolle im Zielsystem kein Protokoll-Schreibrecht, legt sie – wie im Übungslauf S2/S4/S5 – die Meldung über das Aufgabenboard an
        if (res.status === 403) res = await createProtocolApi(s.api, { ...daten, zu, headers: { "x-protocol-task-override": "1" } });
        if (res.status === 403) throw new Error(`${key} darf im Zielsystem weder im Protokoll noch über das Aufgabenboard anlegen (403). Rolle "${s.user.role}" mit Rechten anlegen (E2E_PROVISION=1) oder Rechte von ${s.user.username} anpassen.`);
      }
      if (ui) { zeit.ui += Date.now() - t0; zeit.uiN += 1; } else { zeit.api += Date.now() - t0; zeit.apiN += 1; }
      expect(res.ok, `${name}: Meldung ${e.n} (${ui ? "UI" : "API"}) → ${res.status} ${JSON.stringify(res).slice(0, 300)}`).toBe(true);
    }

    async function bestaetige(e) {
      const x = await waitFor(async () => (await laufEintraege(s.api)).map.get(e.n), { what: `Meldung ${e.n} zum Bestätigen` });
      // Ist die Meldung gerade bei der Meldestelle in Bearbeitung (Sperre 423), versucht LtStb es – wie im Betrieb – erneut
      let r;
      for (let versuch = 0; versuch < 20; versuch += 1) {
        r = await s.api.put(`/api/protocol/${x.nr}`, { data: { otherRecipientConfirmation: { confirmed: true } } });
        if (r.status() !== 423) break;
        await sleep(1000);
      }
      expect(r.ok(), `LtStb-Bestätigung Nr ${x.nr}: ${r.status()} ${await r.text()}`).toBeTruthy();
    }

    const taskPause = () => sleep(Math.min(1500, rnd(1, 3) * MS_PRO_MIN));
    async function bearbeiteEigeneAufgabe(i, a) {
      const r = await s.api.post(`/api/aufgaben?role=${key}`, { data: { title: taskTitle(i, a), type: a.typ, responsible: key, status: "Neu", desc: "" } });
      expect(r.ok(), `${name}: Aufgabe anlegen ${r.status()} ${await r.text()}`).toBeTruthy();
      const id = (await r.json()).item.id;
      for (const status of ["In Bearbeitung", "Erledigt"]) {
        if (a.endStatus === "Neu" || (status === "Erledigt" && a.endStatus === "In Bearbeitung")) break;
        await taskPause();
        const sr = await s.api.post(`/api/aufgaben/${id}/status`, { data: { status, role: key } });
        expect(sr.ok(), `${name}: Status ${status}: ${await sr.text()}`).toBeTruthy();
      }
    }

    // Maßnahmen mit Verantwortlichem erzeugen automatisch Aufgaben für diese Stelle → Neu → In Bearbeitung → Erledigt
    let autoErledigt = 0;
    async function arbeiteAutoAufgaben(stop) {
      const gesehen = new Set();
      let erwartet = AUTO_AUFGABEN[key];
      while (!(stop.value && (gesehen.size >= erwartet || Date.now() - stop.at > NACHLAUF_AUFGABEN_MS))) {
        const { map } = await laufEintraege(s.api);
        if (map.size >= N) erwartet = erwarteteAutoAufgaben(map, key); // erst bekannt, wenn alle Meldungen da sind
        const nrs = new Set([...map.values()].map((x) => x.nr));
        const items = (await (await s.api.get(`/api/aufgaben?role=${key}`)).json()).items
          .filter((t) => t.meta?.source === "protokoll" && nrs.has(t.meta?.protoNr));
        for (const t of items) {
          if (gesehen.has(t.id)) continue;
          gesehen.add(t.id);
          await taskPause();
          for (const status of ["In Bearbeitung", "Erledigt"]) {
            const r = await s.api.post(`/api/aufgaben/${t.id}/status`, { data: { status, role: key } });
            expect(r.ok(), `${name}: ${status}: ${await r.text()}`).toBeTruthy();
            await taskPause();
          }
          autoErledigt += 1;
        }
        await sleep(400);
      }
    }

    // ------------------------------------------------------------- Beobachter: wechselt zwischen den Ansichten
    const stop = { value: false };
    let armed = false;
    const beobachten = async () => {
      const ansichten = ["/#/protokoll", "/aufgaben", "/"];
      for (let i = 0; !stop.value; i += 1) {
        await sleep(rnd(2500, 5000));
        if (stop.value) break;
        const ansicht = ansichten[i % ansichten.length];
        await obsPage.goto(ansicht, { waitUntil: "domcontentloaded" }).catch(() => {});
        if (ansicht !== "/#/protokoll") continue;
        await obsPage.reload({ waitUntil: "domcontentloaded" }).catch(() => {});
        // Seite braucht nach dem Neuladen etwas (7 Browser + Server unter Last): bis zu 8 s auf die erste Zeile warten
        const zeilen = () => obsPage.locator("table tbody tr").filter({ hasNotText: "— keine Einträge —" }).count().catch(() => 0);
        let rows = 0;
        for (let k = 0; k < 27 && rows === 0 && !stop.value; k += 1) { rows = await zeilen(); if (!rows) await sleep(300); }
        const api = (await listProtocols(s.api)).filter((x) => !x.DuMeBest).length;
        if (rows > 0) armed = true;
        if (armed && rows === 0 && api > 0 && !stop.value) s.problems.push(`Übersicht blieb 8 s leer obwohl ${api} offene Meldungen existieren`);
      }
    };

    // ------------------------------------------------------------- Ablauf
    let tAlle = null, tEigene = null;
    const alle = [];
    const autoTask = erste && AUTO_AUFGABEN[key] ? arbeiteAutoAufgaben(stop) : Promise.resolve();
    const beobachter = beobachten();
    try {
      // Ein Worker = eine Person → immer nur eine Handlung gleichzeitig (die weiteren Personen der Stelle sind eigene Worker)
      const slots = 1;
      const laufend = new Set();
      for (const ev of events) {
        const tw = Date.now();
        await warteBis(START + versatz + ev.t * MS_PRO_MIN);
        while (laufend.size >= slots) await Promise.race(laufend);
        zeit.takt += Date.now() - tw;
        const p = ev.run().finally(() => laufend.delete(p));
        p.catch(() => {}); // Fehler werden unten über Promise.all gemeldet
        laufend.add(p);
        alle.push(p);
      }
      await Promise.all(alle);
      tEigene = Math.round((Date.now() - START) / 1000);
      // eigene Handlungen fertig → warten, bis ALLE Stellen fertig sind (alle Meldungen stehen auf dem Server)
      await waitFor(async () => (await laufEintraege(s.api)).map.size >= N, { timeout: WARTE_ALLE_MS, what: `alle ${N} Meldungen des Laufs vorhanden` });
      tAlle = Math.round((Date.now() - START) / 1000);
    } finally {
      stop.value = true; stop.at = Date.now();
      await Promise.all([autoTask, beobachter]).catch((e) => { throw e; });
    }
    if (erste) {
      const erw = erwarteteAutoAufgaben((await laufEintraege(s.api)).map, key);
      expect(autoErledigt, `${name}: automatisch erzeugte Aufgaben erledigt`).toBeGreaterThanOrEqual(erw);
    }

    // ------------------------------------------------------------- Endansicht dieser Stelle: Übersicht vollständig
    await s.page.goto("/#/protokoll");
    await s.page.getByRole("button", { name: "Alle", exact: true }).click();
    await s.page.locator("#protocolSearch").fill(RUN);
    await expect.poll(() => s.page.locator("table tbody tr").filter({ hasNotText: "— keine Einträge —" }).count(), { timeout: ENDANSICHT_MS / 2, message: `${name}: Übersicht zeigt nicht alle ${N} Meldungen` }).toBe(N);

    test.info().annotations.push({ type: "info", description: `${name}: ${events.length} Handlungen, eigene fertig nach ${tEigene}s, alle Meldungen da nach ${tAlle}s (Zeitraffer ${DAUER_S ? `${DAUER_S}s` : "max"}), Test gesamt ${Math.round((Date.now() - START) / 1000)}s | ${JSON.stringify(zeit)}` });
    expect(errors, `${name}: Server-/Netzwerkfehler`).toEqual([]);
    expect(s.problems, `${name}: Dialoge/JS-Fehler/leere Übersicht`).toEqual([]);
    await s.close();
  });
}
