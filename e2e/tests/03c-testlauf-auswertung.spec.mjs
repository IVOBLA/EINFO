// Auswertung des nachgespielten Übungslaufs (läuft erst, wenn ALLE Stellen in tests/03b fertig sind).
// Prüft gegen die Originaldaten: Jede Meldung genau einmal, alle Felder korrekt, Bezüge richtig, Bestätigungen, Aufgaben, Übersichten.
import { test, expect } from "@playwright/test";
import { asRole, assertProtocolShape } from "../support/helpers.mjs";
import { verifyProtocolRunCsv } from "../support/journal-integrity.mjs";
import { FX, RUN, AUTO_AUFGABEN, erwarteteAutoMeldungen, pruefeStart, taskTitle, text, empfaenger, laufEintraege } from "../support/testlauf.mjs";

const canon = (k) => String(k).toUpperCase();

test("Übungslauf v1.4: Gesamtergebnis stimmt mit den Originaldaten überein @prio1", async ({ browser }) => {
  pruefeStart();
  const lt = await asRole(browser, "LTSTB");
  try {
  console.log("[Auswertung] Meldungen und Endzustände prüfen");
  const { all, map } = await laufEintraege(lt.api);

  // 1) jede Meldung genau einmal, keine doppelten Protokollnummern
  expect(map.size, "Anzahl Meldungen des Laufs").toBe(FX.protokolle.length);
  const vorkommen = all.filter((x) => String(x.information).includes(`[${RUN}#`)).length;
  expect(vorkommen, "Doppelt angelegte Meldungen").toBe(FX.protokolle.length);
  const nrs = all.map((x) => x.nr);
  expect(new Set(nrs).size, "doppelte Protokollnummern").toBe(nrs.length);

  // 2) Felder je Meldung wie im Übungslauf
  const fehler = [];
  for (const e of FX.protokolle) {
    const x = map.get(e.n);
    const id = `Nr ${x?.nr} (Original ${e.nrOriginal})`;
    if (!x) { fehler.push(`${id}: fehlt`); continue; }
    const msErledigt = e.von === "MS"; // die Meldestelle schließt ihre Meldungen mit „Erledigt" ab (03b) und druckt dabei
    const shape = assertProtocolShape(x, { richtung: e.richtung, nachErledigt: msErledigt });
    if (shape.length) fehler.push(`${id}: ${shape.join(", ")}`);
    if (x.information !== text(e)) fehler.push(`${id}: Text weicht ab`);
    if (x.infoTyp !== e.infoTyp) fehler.push(`${id}: infoTyp ${x.infoTyp} ≠ ${e.infoTyp}`);
    if (!String(x.anvon).includes(e.anvon)) fehler.push(`${id}: anvon "${x.anvon}" enthält nicht "${e.anvon}"`);
    if (Boolean(x.uebermittlungsart?.ein) !== (e.richtung === "ein")) fehler.push(`${id}: Richtung`);
    if (String(x.uebermittlungsart?.kanalNr ?? "") !== e.kanalNr) fehler.push(`${id}: Kanal "${x.uebermittlungsart?.kanalNr}" ≠ "${e.kanalNr}"`);
    if ([...(x.ergehtAn ?? [])].sort().join() !== [...empfaenger(e)].sort().join()) fehler.push(`${id}: ergehtAn ${x.ergehtAn} ≠ ${empfaenger(e)}`);
    if ((x.ergehtAnText ?? "") !== e.ergehtAnText) fehler.push(`${id}: ergehtAnText`);
    if (e.prioritaet && !x.prioritaet) fehler.push(`${id}: Priorität fehlt`);
    if (!msErledigt && x.printCount !== 0) fehler.push(`${id}: printCount ${x.printCount}`);
    if (msErledigt && x.DuMeBest !== true) fehler.push(`${id}: von der Meldestelle nicht erledigt (DuMeBest)`);
    if (x.meta?.createdByRole !== canon(e.von)) fehler.push(`${id}: erfasst von ${x.meta?.createdByRole} statt ${canon(e.von)}`);
    if (e.zu) {
      const ziel = map.get(e.zu);
      if (String(x.zu) !== String(ziel?.nr)) fehler.push(`${id}: Bezug zu ${x.zu} ≠ ${ziel?.nr}`);
    }
    if (e.bestaetigt && !(x.otherRecipientConfirmation?.confirmed && x.otherRecipientConfirmation?.byRole === "LTSTB")) fehler.push(`${id}: nicht von LtStb bestätigt`);
  }
  expect(fehler, `Abweichungen:\n${fehler.join("\n")}`).toEqual([]);

  // Read the real exported protocol.csv, not the current-state Geschäftsbuch.
  // Only an authorized account may download it; a missing permission is a
  // test failure, not silently skipped. Do not modify roles on a remote server.
  console.log("[Auswertung] Meldungshistorie (protocol.csv) herunterladen und prüfen");
  const admin = await asRole(browser, "ADMIN");
  try {
    const csv = await admin.api.get("/api/protokolle/meldungsverlauf/download");
    expect(csv.ok(), `protocol.csv Download: HTTP ${csv.status()} (Admin benötigt Protokolle-Leserecht)`).toBe(true);
    const expected = FX.protokolle.map(e => {
      const item = map.get(e.n);
      return {item, expectDone: e.von === "MS", expectConfirmed: !!e.bestaetigt,
        responsibleRoles: item.meta?.createdVia === "task-board" ? [] : e.massnahmen.map(m=>canon(m.verantwortlich))};
    });
    const result = verifyProtocolRunCsv(await csv.text(), expected, RUN);
    console.log(`[Auswertung] ${expected.length} Meldungen, ${result.rowCount} Journalzeilen, ${result.errors.length} Abweichungen`);
    expect(result.errors, result.errors.join("\n")).toEqual([]);
    test.info().annotations.push({type:"info",description:`protocol.csv: ${result.rowCount} geprüfte Aktionszeilen für ${expected.length} Meldungen`});
  } finally { await admin.close(); }

  // 3) Aufgaben: Eigene Aufgaben mit Endstatus wie im Übungslauf, automatische S2-Aufgaben erledigt
  console.log("[Auswertung] Aufgaben und Übersichten prüfen");
  const nrSet = new Set([...map.values()].map((x) => String(x.nr)));
  const rollen = [...new Set([...FX.aufgaben.map((a) => a.rolle), ...Object.keys(AUTO_AUFGABEN)])];
  for (const r of rollen) {
    const s = await asRole(browser, r);
    const items = (await (await s.api.get(`/api/aufgaben?role=${r}`)).json()).items;
    FX.aufgaben.forEach((a, i) => {
      if (a.rolle !== r) return;
      const t = items.find((x) => x.title === taskTitle(i, a));
      expect(t, `${r}: Aufgabe "${a.titel}" fehlt`).toBeTruthy();
      expect(t.status, `${r}: Aufgabe "${a.titel}"`).toBe(a.endStatus);
    });
    if (AUTO_AUFGABEN[r]) {
      const auto = items.filter((t) => t.meta?.source === "protokoll" && nrSet.has(String(t.meta?.protoNr)));
      for (const n of erwarteteAutoMeldungen(map,r)) {
        const gz=String(map.get(n).nr);
        const tasks=auto.filter(t=>String(t.meta?.protoNr)===gz);
        expect(tasks.length,`${r}: genau eine automatische Aufgabe zu Meldung ${n} (GZ ${gz})`).toBe(1);
        expect(tasks[0].status,`${r}: Aufgabe zu Meldung ${n} (GZ ${gz})`).toBe("Erledigt");
      }
      expect(auto.filter((t) => t.status !== "Erledigt"), `${r}: offene automatische Aufgaben`).toEqual([]);
    }
    await s.close();
  }

  // 4) Übersichten (Oberfläche): vollständig, Zähler passt, Suche findet alles
  await lt.page.goto("/#/protokoll");
  await lt.page.getByRole("button", { name: "Alle", exact: true }).click();
  await expect(lt.page.getByText(new RegExp(`Alle Meldungen \\(${all.length}\\)`))).toBeVisible({ timeout: 20_000 });
  await lt.page.locator("#protocolSearch").fill(RUN);
  await expect.poll(() => lt.page.locator("table tbody tr").filter({ hasNotText: "— keine Einträge —" }).count(), { timeout: 20_000 }).toBe(FX.protokolle.length);
  } finally { await lt.close(); }
});
