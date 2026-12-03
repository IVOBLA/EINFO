import { test, expect, request } from "@playwright/test";
import { asRole, BASE_URL, createProtocolApi, listProtocols, uniq } from "../support/helpers.mjs";
import { parseJournalCsv, PROTOCOL_COLUMNS, verifyBusinessCsv, protocolRows } from "../support/journal-integrity.mjs";

test("Protokolle: Rechte, Download und jede Änderung in protocol.csv", async ({ browser }) => {
  test.skip(Boolean(process.env.E2E_BASE_URL || process.env.E2E_DATA_DIR || process.env.E2E_REUSE === "1" || process.env.E2E_NO_SERVER === "1"),
    "Rollenänderungen nur auf frischem lokalem Testserver");
  const admin = await asRole(browser, "ADMIN");
  const ms = await asRole(browser, "MS");
  const anon = await request.newContext({ baseURL: BASE_URL });
  let original;
  try {
    const r = await admin.api.get("/api/user/roles");
    expect(r.ok()).toBeTruthy();
    original = (await r.json()).roles;
    const setPolicy = async level => {
      const roles = original.map(role => /^MS$/i.test(role.id) ? { ...role, apps: { ...role.apps, protokolle: level } } : role);
      expect(roles.some(role => /^MS$/i.test(role.id))).toBeTruthy();
      expect((await admin.api.put("/api/user/roles", { data: { roles } })).ok()).toBeTruthy();
    };
    await setPolicy("none");
    expect((await anon.get("/api/protokolle")).status()).toBe(401);
    expect((await ms.api.get("/api/protokolle")).status()).toBe(403);
    expect((await ms.api.get("/api/protokolle/meldungsverlauf/download")).status()).toBe(403);
    expect((await ms.api.get("/api/protocol/csv/file")).status()).toBe(403);
    await ms.page.goto("/#/protokolle");
    await expect(ms.page.getByRole("alert")).toContainText("Keine Berechtigung");

    await setPolicy("view");
    const initial = uniq("GZ-Journal");
    const created = await createProtocolApi(ms.api, { information: initial, extra: { betreff: "Erstbetreff", anmerkungen: "S3" } });
    expect(created.ok).toBeTruthy();
    const changed = initial + "; Ergänzung";
    expect((await ms.api.put("/api/protocol/" + created.nr, { data: { information: changed, betreff: "Korrigierter Betreff", anmerkungen: "S3 / S1 (S5)" } })).ok()).toBeTruthy();
    const item = (await listProtocols(ms.api)).find(x => x.id === created.id);
    expect(item.information).toBe(changed);

    // Exercise the hidden task journal even before the integration fixture creates one.
    await ms.page.route("**/api/protokolle", async route => {
      const response = await route.fetch();
      const data = await response.json();
      data.journals.push({id:"Aufg_log_S2.csv",filename:"Aufg_log_S2.csv",title:"Aufgabenjournal – S2",available:true});
      await route.fulfill({response,json:data});
    });
    await ms.page.reload();
    await expect(ms.page.getByRole("heading", { name: "Protokolle", exact: true })).toBeVisible();
    await expect(ms.page.getByRole("button", { name: "Geschäftsbuch – Meldungshistorie herunterladen" })).toBeEnabled();
    await expect(ms.page.getByRole("heading", { name: /Kontaktjournal|Einsatzimport|Aufgabenjournal/ })).toHaveCount(0);
    await expect(ms.page.getByRole("heading", { name: "Geschäftsbuch – Übersicht" })).toBeVisible();
    await expect(ms.page.getByRole("heading", { name: "Lagejournal" })).toBeVisible();
    await expect(ms.page.getByRole("heading", { name: "Einsatztagebuch (ETB)" })).toBeVisible();
    for (const id of ["etb","geschaeftsbuch","meldungsverlauf","lage"]) {
      await expect(ms.page.getByTestId("journal-period-"+id)).toBeVisible();
    }
    await expect(ms.page.getByTestId("journal-period-geschaeftsbuch")).toContainText(/Zeitraum: \d{2}\.\d{2}\.\d{4}/);
    await expect(ms.page.getByTestId("journal-period-meldungsverlauf")).toContainText(/Zeitraum: \d{2}\.\d{2}\.\d{4}/);
    // Layout: desktop buttons in the same two columns even when ETB has an extra action.
    await ms.page.setViewportSize({width:1440,height:900});
    const locations=await ms.page.locator("article").filter({hasText:/Einsatztagebuch \(ETB\)|Geschäftsbuch – Übersicht|Geschäftsbuch – Meldungshistorie|Lagejournal/})
      .evaluateAll(cards=>cards.map(card=>[...card.querySelectorAll("button")].slice(-2).map(b=>b.getBoundingClientRect().x)));
    expect(locations).toHaveLength(4);
    for(const [csvX,excelX] of locations){
      expect(Math.abs(csvX-locations[0][0])).toBeLessThan(1);
      expect(Math.abs(excelX-locations[0][1])).toBeLessThan(1);
    }
    // UI-only fixture for layout, permission modes and save interaction. Real ETB persistence is covered by 10.
    let canEdit=false;
    const etbEntries=[{id:"existing",nr:1,registered_at:"2026-12-03T08:00:00Z",direction:"intern",address:"",information:"Bestehender ETB-Eintrag",notes:""}];
    await ms.page.route("**/api/protokolle/etb/entries",async route=>{
      if(route.request().method()==="POST"){
        expect(canEdit).toBe(true);
        const payload=route.request().postDataJSON();
        etbEntries.push({id:"new",nr:2,registered_at:"2026-12-03T09:00:00Z",direction:payload.direction,address:payload.address,information:payload.information,notes:payload.notes});
        await route.fulfill({status:201,json:{entry:etbEntries.at(-1)}});
      } else {
        await route.fulfill({json:{context:{scenarioId:"modal-fixture",stab:"Stab",einsatztitel:"Testlauf"},entries:etbEntries,canEdit}});
      }
    });
    const openEtb=ms.page.getByRole("button",{name:"ETB öffnen"});
    await openEtb.click();
    const modal=ms.page.getByRole("dialog",{name:"Einsatztagebuch – Einträge"});
    await expect(modal).toBeVisible();
    await expect(modal.getByText("Bestehender ETB-Eintrag")).toBeVisible();
    await expect(modal.getByRole("form")).toHaveCount(0);
    await ms.page.keyboard.press("Escape");
    await expect(modal).toHaveCount(0);
    canEdit=true;
    await openEtb.click();
    const list=modal.getByRole("region",{name:"Vorhandene Einträge"});
    const form=modal.getByRole("form",{name:"Neuer ETB-Eintrag"});
    await expect(list).toBeVisible();
    await expect(form).toBeVisible();
    const listBox=await list.boundingBox(),formBox=await form.boundingBox();
    expect(listBox.y+listBox.height).toBeLessThanOrEqual(formBox.y+1);
    await form.getByLabel("Information",{exact:true}).fill("Neue Entscheidung");
    await form.getByRole("button",{name:"ETB-Eintrag speichern"}).click();
    await expect(list.getByText("Neue Entscheidung")).toBeVisible();
    await expect(form.getByLabel("Information",{exact:true})).toHaveValue("");
    await expect(modal).toBeVisible();
    await modal.getByRole("button",{name:"Schließen",exact:true}).click();
    await expect(modal).toHaveCount(0);
    await expect(openEtb).toBeFocused();
    const [excel] = await Promise.all([
      ms.page.waitForEvent("download"),
      ms.page.getByRole("button", { name: "Geschäftsbuch – Übersicht als Excel-Datei herunterladen" }).click(),
    ]);
    expect(excel.suggestedFilename()).toBe("Geschaeftsbuch.xlsx");
    const [download] = await Promise.all([
      ms.page.waitForEvent("download"),
      ms.page.getByRole("button", { name: "Geschäftsbuch – Meldungshistorie herunterladen" }).click(),
    ]);
    expect(download.suggestedFilename()).toBe("protocol.csv");
    const raw = await ms.api.get("/api/protokolle/meldungsverlauf/download");
    expect(raw.ok()).toBeTruthy();
    expect(raw.headers()["content-disposition"]).toContain("protocol.csv");
    const [header, ...history] = parseJournalCsv(await raw.text());
    expect(header).toEqual(PROTOCOL_COLUMNS);
    const rows = history.filter(row => row[header.indexOf("ID")] === created.id);
    expect(rows).toEqual(protocolRows([item]));
    expect(rows.map(row => row[header.indexOf("AKTION")])).toEqual(["create", "update"]);
    expect(rows.map(row => row[header.indexOf("INFORMATION")])).toEqual([initial, changed]);

    const gz = await ms.api.get("/api/protokolle/geschaeftsbuch/download");
    expect(gz.ok()).toBeTruthy();
    const gzText = await gz.text();
    expect(verifyBusinessCsv(gzText, await listProtocols(ms.api))).toEqual([]);
    const [columns, ...records] = parseJournalCsv(gzText);
    const matches = records.filter(row => row[columns.indexOf("GZ")] === String(created.nr));
    expect(matches).toHaveLength(1);
    expect(matches[0][columns.indexOf("GZ")]).toBe(String(created.nr));
    expect(matches[0][columns.indexOf("BETREFF")]).toBe("Korrigierter Betreff");
    expect(rows.map(row => row[header.indexOf("BETREFF")])).toEqual(["Erstbetreff", "Korrigierter Betreff"]);
    expect(rows.map(row => row[header.indexOf("ANMERKUNGEN")])).toEqual(["S3", "S3 / S1 (S5)"]);
    expect((await ms.api.get("/api/protokolle/password.csv/download")).status()).toBe(404);
    // Direct transfer from saved message: modal contains a stable GZ reference,
    // rather than copying the message text or saving the underlying message again.
    await setPolicy("edit");
    await ms.page.goto("/#/protokoll/edit/"+created.nr);
    const transfer=ms.page.getByRole("button",{name:"Ins ETB übernehmen"});
    await expect(transfer).toBeVisible();
    await transfer.click();
    const transferDialog=ms.page.getByRole("dialog",{name:"Einsatztagebuch – Einträge"});
    await expect(transferDialog.getByText("Bezug: GZ "+created.nr,{exact:false})).toBeVisible();
    await expect(transferDialog.getByLabel(/^GZ/)).toHaveValue(String(created.nr));
    await expect(transferDialog.getByLabel("Information",{exact:true})).toHaveValue("");
    await ms.page.keyboard.press("Escape");
    await expect(transferDialog).toHaveCount(0);
    await expect(transfer).toBeVisible();
    await setPolicy("none");
    expect((await ms.api.get("/api/protokolle/geschaeftsbuch/download")).status()).toBe(403);
  } finally {
    try { if (original) expect((await admin.api.put("/api/user/roles", { data: { roles: original } })).ok()).toBeTruthy(); }
    finally { await Promise.allSettled([admin.close(), ms.close(), anon.dispose()]); }
  }
});
