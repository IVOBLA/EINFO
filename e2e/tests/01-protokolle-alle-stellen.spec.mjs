// PRIO 1 – Protokolle müssen von ALLEN Stellen fehlerfrei angelegt und gespeichert werden können.
import { test, expect } from "@playwright/test";
import { STABSSTELLEN, REGELN, user } from "../support/credentials.mjs";
import { protocolOptions, asRole, createProtocolUI, createProtocolApi, expectInOverview, listProtocols, assertProtocolShape, uniq, watchServerErrors } from "../support/helpers.mjs";

const canonical = (key) => ({ LTSTB: "LTSTB", LTSTBSTV: "LTSTBSTV" }[key] ?? key);

for (const key of STABSSTELLEN) {
  test.describe(`Stelle ${key}`, () => {
    for (const richtung of ["ein", "aus"]) {
      test(`${key}: Meldung ${richtung === "ein" ? "EINGANG" : "AUSGANG"} über die Oberfläche anlegen @prio1`, async ({ browser }) => {
        const s = await asRole(browser, key);
        const errors = [];
        watchServerErrors(s.page, errors);

        const info = uniq(`${key}-${richtung}`);
        const res = await createProtocolUI(s.page, {
          information: info, richtung, infoTyp: richtung === "ein" ? "Lagemeldung" : "Auftrag",
          anvon: richtung === "ein" ? "Gemeinde Feldkirchen" : "Bezirksleitstelle", kanalNr: "bot",
          ergehtAn: richtung === "ein" ? ["S2"] : [], ergehtAnText: richtung === "aus" ? "Bezirksleitstelle" : "",
        });
        expect(res.ok, `Speichern lieferte ${res.status}: ${JSON.stringify(res)}`).toBe(true);

        // 1) Gespeichert (Server)
        const e = (await listProtocols(s.api)).find((x) => x.information === info);
        expect(e, "Eintrag nicht in protocol.json gefunden").toBeTruthy();
        expect(assertProtocolShape(e, { richtung })).toEqual([]);
        expect(e.meta?.createdByRole).toBe(canonical(key).toUpperCase());
        expect(e.createdBy).toBe(user(key).displayName);

        // 2) Sichtbar (Übersicht) mit korrekten Spalten
        await expectInOverview(s.page, info);
        const row = s.page.locator("table tbody tr", { hasText: info }).first();
        await expect(row).toContainText(richtung === "ein" ? "Eingang" : "Ausgang");
        await expect(row).toContainText(e.anvon);
        await expect(row).toContainText("bot");
        await expect(row.locator("td").nth(1)).toContainText(String(e.nr));

        expect(errors, "Server-/Netzwerkfehler").toEqual([]);
        expect(s.problems, "Dialoge/JS-Fehler").toEqual([]);
        await s.close();
      });
    }
  });
}

test("S3-Regel: Solange LtStb angemeldet ist, ist das Anlegen für S3 in der Oberfläche gesperrt @prio1", async ({ browser }) => {
  test.skip(!REGELN.s3NurOhneLtStb, "Regel in config/credentials.json deaktiviert");
  const lt = await asRole(browser, "LTSTB");
  await lt.page.goto("/#/protokoll");
  const s3 = await asRole(browser, "S3");
  await s3.page.goto("/#/protokoll");
  await expect(s3.page.getByRole("button", { name: "+ Eintrag anlegen" })).toHaveCount(0, { timeout: 15_000 });
  await lt.close(); // LtStb abgemeldet → S3 darf wieder (Seite pollt den Online-Status)
  await s3.page.reload();
  await expect(s3.page.getByRole("button", { name: "+ Eintrag anlegen" })).toBeEnabled({ timeout: 15_000 });
  await s3.close();
});

