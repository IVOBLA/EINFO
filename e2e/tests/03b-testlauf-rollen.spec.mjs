// PRIO 1 – Nachspielen des Übungslaufs ESAS v1.4 (17.–20.11.2026), verkürzt.
// Jede PERSON ist ein EIGENER Playwright-Worker (eigener Browser, eigene Sitzung; die Meldestelle hat 3 Personen = 3 Worker) und spielt NUR ihre eigenen Handlungen
// aus dem echten Übungslauf nach (Meldungen, Aufgaben, Bestätigungen) – im Zeitverlauf des Originals, aber stark gestaucht.
// ALLE EINGABEN ERFOLGEN ÜBER DIE OBERFLÄCHE (Formular, Aufgabenboard, Bestätigung) – die API wird nur zum Lesen/Prüfen benutzt.
// Die Stellen sprechen sich nicht ab: Wer auf eine Meldung antwortet (Feld „zu"), wartet, bis sie auf dem Server steht.
// Start:  npm run test:testlauf   (Auswertung danach in tests/03c)
import { test, expect } from "@playwright/test";
import { asRole, createProtocolUI, protokollAusAufgabeUI, bestaetigeProtokollUI, erledigeProtokollUI, neueAufgabeUI, aufgabeWeiterschaltenUI, listProtocols, listAufgaben, beobachteProtokollIntegritaet, rnd, sleep, watchServerErrors } from "../support/helpers.mjs";
import { PERSONEN_LISTE } from "../support/testlauf-config.mjs";
import { restWartezeitBisLaufende, NACHLAUF_AUFGABEN_MS, ENDANSICHT_MS } from "../support/laufzeit.mjs";
import { FX, RUN, START, MS_PRO_MIN, MS_FENSTER, DAUER_S, AUTO_AUFGABEN, erwarteteAutoMeldungen, pruefeStart, mark, text, taskTitle, empfaenger, laufEintraege, waitFor, warteBis } from "../support/testlauf.mjs";

test.describe.configure({ mode: "parallel" });

const N = FX.protokolle.length;

