// Regression Übungslauf v1.4: Die im echten Lauf gemeldeten Fehler müssen mit dem aktuellen Softwarestand AUSBLEIBEN.
//  A) Doppelte Einträge  – echte Muster: identische Meldung im selben Moment / nach 9, 21, 59 s nochmals gespeichert,
//     dreimal „Meldung aus Aufgabe erstellen" (0 / 9,7 / 10,2 s) → je Meldung genau EIN Eintrag.
//  B) Leere Protokollliste – Übersicht bei langsamem / fehlgeschlagenem GET /api/protocol und großem Datenbestand.
// Eingaben nur über die Oberfläche; die API dient ausschließlich zum Lesen/Prüfen. EINZIGE Ausnahme: das Befüllen
// des Datenbestands für Test B (seedProtocols, ~130 Einträge à ~5 KB wie im echten Lauf: ≈ 700 KB Antwort).
import { test, expect } from "@playwright/test";
import { asRole, listProtocols, createProtocolUI, fuelleUndSpeichereProtokoll, neueAufgabeUI, aufgabenKarte, seedProtocols, sleep, uniq } from "../support/helpers.mjs";

const anzahl = (items, text) => items.filter((x) => String(x.information ?? "").includes(text)).length;

test.describe("Regression Übungslauf @prio1", () => {
  test("A1: Mehrfach-Auslösen (Klick + Strg+S + Strg+Enter im selben Moment) erzeugt genau einen Eintrag", async ({ browser }) => {
    const ms = await asRole(browser, "MS");
    try {
      const text = uniq("Regr-A1");
      await ms.page.goto("/#/protokoll/neu");
      await expect(ms.page.getByRole("button", { name: "Speichern", exact: true })).toBeEnabled({ timeout: 30_000 });
      // Formular füllen, aber nicht speichern: wir lösen das Speichern selbst mehrfach aus
      const speichern = ms.page.getByRole("button", { name: "Speichern", exact: true });
      const posts = [];
      ms.page.on("request", (r) => { if (r.url().endsWith("/api/protocol") && r.method() === "POST") posts.push(Date.now()); });
      // fuelleUndSpeichereProtokoll klickt selbst einmal; zusätzlich feuern wir parallel Tastenkürzel
      const ersteSpeicherung = fuelleUndSpeichereProtokoll(ms.page, { information: text });
      await sleep(0);
      await Promise.allSettled([
        ms.page.keyboard.press("Control+S"),
        ms.page.keyboard.press("Control+Enter"),
        speichern.dblclick({ timeout: 2_000 }),
      ]);
      await ersteSpeicherung.catch(() => {});
      await sleep(2_000);
      const items = await listProtocols(ms.api);
      expect(anzahl(items, text), "Mehrfach-Auslösen darf nur einen Eintrag erzeugen").toBe(1);
      expect(ms.problems.filter((p) => !/Doppelerfassung|gleichlautende/i.test(p)), ms.problems.join("\n")).toEqual([]);
    } finally { await ms.close(); }
  });

  test("A2: Dieselbe Meldung in zwei Tabs derselben Person (Sitzung) → nur ein Eintrag, kein Absturz", async ({ browser }) => {
    const ms = await asRole(browser, "MS");
    try {
      const text = uniq("Regr-A2");
      const zweite = await ms.context.newPage();
      zweite.on("dialog", (d) => d.dismiss().catch(() => {})); // Rückfrage „Trotzdem speichern?" → Nein
      ms.page.on("dialog", (d) => d.dismiss().catch(() => {}));
      await Promise.allSettled([
        createProtocolUI(ms.page, { information: text, anvon: "Regr Absender" }),
        createProtocolUI(zweite, { information: text, anvon: "Regr Absender" }),
      ]);
      await sleep(1_500);
      const items = await listProtocols(ms.api);
      expect(anzahl(items, text), "gleichlautende Meldung aus zwei Tabs darf nicht doppelt angelegt werden").toBe(1);
    } finally { await ms.close(); }
  });

  test("A3: Nach Verzögerung nochmals speichern (langsame Antwort 12 s) → kein zweiter Eintrag", async ({ browser }) => {
    test.setTimeout(120_000);
    const ms = await asRole(browser, "MS");
    try {
      const text = uniq("Regr-A3");
      // Antwort des POST wie bei schlechtem Netz verzögern: Nutzer sieht keine Rückmeldung und speichert erneut (Muster 8,9 / 22,9 / 58,9 s)
      await ms.page.route("**/api/protocol", async (route) => {
        if (route.request().method() === "POST") await sleep(12_000);
        await route.continue();
      });
      ms.page.on("dialog", (d) => d.dismiss().catch(() => {}));
      await ms.page.goto("/#/protokoll/neu");
      const ersteSpeicherung = fuelleUndSpeichereProtokoll(ms.page, { information: text });
      await sleep(6_000);
      await ms.page.keyboard.press("Control+S").catch(() => {});
      await ms.page.getByRole("button", { name: "Speichern", exact: true }).click({ timeout: 2_000 }).catch(() => {});
      await ersteSpeicherung.catch(() => {});
      await sleep(3_000);
      const items = await listProtocols(ms.api);
      expect(anzahl(items, text), "Wiederholtes Speichern bei langsamer Antwort darf nur einen Eintrag liefern").toBe(1);
    } finally { await ms.close(); }
  });

  test("A4: 'Meldung aus Aufgabe erstellen' dreimal hintereinander (S5-Muster) → genau ein Eintrag", async ({ browser }) => {
    test.setTimeout(120_000);
    const s5 = await asRole(browser, "S5");
    try {
      const titel = uniq("Regr-A4");
      s5.page.on("dialog", (d) => d.accept().catch(() => {}));
      await neueAufgabeUI(s5.page, { title: titel });
      const karte = aufgabenKarte(s5.page, titel);
      await karte.getByTitle("Meldung aus Aufgabe erstellen").click();
      await expect(s5.page.locator('input[name="datum"]')).toBeVisible({ timeout: 15_000 });
      const ersteSpeicherung = fuelleUndSpeichereProtokoll(s5.page, { information: titel, anvon: "Regr S5" });
      await sleep(1_000);
      await s5.page.keyboard.press("Control+S").catch(() => {});
      await sleep(9_000);
      await s5.page.keyboard.press("Control+S").catch(() => {});
      await ersteSpeicherung.catch(() => {});
      await sleep(2_000);
      const items = await listProtocols(s5.api);
      expect(anzahl(items, titel), "aus derselben Aufgabe darf nur ein Protokolleintrag entstehen").toBe(1);
    } finally { await s5.close(); }
  });

  test("B1: Übersicht wird bei großem Bestand, langsamem und fehlschlagendem GET nie leer", async ({ browser }) => {
    test.setTimeout(240_000);
    const ms = await asRole(browser, "MS");
    try {
      // ABWEICHUNG von „nur GUI": Bestand wie im echten Lauf (≈130 Einträge à ~5 KB) per API befüllen
      const fuell = "Lagetext ".repeat(550);
      await seedProtocols(ms.api, 130, { make: (i) => ({ information: `${uniq(`Regr-B-${i}`)} ${fuell}`, richtung: i % 3 === 0 ? "aus" : "ein", anvon: `Quelle ${i % 7}` }) });
      const gesamt = (await listProtocols(ms.api)).length;
      expect(gesamt).toBeGreaterThanOrEqual(130);

      const leer = [];
      let modus = "langsam";
      await ms.page.route("**/api/protocol", async (route) => {
        if (route.request().method() !== "GET") return route.continue();
        if (modus === "langsam") { await sleep(4_000); return route.continue(); }
        if (modus === "fehler") return route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ ok: false }) });
        return route.abort("failed");
      });
      await ms.page.goto("/#/protokoll");
      await ms.page.getByRole("button", { name: "Alle", exact: true }).click().catch(() => {});
      await expect(ms.page.locator("table tbody tr").first()).toBeVisible({ timeout: 30_000 });
      const zeilenVorher = await ms.page.locator("table tbody tr").count();
      expect(zeilenVorher).toBeGreaterThan(0);

      // Beobachter: Tabelle darf nie wieder leer werden, auch wenn die nächsten Abfragen (5-s-Polling) scheitern
      let stop = false;
      const beobachter = (async () => {
        while (!stop) {
          const n = await ms.page.locator("table tbody tr").count().catch(() => -1);
          const keine = await ms.page.getByText("— keine Einträge —").count().catch(() => 0);
          if (n === 0 || keine > 0) leer.push(`leer (Modus ${modus}, Zeilen ${n})`);
          await sleep(250);
        }
      })();
      for (const m of ["fehler", "abbruch", "langsam"]) { modus = m; await sleep(12_000); }
      stop = true; await beobachter;
      expect(leer, "Übersicht war zwischenzeitlich leer").toEqual([]);
      expect(await ms.page.locator("table tbody tr").count()).toBeGreaterThan(0);

      // Standardansicht „Offen" nach Reload: darf nicht fälschlich „leer" bleiben, solange es offene Meldungen gibt
      modus = "normal"; await ms.page.unroute("**/api/protocol");
      await ms.page.reload();
      await ms.page.getByRole("button", { name: "Offen" }).click().catch(() => {});
      await expect(ms.page.locator("table tbody tr").first()).toBeVisible({ timeout: 30_000 });
    } finally { await ms.close(); }
  });
});