test("Pflichtfelder: unvollständige Meldung wird NICHT gespeichert, Fehler wird angezeigt @prio1", async ({ browser }) => {
  const s = await asRole(browser, "S5");
  const before = (await listProtocols(s.api)).length;
  await s.page.goto("/#/protokoll/neu");
  await expect(s.page.locator('input[name="datum"]')).toBeVisible();
  let posted = false;
  s.page.on("request", (r) => { if (r.method() === "POST" && r.url().endsWith("/api/protocol")) posted = true; });
  await s.page.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(s.page.getByText("Bitte alle Pflichtfelder ausfüllen.")).toBeVisible();
  expect(posted).toBe(false);
  expect((await listProtocols(s.api)).length).toBe(before);
  await s.close();
});

test("Ausgang ohne externen Empfänger wird abgelehnt @prio1", async ({ browser }) => {
  const s = await asRole(browser, "S1");
  const before = (await listProtocols(s.api)).length;
  await s.page.goto("/#/protokoll/neu");
  await s.page.locator('input[name="datum"]').fill("2026-11-20");
  await s.page.locator('input[name="zeit"]').fill("10:00");
  await s.page.locator('input[name="infoTyp"][value="Auftrag"]').check();
  await s.page.locator('input[name="anvonName"]').fill("Leitstelle");
  await s.page.locator('input[name="richtung"][value="aus"]').check();
  await s.page.locator('textarea[name="information"]').fill(uniq("ohne-empfaenger"));
  await s.page.locator('input[name="ergehtAn"][value="S2"]').check();
  await s.page.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(s.page.getByText("Bei Ausgang: Externer Empfänger ist ein Pflichtfeld.")).toBeVisible();
  expect((await listProtocols(s.api)).length).toBe(before);
  await s.close();
});

test("Doppelklick auf Speichern erzeugt genau EINEN Eintrag @prio1", async ({ browser }) => {
  const s = await asRole(browser, "S4");
  const info = uniq("doppelklick");
  const before = (await listProtocols(s.api)).length;
  await s.page.goto("/#/protokoll/neu");
  await s.page.locator('input[name="datum"]').fill("2026-11-20");
  await s.page.locator('input[name="zeit"]').fill("10:05");
  await s.page.locator('input[name="infoTyp"][value="Information"]').check();
  await s.page.locator('input[name="anvonName"]').fill("Test");
  await s.page.locator('input[name="richtung"][value="ein"]').check();
  await s.page.locator('textarea[name="information"]').fill(info);
  await s.page.locator('input[name="ergehtAn"][value="S2"]').check();
  await s.page.getByRole("button", { name: "Speichern", exact: true }).dblclick();
  await expect.poll(async () => (await listProtocols(s.api)).filter((x) => x.information === info).length).toBe(1);
  await s.page.waitForTimeout(800);
  const all = await listProtocols(s.api);
  expect(all.filter((x) => x.information === info)).toHaveLength(1);
  expect(all.length).toBe(before + 1);
  expect(s.problems).toEqual([]);
  await s.close();
});

test("Nur-Lesen-Benutzer darf nichts anlegen (API 403, Button gesperrt) @prio1", async ({ browser }) => {
  const s = await asRole(browser, "VIEWER");
  const r = await createProtocolApi(s.api, { information: uniq("viewer") });
  expect(r.status).toBe(403);
  await s.page.goto("/#/protokoll");
  await expect(s.page.getByRole("button", { name: "+ Eintrag anlegen" })).toHaveCount(0);
  await s.close();
});

test("Bestätigung (otherRecipientConfirmation): LtStb bestätigt Meldung, andere Stellen nicht @prio1", async ({ browser }) => {
  const ms = await asRole(browser, "MS");
  const lt = await asRole(browser, "LTSTB");
  const s5 = await asRole(browser, "S5");
  const created = await createProtocolApi(ms.api, { information: uniq("bestaetigung"), ergehtAn: [], ergehtAnText: "Gemeinde Ossiach" });
  expect(created.ok, JSON.stringify(created)).toBe(true);
  const nr = created.nr;

  // S5 darf nicht bestätigen
  const denied = await s5.api.put(`/api/protocol/${nr}`, await protocolOptions(s5.api,nr,{otherRecipientConfirmation:{confirmed:true}}));
  expect(denied.status()).toBe(403);

  const ok = await lt.api.put(`/api/protocol/${nr}`, await protocolOptions(lt.api,nr,{otherRecipientConfirmation:{confirmed:true}}));
  expect(ok.ok(), await ok.text()).toBeTruthy();
  const e = (await listProtocols(lt.api)).find((x) => x.nr === nr);
  expect(e.otherRecipientConfirmation).toMatchObject({ confirmed: true, byRole: "LTSTB" });
  await Promise.all([ms.close(), lt.close(), s5.close()]);
});