for (const person of PERSONEN_LISTE) {
  const { key, name } = person;
  test(`Übungslauf v1.4 nachspielen: ${name} @prio1`, async ({ browser }) => {
    pruefeStart();
    const started = Date.now();
    let phase = "Anmeldung", total = 0, completed = 0, nextEvent = null, s;
    const active = new Map(), counts = {};
    const secs = ms => Math.max(0, Math.round(ms / 1000));
    const log = msg => console.log(`[${new Date().toLocaleTimeString("de-AT")}] [${name}] ${msg}`);
    const pulse = () => {
      const now = Date.now();
      const actions = [...active].map(([label, since]) => `${label} seit ${secs(now-since)}s`).join(", ");
      const due = nextEvent ? `; nächste: ${nextEvent.label} in ${secs(nextEvent.at-now)}s` : "";
      const remaining = DAUER_S ? `; Spielzeit verbleibend ${secs(START+DAUER_S*1000-now)}s` : "";
      log(`${phase}; ${completed}/${total} Handlungen; ${Object.entries(counts).map(([k,v])=>k+": "+v).join(", ") || "noch keine abgeschlossen"}; Laufzeit ${secs(now-started)}s${remaining}${due}${actions ? "; aktiv: "+actions : ""}`);
    };
    const track = async (label, kind, fn, scheduled = false) => {
      active.set(label, Date.now());
      const since = active.get(label);
      log("START " + label);
      try {
        const result = await fn();
        counts[kind] = (counts[kind] || 0) + 1;
        if (scheduled) completed++;
        log(`OK ${label} (${secs(Date.now()-since)}s)`);
        return result;
      } catch (error) {
        log(`FEHLER ${label} nach ${secs(Date.now()-since)}s: ${error?.name || "Error"}`);
        throw error;
      } finally { active.delete(label); }
    };
    pulse();
    const heartbeat = setInterval(pulse, 15_000);
    try {
    s = await asRole(browser, key);
    phase = "Angemeldet, Arbeitsplätze vorbereiten";
    log("Anmeldung erfolgreich");
    const errors = [];
    watchServerErrors(s.page, errors);
    const neueSeite = async () => {
      const pg = await s.context.newPage();
      pg.on("dialog", async (d) => { if (/sind sie sicher/i.test(d.message())) await d.accept().catch(() => {}); else { s.problems.push(`Dialog: ${d.message()}`); await d.dismiss().catch(() => {}); } });
      pg.on("pageerror", (e) => s.problems.push(`pageerror: ${e.message}`));
      watchServerErrors(pg, errors);
      return pg;
    };
    // Arbeitsplätze (Browser-Tabs) dieser Person: Standard einer (die weiteren Personen der Meldestelle sind eigene Worker)
    const seiten = [s.page];
    for (let i = 1; i < (key === "MS" ? MS_FENSTER : 1); i += 1) seiten.push(await neueSeite());
    const frei = [...seiten];
    const wartende = [];
    const mitSeite = async (fn) => {
      const pg = frei.length ? frei.pop() : await new Promise((res) => wartende.push(res));
      try { return await fn(pg); } finally { const next = wartende.shift(); if (next) next(pg); else frei.push(pg); }
    };
    const aufgPage = await neueSeite(); // eigene Seite für das Abarbeiten automatisch erzeugter Aufgaben
    const obsPage = await neueSeite();  // Beobachter-Seite: Stelle schaut ständig in ihre Übersichten

    // ------------------------------------------------------------- eigene Handlungen aus dem Übungslauf
    const events = [];
    // Meldungen einer Stelle werden reihum auf ihre Personen verteilt; Aufgaben, Bestätigungen und Auto-Aufgaben gehören zur Stelle
    // (nicht zur einzelnen Person) → nur die erste Person der Stelle bearbeitet sie
    const erste = person.nr === 1;
    FX.protokolle.filter((e) => e.von === key).filter((_, i) => i % person.anzahl === person.nr - 1).forEach((e) => events.push({ t: e.t, label: `Meldung ${e.n} anlegen`, kind: "Anlagen", run: () => legeMeldungAn(e) }));
    // Erledigt der Meldestelle: nach dem Anlegen, bei LtStb-Bestätigung (t + 1,5) erst danach
    if (key === "MS") FX.protokolle.filter((e) => e.von === key).filter((_, i) => i % person.anzahl === person.nr - 1).forEach((e) => events.push({ t: e.t + (e.bestaetigt ? 3 : 0.2), label: `Meldung ${e.n} erledigen`, kind: "Abschlüsse", run: () => erledige(e) }));
    if (erste) FX.aufgaben.forEach((a, i) => { if (a.rolle === key) events.push({ t: a.t, label: `Aufgabe ${i+1} anlegen/bearbeiten → ${a.endStatus}`, kind: "Aufgaben", run: () => bearbeiteEigeneAufgabe(i, a) }); });
    if (erste && key === "LTSTB") FX.protokolle.filter((e) => e.bestaetigt).forEach((e) => events.push({ t: e.t + 1.5, label: `Meldung ${e.n} bestätigen`, kind: "Bestätigungen", run: () => bestaetige(e) }));
    events.sort((a, b) => a.t - b.t);
    total = events.length;
    phase = "Übung läuft";
    pulse();
    const versatz = rnd(0, Math.round(MS_PRO_MIN * 3)); // jede Stelle „tickt" leicht anders → nicht synchron

    // Prüft einmal, ob das Eingabeformular für diese Stelle bedienbar ist (Rolle mit Protokoll-Schreibrecht)
    let uiFaehig; // Promise: mehrere gleichzeitige Meldungen prüfen nur EINMAL (sonst Ansturm auf die Seite)
    const kannFormular = () => (uiFaehig ??= (async () => {
      const pg = await neueSeite();
      await pg.goto("/#/protokoll/neu");
      const ok = await expect(pg.locator('input[name="datum"]')).toBeEnabled({ timeout: 30_000 }).then(() => true, () => false);
      await pg.close();
      return ok;
    })());
    const zeit = { meldungen: 0, meldungenN: 0, zuWarten: 0, takt: 0 };

    async function legeMeldungAn(e) {
      const tz = Date.now();
      let zu = null;
      if (e.zu) { // Antwort auf eine frühere Meldung: warten, bis sie existiert (sie kann von einer anderen Stelle stammen)
        zu = (await waitFor(async () => (await laufEintraege(s.api)).map.get(e.zu), { what: `Meldung ${e.zu} (Bezug von ${e.n})` })).nr;
      }
      zeit.zuWarten += Date.now() - tz;
      const daten = {
        infoTyp: e.infoTyp, richtung: e.richtung, anvon: e.anvon, kanalNr: e.kanalNr, information: text(e),
        ergehtAn: empfaenger(e), ergehtAnText: e.ergehtAnText, prioritaet: e.prioritaet, massnahmen: e.massnahmen, zu,
      };
      const formularOk = await kannFormular();
      const t0 = Date.now();
      const res = await mitSeite(async (pg) => {
        if (formularOk) return createProtocolUI(pg, daten);
        // Rolle ohne Protokoll-Schreibrecht: wie im Übungslauf (S2/S4/S5) über „Meldung aus Aufgabe erstellen" im Aufgabenboard
        return protokollAusAufgabeUI(pg, { title: `Meldung ${e.n} ${mark(e.n)}`, type: e.infoTyp }, daten);
      });
      zeit.meldungen += Date.now() - t0; zeit.meldungenN += 1;
      expect(res.ok, `${name}: Meldung ${e.n} → ${res.status} ${JSON.stringify(res).slice(0, 300)}`).toBe(true);
    }

    // Wie im Übungslauf schließt die Meldestelle jede Meldung mit „Erledigt" ab (DuMeBest, Druck) – als eigene Handlung NACH dem Anlegen.
    // Meldungen, die der LtStb bestätigt, werden erst erledigt, wenn die Bestätigung vorliegt (erledigte Meldungen sind schreibgeschützt).
    async function erledige(e) {
      const x = await waitFor(async () => (await laufEintraege(s.api)).map.get(e.n), { what: `Meldung ${e.n} zum Erledigen` });
      if (e.bestaetigt) {
        await waitFor(async () => (await laufEintraege(s.api)).map.get(e.n)?.otherRecipientConfirmation?.confirmed === true, { what: `LtStb-Bestätigung der Meldung ${e.n} vor „Erledigt"` });
      }
      const done = await mitSeite((pg) => erledigeProtokollUI(pg, x.nr));
      expect(done.ok, `${name}: Erledigt Meldung ${e.n} (Nr ${x.nr}): ${done.text ?? ""}`).toBe(true);
    }

    async function bestaetige(e) {
      const x = await waitFor(async () => (await laufEintraege(s.api)).map.get(e.n), { what: `Meldung ${e.n} zum Bestätigen` });
      const r = await mitSeite((pg) => bestaetigeProtokollUI(pg, x.nr));
      expect(r.ok, `LtStb-Bestätigung Nr ${x.nr}: ${r.status} ${r.text ?? ""}`).toBe(true);
    }

    const pause = () => sleep(Math.min(1500, rnd(1, 3) * MS_PRO_MIN));
    async function bearbeiteEigeneAufgabe(i, a) {
      const titel = taskTitle(i, a);
      await mitSeite(async (pg) => {
        await neueAufgabeUI(pg, { title: titel, type: a.typ });
        if (a.endStatus !== "Neu") await aufgabeWeiterschaltenUI(pg, titel, a.endStatus, { pause });
      });
    }

    // Maßnahmen mit Verantwortlichem erzeugen automatisch Aufgaben für diese Stelle → im Aufgabenboard Neu → In Bearbeitung → Erledigt
    const autoErledigteMeldungen = new Set();
    async function arbeiteAutoAufgaben(stop) {
      const gesehen = new Set();
      for (;;) {
        const { map } = await laufEintraege(s.api);
        const erwartet = erwarteteAutoMeldungen(map,key);
        if (stop.value && Date.now() - stop.at > NACHLAUF_AUFGABEN_MS) return;
        const marker = new Map([...map.entries()].map(([n, x]) => [String(x.nr), n]));
        const items = (await listAufgaben(s.api, key))
          .filter((t) => t.meta?.source === "protokoll" && marker.has(String(t.meta?.protoNr)));
        if (stop.value && map.size >= N && erwartet.every(n=>autoErledigteMeldungen.has(n)) &&
            items.every(t=>gesehen.has(t.id))) return;
        for (const t of items) {
          if (gesehen.has(t.id)) continue;
          const n=marker.get(String(t.meta.protoNr));
          await track(`Auto-Aufgabe zu Meldung ${n} erledigen`, "Auto-Aufgaben", async () => {
            await pause();
            await aufgPage.goto("/aufgaben");
            await aufgabeWeiterschaltenUI(aufgPage, mark(n), "Erledigt", { pause, taskId: t.id });
            // A click, missing card, or repeated status must not count as success.
            // Read the actual task by stable ID and verify its final stored status.
            await expect.poll(async ()=>(await listAufgaben(s.api,key)).find(x=>x.id===t.id)?.status,
              {timeout:45_000,message:`${name}: Aufgabe ${t.id} zu Meldung ${n} nicht erledigt`}).toBe("Erledigt");
            gesehen.add(t.id);
            autoErledigteMeldungen.add(n);
          });
        }
        await sleep(600);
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
        // Offene Meldungen VOR dem Neuladen zählen: eine erst während der Wartezeit angelegte Meldung darf die Übersicht nicht „leer" erscheinen lassen.
        const offenVorher = (await listProtocols(s.api)).filter((x) => !x.DuMeBest).map((x) => x.nr);
        await obsPage.reload({ waitUntil: "domcontentloaded" }).catch(() => {});
        // Seite braucht nach dem Neuladen etwas (neun Browser + Server auf zwei CI-Kernen): bis zu 20 s auf die erste Zeile warten
        const zeilen = () => obsPage.locator("table tbody tr").filter({ hasNotText: "— keine Einträge —" }).count().catch(() => 0);
        let rows = 0;
        for (let k = 0; k < 67 && rows === 0 && !stop.value; k += 1) { rows = await zeilen(); if (!rows) await sleep(300); }
        const offenNachher = new Set((await listProtocols(s.api)).filter((x) => !x.DuMeBest).map((x) => x.nr));
        const api = offenVorher.filter((nr) => offenNachher.has(nr)).length; // von Anfang bis Ende der Wartezeit offen
        if (rows > 0) armed = true;
        if (armed && rows === 0 && api > 0 && !stop.value) s.problems.push(`Übersicht blieb 20 s leer obwohl ${api} offene Meldungen existieren`);
      }
    };

    // ------------------------------------------------------------- Ablauf
    let tAlle = null, tEigene = null;
    const alle = [];
    const autoTask = erste && AUTO_AUFGABEN[key] ? arbeiteAutoAufgaben(stop) : Promise.resolve();
    autoTask.catch(() => {});
    const beobachter = beobachten();
    // Eine Stelle (MS-1) überwacht die ganze Zeit: Protokolleinträge dürfen nie verschwinden, Nummern nie zurückspringen
    const integritaet = erste && key === "MS" ? beobachteProtokollIntegritaet(s.api) : null;
    try {
      const laufend = new Set();
      for (const ev of events) {
        const tw = Date.now();
        nextEvent = {label:ev.label, at:START + versatz + ev.t * MS_PRO_MIN};
        phase = "Warten auf geplante Handlung oder freien Arbeitsplatz";
        await warteBis(nextEvent.at);
        while (laufend.size >= seiten.length) await Promise.race(laufend); // so viele Handlungen parallel wie Arbeitsplätze
        nextEvent = null;
        phase = "Übung läuft";
        zeit.takt += Date.now() - tw;
        const p = track(ev.label, ev.kind, ev.run, true).finally(() => laufend.delete(p));
        p.catch(() => {}); // Fehler werden unten über Promise.all gemeldet
        laufend.add(p);
        alle.push(p);
      }
      phase = "Warten auf eigene laufende Handlungen";
      await Promise.all(alle);
      tEigene = Math.round((Date.now() - START) / 1000);
      await s.page.goto("/#/protokoll"); // Bearbeitungsansicht verlassen (gibt evtl. Sperre frei)
      phase = `Warten auf alle ${N} Meldungen`;
      let letzteMap = new Map();
      try {
        await waitFor(async () => {
          letzteMap = (await laufEintraege(s.api)).map;
          phase = `Warten auf alle Meldungen: ${letzteMap.size}/${N}`;
          return letzteMap.size >= N;
        }, { timeout: restWartezeitBisLaufende(START), what: `alle ${N} Meldungen des Laufs vorhanden` });
      } catch (error) {
        const fehlen = FX.protokolle.filter(e=>!letzteMap.has(e.n)).map(e=>e.n);
        throw new Error(`${error.message}; Stand ${letzteMap.size}/${N}; fehlende Meldungen: ${fehlen.join(", ")}`,{cause:error});
      }
      tAlle = Math.round((Date.now() - START) / 1000);
    } finally {
      phase = "Nachlauf: automatische Aufgaben und Beobachter";
      stop.value = true; stop.at = Date.now();
      await Promise.all([autoTask, beobachter]);
      if (integritaet) s.problems.push(...(await integritaet.stop()).map((m) => `Protokoll-Integrität: ${m}`));
    }
    if (erste) {
      const erwartet = erwarteteAutoMeldungen((await laufEintraege(s.api)).map, key);
      const fehlen = erwartet.filter(n=>!autoErledigteMeldungen.has(n));
      expect(fehlen, `${name}: automatische Aufgaben fehlen/nicht erledigt: Meldungen ${fehlen.join(", ")}`).toEqual([]);
    }

    phase = "Endansicht und Integritätsprüfung";
    // ------------------------------------------------------------- Endansicht dieser Stelle: Übersicht vollständig
    await s.page.goto("/#/protokoll");
    await s.page.getByRole("button", { name: "Alle", exact: true }).click();
    await s.page.locator("#protocolSearch").fill(RUN);
    await expect.poll(() => s.page.locator("table tbody tr").filter({ hasNotText: "— keine Einträge —" }).count(), { timeout: ENDANSICHT_MS / 2, message: `${name}: Übersicht zeigt nicht alle ${N} Meldungen` }).toBe(N);

    test.info().annotations.push({ type: "info", description: `${name}: ${events.length} Handlungen über die Oberfläche, eigene fertig nach ${tEigene}s, alle Meldungen da nach ${tAlle}s (Zeitraffer ${DAUER_S ? `${DAUER_S}s` : "max"}), ${JSON.stringify(zeit)}` });
    expect(errors, `${name}: Server-/Netzwerkfehler`).toEqual([]);
    expect(s.problems, `${name}: Dialoge/JS-Fehler/leere Übersicht`).toEqual([]);
    phase = "Abgeschlossen";
    pulse();
    } finally {
      clearInterval(heartbeat);
      if (s) await s.close();
    }
  });
}
