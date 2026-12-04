// Regression Übungslauf v1.4: Die im echten Lauf gemeldeten Fehler müssen mit dem aktuellen Softwarestand AUSBLEIBEN.
//  A) Doppelte Einträge  – echte Muster: identische Meldung im selben Moment / nach 9, 21, 59 s nochmals gespeichert,
//     dreimal „Meldung aus Aufgabe erstellen" (0 / 9,7 / 10,2 s) → je Meldung genau EIN Eintrag.
//  B) Leere Protokollliste – Übersicht bei langsamem / fehlgeschlagenem GET /api/protocol und großem Datenbestand.
// Eingaben nur über die Oberfläche; die API dient ausschließlich zum Lesen/Prüfen. EINZIGE Ausnahme: das Befüllen
// des Datenbestands für Test B (seedProtocols, ~130 Einträge à ~5 KB wie im echten Lauf: ≈ 700 KB Antwort).
import { test, expect } from "@playwright/test";
import { asRole, nowParts, listProtocols, createProtocolUI, fuelleUndSpeichereProtokoll, neueAufgabeUI, aufgabenKarte, seedProtocols, sleep, uniq } from "../support/helpers.mjs";

const anzahl = (items, text) => items.filter((x) => String(x.information ?? "").includes(text)).length;

test.describe("Regression Übungslauf @prio1", () => {
  test("Speichern/Neu: zwei neue Meldungen nacheinander ohne erneutes Öffnen", async ({ browser }) => {
    const ms = await asRole(browser, "MS");
    try {
      await ms.page.goto("/#/protokoll/neu");
      const first = uniq("Regr-SaveNew1"), second = uniq("Regr-SaveNew2");
      const a = await fuelleUndSpeichereProtokoll(ms.page, { information: first, saveNew: true });
      expect(a.ok).toBe(true);
      const b = await fuelleUndSpeichereProtokoll(ms.page, { information: second });
      expect(b.ok).toBe(true);
      const all = await listProtocols(ms.api);
      expect(anzahl(all, first)).toBe(1);
      expect(anzahl(all, second)).toBe(1);
    } finally { await ms.close(); }
  });

  test("A1: Mehrfach-Auslösen (Klick + Strg+S + Strg+Enter im selben Moment) erzeugt genau einen Eintrag", async ({ browser }) => {
    const ms = await asRole(browser, "MS");
    try {
      const text = uniq("Regr-A1");
      await ms.page.goto("/#/protokoll/neu");
      await expect(ms.page.getByRole("button", { name: "Speichern", exact: true })).toBeEnabled({ timeout: 30_000 });
      // Formular vollständig füllen, aber NICHT speichern – erst dann alle Speicher-Auslöser gleichzeitig feuern
      const speichern = ms.page.getByRole("button", { name: "Speichern", exact: true });
      const { datum, zeit } = nowParts();
      await ms.page.locator('input[name="datum"]').fill(datum);
      await ms.page.locator('input[name="zeit"]').fill(zeit);
      await ms.page.locator('input[name="infoTyp"][value="Information"]').check();
      await ms.page.locator('input[name="anvonName"]').fill("Regr Absender");
      await ms.page.locator('input[name="kanalNr"]').fill("bot");
      await ms.page.locator('input[name="richtung"][value="ein"]').check();
      await ms.page.locator('textarea[name="information"]').fill(text);
      await ms.page.locator('input[name="ergehtAn"][value="S2"]').check();
      await expect(ms.page.locator('textarea[name="information"]')).toHaveValue(text); // Eingaben stehen
      const posts = [];
      ms.page.on("request", (r) => { if (r.url().endsWith("/api/protocol") && r.method() === "POST") posts.push(Date.now()); });
      await Promise.allSettled([
        speichern.dblclick({ timeout: 2_000 }),
        ms.page.keyboard.press("Control+S"),
        ms.page.keyboard.press("Control+Enter"),
      ]);
      await expect.poll(() => posts.length, { timeout: 15_000, message: "mindestens ein POST muss abgesetzt werden" }).toBeGreaterThan(0);
      await sleep(3_000);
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
      const seitenfehler = [];
      zweite.on("pageerror", (e) => seitenfehler.push(`Tab 2: ${e.message}`));
      ms.page.on("dialog", (d) => d.dismiss().catch(() => {}));
      // Beide Tabs müssen wirklich speichern (kein allSettled): scheitert einer vor dem Absenden, schlägt der Test fehl
      const [a, b] = await Promise.all([
        createProtocolUI(ms.page, { information: text, anvon: "Regr Absender" }),
        createProtocolUI(zweite, { information: text, anvon: "Regr Absender" }),
      ]);
      expect([a.status, b.status].every((x) => [200, 409].includes(x)), `Status Tab 1/2: ${a.status}/${b.status}`).toBe(true);
      await sleep(1_500);
      const items = await listProtocols(ms.api);
      expect(anzahl(items, text), "gleichlautende Meldung aus zwei Tabs darf nicht doppelt angelegt werden").toBe(1);
      const fehler = [...ms.problems.filter((p) => p.startsWith("pageerror")).map((p) => `Tab 1: ${p}`), ...seitenfehler];
      expect(fehler, "JavaScript-Fehler in einem der beiden Tabs ('kein Absturz')").toEqual([]);
    } finally { await ms.close(); }
  });

  test("A3: Nach Verzögerung nochmals speichern (langsame Antwort 12 s) → kein zweiter Eintrag", async ({ browser }) => {
    test.setTimeout(120_000);
    const ms = await asRole(browser, "MS");
    try {
      const text = uniq("Regr-A3");
      // Antwort des POST wie bei schlechtem Netz verzögern: Nutzer sieht keine Rückmeldung und speichert erneut (Muster 8,9 / 22,9 / 58,9 s)
      // Der Server speichert sofort; nur die ANTWORT kommt 12 s später beim Browser an (route.fetch → verzögert erfüllen)
      await ms.page.route("**/api/protocol", async (route) => {
        if (route.request().method() !== "POST") return route.continue();
        const antwort = await route.fetch();
        await sleep(12_000);
        await route.fulfill({ response: antwort });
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
      // Rückfrage „Trotzdem als NEUE Meldung speichern?" ablehnen, „Sind sie sicher?" bestätigen
      s5.page.on("dialog", (d) => (/gleichlautende/i.test(d.message()) ? d.dismiss() : d.accept()).catch(() => {}));
      await neueAufgabeUI(s5.page, { title: titel });
      const stati = [];
      // Wie im echten Lauf: dieselbe Aufgabe wird dreimal erneut über „Meldung aus Aufgabe erstellen" geöffnet und gespeichert
      for (let i = 0; i < 3; i += 1) {
        await s5.page.goto("/aufgaben");
        await expect(aufgabenKarte(s5.page, titel)).toBeVisible({ timeout: 30_000 }); // erst Karte laden, dann Knopf prüfen
        const knopf = aufgabenKarte(s5.page, titel).getByTitle("Meldung aus Aufgabe erstellen");
        if (!(await knopf.count())) { stati.push("Aktion nicht mehr angeboten"); break; } // ebenfalls zulässig: Aktion nach der ersten Meldung gesperrt
        await knopf.click();
        await expect(s5.page.locator('input[name="datum"]')).toBeVisible({ timeout: 15_000 });
        const r = await fuelleUndSpeichereProtokoll(s5.page, { information: titel, anvon: "Regr S5" });
        stati.push(r.status);
        await sleep(i === 0 ? 9_000 : 500); // Abstände wie im echten Lauf (0 / 9,7 / 10,2 s)
      }
      expect(stati[0], `erstes Speichern muss gelingen (Stati: ${stati.join(", ")})`).toBe(200);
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
      // Echte Datenzeile erwarten – der Platzhalter „— keine Einträge —" ist ebenfalls eine <tr>
      await expect(ms.page.locator("table tbody tr", { hasText: "Regr-B-" }).first()).toBeVisible({ timeout: 30_000 });
      await expect(ms.page.getByText("— keine Einträge —")).toHaveCount(0);
    } finally { await ms.close(); }
  });

  test("B2: Meldestelle setzt Einträge über 'Erledigt' auf erledigt (wie im Lauf: 132× ms_done) → 'Offen' schrumpft, 'Alle' bleibt vollständig", async ({ browser }) => {
    test.setTimeout(180_000);
    const ms = await asRole(browser, "MS");
    try {
      ms.page.on("dialog", (d) => d.accept().catch(() => {}));
      const marker = uniq("Regr-B2");
      const nummern = [];
      for (let i = 0; i < 6; i += 1) {
        const r = await createProtocolUI(ms.page, { information: `${marker}-${i}`, richtung: "ein", ergehtAn: ["S2"] });
        expect(r.status, `Anlegen ${i}`).toBe(200);
        nummern.push(r.nr);
      }
      // 4 von 6 über die Oberfläche erledigen (Knopf „Erledigt" = speichern + abschließen + drucken), 2 bleiben offen
      for (const nr of nummern.slice(0, 4)) {
        await ms.page.goto("/#/protokoll"); // Maske verlassen (Sperre freigeben), dann gezielt öffnen
        await expect(ms.page.locator("table")).toBeVisible({ timeout: 15_000 });
        await ms.page.goto(`/#/protokoll/edit/${nr}`);
        const knopf = ms.page.getByRole("button", { name: "Erledigt", exact: true });
        await expect(knopf).toBeEnabled({ timeout: 30_000 });
        await knopf.click();
        const ok = ms.page.getByRole("button", { name: "Ok", exact: true }); // Bestätigung „durch LtStb abgezeichnet", falls verlangt
        if (await ok.isVisible({ timeout: 2_000 }).catch(() => false)) await ok.click();
        await expect.poll(async () => (await listProtocols(ms.api)).find((x) => x.nr === nr)?.DuMeBest, { timeout: 30_000, message: `Nr ${nr} erledigt` }).toBe(true);
        await expect(ms.page).toHaveURL(/#\/protokoll\/?$/, { timeout: 30_000 }); // nach Erledigt+Druck zurück zur Übersicht
      }
      const items = (await listProtocols(ms.api)).filter((x) => anzahl([x], marker));
      expect(items.length, "keine Einträge verloren/doppelt").toBe(6);
      expect(items.filter((x) => x.DuMeBest).length).toBe(4);

      await ms.page.goto("/#/protokoll");
      await ms.page.getByRole("button", { name: "Offen" }).click();
      await expect(ms.page.locator("table tbody tr", { hasText: `${marker}-4` })).toHaveCount(1, { timeout: 15_000 });
      await expect(ms.page.locator("table tbody tr", { hasText: `${marker}-0` })).toHaveCount(0);
      await ms.page.getByRole("button", { name: "Alle", exact: true }).click();
      for (let i = 0; i < 6; i += 1) await expect(ms.page.locator("table tbody tr", { hasText: `${marker}-${i}` })).toHaveCount(1, { timeout: 15_000 });
    } finally { await ms.close(); }
  });

  test("B3: Scheitert der ERSTE Abruf (Lauf: lahmes Netz, 700-KB-Antwort), darf nie '— keine Einträge —' erscheinen, auch nicht bei 'Alle'", async ({ browser }) => {
    test.setTimeout(120_000);
    const ms = await asRole(browser, "MS");
    try {
      // Eigener Bestand (unabhängig von Reihenfolge/Filter und vom Zielsystem); ABWEICHUNG von „nur GUI": per API befüllt wie in B1
      const marker = uniq("Regr-B3");
      const fuell = "Lagetext ".repeat(550);
      await seedProtocols(ms.api, 60, { make: (i) => ({ information: `${marker}-${i} ${fuell}`, richtung: i % 3 === 0 ? "aus" : "ein", anvon: `Quelle ${i % 7}` }) });
      const vorhanden = (await listProtocols(ms.api)).filter((x) => anzahl([x], marker)).length;
      expect(vorhanden, "eigener Bestand für B3 angelegt").toBe(60);
      // Die ersten 2 Abrufe (Erstladen + 1. Polling) scheitern, danach normal
      let fehlversuche = 0;
      await ms.page.route("**/api/protocol", async (route) => {
        if (route.request().method() !== "GET") return route.continue();
        if (fehlversuche < 2) { fehlversuche += 1; return route.abort("failed"); }
        return route.continue();
      });
      const leer = [];
      await ms.page.goto("/#/protokoll");
      await ms.page.getByRole("button", { name: "Alle", exact: true }).click().catch(() => {});
      const bis = Date.now() + 20_000;
      let geladen = false;
      while (Date.now() < bis && !geladen) {
        const zeilen = await ms.page.locator("table tbody tr", { hasText: marker }).count().catch(() => 0);
        const platzhalter = await ms.page.getByText("— keine Einträge —").count().catch(() => 0);
        if (platzhalter > 0 && zeilen === 0) leer.push(`Platzhalter sichtbar, obwohl ${vorhanden} Einträge existieren (fehlversuche=${fehlversuche})`);
        geladen = zeilen > 0;
        await sleep(200);
      }
      expect(geladen, "Nach den Fehlversuchen müssen die Einträge erscheinen").toBe(true);
      expect(leer.slice(0, 3), "Leere Liste trotz vorhandener Einträge sichtbar").toEqual([]);
    } finally { await ms.close(); }
  });

  test("B4: Dialog 'Aufgabe anlegen' – späte Antwort von /api/aufgaben/config löscht die Eingaben nicht (S2-Fehler im Lauf)", async ({ browser }) => {
    test.setTimeout(90_000);
    const s2 = await asRole(browser, "S2");
    try {
      // Konfiguration kommt wie bei lahmem Netz erst NACH dem Tippen und mit anderem Standard-Fristwert als der Vorbelegung
      let releaseConfig;
      const configGate=new Promise(resolve=>{releaseConfig=resolve;});
      await s2.page.route("**/api/aufgaben/config**", async (route) => {
        await configGate;
        await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, defaultDueOffsetMinutes: 37 }) });
      });
      const konfig = s2.page.waitForResponse((r) => r.url().includes("/api/aufgaben/config"), { timeout: 30_000 });
      // A slow initial board snapshot must not permit opening a dialog with
      // an absent/previous role generation before the actual response arrives.
      let releaseBoard;
      const boardGate=new Promise(resolve=>{releaseBoard=resolve;});
      await s2.page.route(/\/api\/aufgaben(?:\?.*)?$/,async route=>{
        await boardGate;
        await route.continue();
      });
      await s2.page.goto("/aufgaben");
      try{await expect(s2.page.getByTitle("Aufgabe anlegen")).toBeDisabled();}
      finally{releaseBoard();}
      await s2.page.getByTitle("Aufgabe anlegen").click();
      const form = s2.page.locator("form").filter({ has: s2.page.getByRole("button", { name: "Anlegen", exact: true }) });
      const titel = uniq("Regr-B4");
      await form.locator("label", { hasText: "Titel" }).locator("input").fill(titel);
      await form.locator("label", { hasText: /^Typ/ }).locator("input").fill("documentation");
      releaseConfig();
      await konfig; await sleep(1_000); // Antwort ist eingetroffen und verarbeitet
      await expect(form.locator("label", { hasText: "Titel" }).locator("input"), "Titel darf durch die spät eintreffende Konfiguration nicht gelöscht werden").toHaveValue(titel);
      await expect(form.locator("label", { hasText: /^Typ/ }).locator("input")).toHaveValue("documentation");
      await form.getByRole("button", { name: "Anlegen", exact: true }).click();
      await expect(aufgabenKarte(s2.page, titel)).toBeVisible({ timeout: 30_000 });
    } finally { await s2.close(); }
  });
});