test("Eingehende Lagemeldung erzeugt automatisch S2-Aufgabe und Maßnahmen-Aufgaben (Verantwortliche) @prio1", async ({ browser }) => {
  const s2 = await asRole(browser, "S2");
  const s3 = await asRole(browser, "S3");
  const ms = await asRole(browser, "MS");
  const info = uniq("lage-auto");
  const r = await createProtocolApi(ms.api, {
    information: info, infoTyp: "Lagemeldung", richtung: "ein", anvon: "Gemeinde Feldkirchen",
    massnahmen: [{ massnahme: "Pumpen bereitstellen", verantwortlich: "S3", done: false }],
  });
  expect(r.ok, JSON.stringify(r)).toBe(true);
  await expect.poll(async () => (await (await s3.api.get("/api/aufgaben?role=S3")).json()).items.some((t) => t.meta?.protoNr === r.nr), { timeout: 10_000 }).toBe(true);
  await expect.poll(async () => (await (await s2.api.get("/api/aufgaben?role=S2")).json()).items.some((t) => t.meta?.protoNr === r.nr), { timeout: 10_000 }).toBe(true);
  await Promise.all([s2.close(), s3.close(), ms.close()]);
});

test("Meldezettel: Häkchen bleiben im Formular und Ergänzung wird direkt im Originalfeld bearbeitet @prio1", async ({ browser }) => {
  const ms = await asRole(browser, "MS");
  try {
    const original = uniq("Scan-Drucktext");
    const created = await createProtocolApi(ms.api, {
      information: original, anvon: "Von: S3", kanalNr: "", ergehtAn: ["S4"],
      massnahmen: [{massnahme:"Testen",verantwortlich:"S2",done:false}],
    });
    expect(created.ok, JSON.stringify(created)).toBe(true);
    const nr = created.nr, scanId = "scan-regression";
    const field = label => ({label,empty:true,ink:true,crop:"crops/field.png"});
    // Erkennung deterministisch simulieren (kein Scanner/Ollama im CI).
    await ms.page.route("**/api/scan/inbox/"+scanId, route => route.fulfill({json:{ok:true,item:{
      id:scanId,kind:"entry",nr,status:"ready",
      prefill:{kind:"entry",nr,ergehtAnAdd:["EL","S1","S2","S6"],doneRows:[0]},
      handwritten:["informationAddition","kanal"],
      fields:{informationAddition:field("Information/Auftrag – handschriftliche Ergänzung"),kanal:field("Kanal")},
      warnings:[],
    }}}));
    await ms.page.route("**/api/scan/inbox/"+scanId+"/image?*", route => route.fulfill({status:200,contentType:"image/png",body:Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jPZ8AAAAASUVORK5CYII=","base64")}));
    let submitted;
    await ms.page.route("**/api/protocol/"+nr, async route => {
      if (route.request().method()==="PUT") {
        submitted=route.request().postDataJSON();
        // Der Scan ist nur im Browser simuliert. Die echte Servervalidierung
        // eines Scan-Bezugs wird in operationalProtocolCommands.test.mjs getestet.
        const {scanId:ignored,...body}=submitted;
        return route.continue({postData:JSON.stringify(body)});
      }
      const response=await route.fetch();
      const data=await response.json();
      // Für die Prüfung der Feldsperre gedruckten Zustand simulieren.
      if(data.item)data.item.printCount=1;
      await route.fulfill({response,json:data}).catch(()=>{});
    });
    await ms.page.goto("/#/protokoll/edit/"+nr+"?scan="+scanId);
    const form=ms.page.locator("form");
    const save=ms.page.getByRole("button",{name:"Speichern",exact:true});
    await expect(save).toBeEnabled();
    for(const role of ["S4","EL","S1","S2","S6"])
      await expect(form.locator('input[name="ergehtAn"][value="'+role+'"]')).toBeChecked();
    await expect(form.locator('input[name="m_done_0"]')).toBeChecked();
    const info=form.locator('textarea[name="information"]');
    await expect(info).toBeEditable();
    await expect(ms.page.getByText("Nur die neue Handschrift (Drucktext nicht wiederholen)")).toHaveCount(0);
    await info.fill("Nicht erlaubte Änderung");
    await expect(info).toHaveValue(original);
    await info.fill(original+"\nDas ist ein Test");
    await form.locator('input[name="kanalNr"]').fill("Telefon");
    await ms.page.getByRole("button",{name:/Eingescannter Meldezettel/}).click();
    await ms.page.getByRole("button",{name:/Eingescannter Meldezettel/}).click();
    await expect(info).toHaveValue(original+"\nDas ist ein Test");
    await ms.page.route("**/api/scan/inbox/"+scanId+"/complete", route=>route.fulfill({json:{ok:true}}));
    await save.click();
    await expect.poll(()=>submitted?.scanId).toBe(scanId);
    expect(submitted.ergehtAn).toEqual(expect.arrayContaining(["S4","EL","S1","S2","S6"]));
    expect(submitted.massnahmen[0].done).toBe(true);
    expect(submitted.information).toBe(original+"\nDas ist ein Test");
    await expect.poll(async()=> (await listProtocols(ms.api)).find(x=>x.nr===nr)?.information).toBe(original+"\nDas ist ein Test");
    const persisted=(await listProtocols(ms.api)).find(x=>x.nr===nr);
    expect(persisted.ergehtAn).toEqual(expect.arrayContaining(["S4","EL","S1","S2","S6"]));
    expect(persisted.massnahmen[0].done).toBe(true);
    expect(persisted.uebermittlungsart.kanalNr).toBe("Telefon");
  } finally { await ms.close(); }
});

test("Neuanlage aus Scan: klare Felder ohne Vorschlag, Teilvorschlag nach Übernehmen ausgeblendet, niemals NR @prio1", async ({ browser }) => {
  const ms = await asRole(browser, "MS");
  try {
    const scanId = "scan-regression-neu";
    const field = label => ({label,empty:true,ink:true,crop:"crops/field.png"});
    await ms.page.route("**/api/scan/inbox/"+scanId, route => route.fulfill({json:{ok:true,item:{
      id:scanId,kind:"blank",status:"ready",
      prefill:{kind:"blank",infoTyp:"Information",richtung:"ein",ergehtAn:["S2"],doneRows:[]},
      handwritten:["nr","datum","zeit","anvon","kanal","information"],
      fields:{nr:field("Protokoll-Nr"),datum:field("Datum"),zeit:field("Uhrzeit"),anvon:field("Von"),kanal:field("Kanal"),information:field("Information/Auftrag")},
      warnings:[],
      ai:{status:"error",suggestions:{
        nr:{text:"99999"},datum:{text:"08.12.2026"},zeit:{text:"10:01"},anvon:{text:"S2"},kanal:{text:"Telefon"},
        information:{text:"Das ist ein Test [?]",error:"Teilweise erkannt"},
      }},
    }}}));
    await ms.page.route("**/api/scan/inbox/"+scanId+"/image?*", route=>route.fulfill({status:200,contentType:"image/png",body:Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jPZ8AAAAASUVORK5CYII=","base64")}));
    await ms.page.goto("/#/protokoll/neu?scan="+scanId);
    const form=ms.page.locator("form");
    await expect(form.locator('input[name="datum"]')).toHaveValue("2026-12-08");
    await expect(form.locator('input[name="zeit"]')).toHaveValue("10:01");
    await expect(form.locator('input[name="anvonName"]')).toHaveValue("S2");
    await expect(form.locator('input[name="kanalNr"]')).toHaveValue("Telefon");
    for (const label of ["Protokoll-Nr","Datum","Uhrzeit","Von","Kanal"])
      await expect(ms.page.getByRole("img",{name:label,exact:true})).toHaveCount(0);
    const info=form.locator('textarea[name="information"]');
    await expect(info).toHaveValue("");
    await expect(ms.page.getByRole("img",{name:"Information/Auftrag",exact:true})).toBeVisible();
    await ms.page.getByRole("button",{name:"Übernehmen",exact:true}).click();
    await expect(info).toHaveValue("Das ist ein Test [?]");
    await expect(ms.page.getByRole("button",{name:"Übernehmen",exact:true})).toHaveCount(0);
    await expect(ms.page.getByRole("img",{name:"Information/Auftrag",exact:true})).toHaveCount(0);
    await info.fill("Das ist ein Test");
    await form.locator('input[name="kanalNr"]').fill("Funk");
    await expect(ms.page.getByRole("button",{name:"Übernehmen",exact:true})).toHaveCount(0);
    await expect(ms.page.getByText("Keine offenen Handschrift-Vorschläge.")).toBeVisible();
    await expect(ms.page.getByText("99999",{exact:true})).toHaveCount(0);
  } finally { await ms.close(); }
});

test("Lesende Stabsstelle: gespeicherte Meldung einzeln drucken, nicht speichern @prio1", async ({ browser }) => {
  const admin = await asRole(browser, "ADMIN");
  let s1, ms, right, previous;
  const saveRoles = async () => {
    const saved = admin.page.waitForResponse(r => r.url().endsWith("/api/user/roles") && r.request().method() === "PUT");
    await admin.page.getByRole("toolbar", { name: "Speichern" }).getByRole("button", { name: "Speichern", exact: true }).click();
    expect((await saved).ok()).toBe(true);
  };
  try {
    await admin.page.goto("/user-admin");
    await admin.page.getByRole("button", { name: "Zugang & Benutzer" }).click();
    await admin.page.getByRole("button", { name: "Alle aufklappen" }).click();
    const row = admin.page.getByRole("row").filter({ has: admin.page.getByRole("cell", { name: "S1", exact: true }) });
    const headers = await row.locator("xpath=ancestor::table").getByRole("columnheader").allTextContents();
    const index = headers.findIndex(h => h.trim().toLowerCase() === "protokoll");
    expect(index).toBeGreaterThan(0);
    right = row.getByRole("cell").nth(index).locator("select");
    previous = await right.inputValue();
    if (previous !== "view") { await right.selectOption("view"); await saveRoles(); }
    ms = await asRole(browser, "MS");
    const entry = await createProtocolUI(ms.page, { information: uniq("Lesender Einzeldruck"), ergehtAn: ["S1"] });
    expect(entry.ok).toBe(true);
    expect(entry.nr).toBeGreaterThan(0);
    await ms.close(); ms = null;
    s1 = await asRole(browser, "S1");
    // PDF-Erzeugung real ausführen, nur die Anzeige/den Druckdialog abfangen.
    await s1.page.route("**/api/**/print/file/**", route => route.fulfill({ contentType: "text/html", body: "<html><body>Testdruck</body></html>" }));
    await s1.page.addInitScript(() => { window.print = () => {}; window.open = () => null; });
    await s1.page.goto("/#/protokoll/edit/" + entry.nr);
    await expect(s1.page.locator('textarea[name="information"]')).toHaveValue(entry.information);
    await expect(s1.page.getByRole("button", { name: /^Speichern/ })).toHaveCount(0);
    const print = s1.page.getByRole("button", { name: "Drucken (1 Kopie)", exact: true });
    await expect(print).toBeEnabled();
    const printed = s1.page.waitForResponse(r => r.url().endsWith("/api/protocol/" + entry.nr + "/print-single") && r.request().method() === "POST");
    await print.click();
    const response = await printed;
    expect(response.ok()).toBe(true);
    expect(await response.json()).toMatchObject({ ok: true, fileUrl: expect.any(String) });
  } finally {
    try {
      await s1?.close();
      await ms?.close();
      if (right && previous && previous !== "view") { await right.selectOption(previous); await saveRoles(); }
    } finally { await admin.close(); }
  }
});
