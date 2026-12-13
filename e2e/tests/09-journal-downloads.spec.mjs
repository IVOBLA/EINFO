import { test, expect, request } from "@playwright/test";
import { protocolOptions, asRole, BASE_URL, createProtocolApi, listProtocols, uniq } from "../support/helpers.mjs";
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
    expect((await ms.api.put("/api/protocol/" + created.nr, await protocolOptions(ms.api,created.nr,{information:changed,betreff:"Korrigierter Betreff",anmerkungen:"S3 / S1 (S5)"}))).ok()).toBeTruthy();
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
    // The UI-only ETB fixture must supply a consistent permission response.
    // The real active/inactive lifecycle and role gate are tested in 10.
    await ms.page.route("**/api/protokolle/etb/access",route=>route.fulfill({json:{canEdit}}));
    let submittedEventTime;
    const proposals=["reject","accept"].map((name,i)=>({source_key:"proposal-"+name,payload:{
      eventTime:"2026-12-03T08:00:00Z",rule:"incident.created",direction:"intern",sender:"S2",
      information:"Vorschlag "+(i+1),notes:"Quelle: Lage_log.csv; erfasst von S2"
    }}));
    const decisions=[];
    await ms.page.route("**/api/protokolle/etb/proposals",route=>route.fulfill({json:{
      scenarioId:"modal-fixture",proposals,automationStatus:"active"
    }}));
    await ms.page.route("**/api/protokolle/etb/proposals/decision",async route=>{
      const payload=route.request().postDataJSON();
      expect(canEdit).toBe(true);
      expect(payload.scenarioId).toBe("modal-fixture");
      decisions.push(payload);
      const index=proposals.findIndex(p=>p.source_key===payload.sourceKey);
      expect(index).toBeGreaterThanOrEqual(0);
      const [candidate]=proposals.splice(index,1);
      if(payload.decision==="accept")etbEntries.push({id:"accepted",nr:etbEntries.length+1,registered_at:"2026-12-03T08:10:00Z",
        direction:"intern",sender:candidate.payload.sender,information:payload.information,notes:payload.notes});
      await route.fulfill({json:{ok:true}});
    });
    await ms.page.route("**/api/protokolle/etb/proposals/batch-decision",async route=>{
      const payload=route.request().postDataJSON();
      expect(canEdit).toBe(true);
      decisions.push(payload);
      for(const key of payload.sourceKeys){
        const index=proposals.findIndex(p=>p.source_key===key);
        expect(index).toBeGreaterThanOrEqual(0);
        proposals.splice(index,1);
      }
      await route.fulfill({json:{ok:true,count:payload.sourceKeys.length}});
    });
    const etbEntries=[{id:"existing",nr:1,registered_at:"2026-12-03T08:00:00Z",direction:"intern",address:"S3",sender:"S3",information:"Bestehender ETB-Eintrag",notes:"Fachliche Anmerkung",source_mode:"proposal",revision:0,revision_history:[]}];
    await ms.page.route("**/api/protokolle/etb/entries",async route=>{
      if(route.request().method()==="POST"){
        expect(canEdit).toBe(true);
        const payload=route.request().postDataJSON();
        submittedEventTime=payload.eventTime;
        etbEntries.push({id:"new",nr:etbEntries.length+1,sender:"S3",registered_at:"2026-12-03T09:00:00Z",direction:payload.direction,address:payload.address,information:payload.information,notes:payload.notes});
        await route.fulfill({status:201,json:{entry:etbEntries.at(-1)}});
      } else {
        await route.fulfill({json:{context:{scenarioId:"modal-fixture",stab:"Stab",einsatztitel:"Testlauf"},entries:etbEntries,canEdit,defaultSender:"S3"}});
      }
    });
    await ms.page.route("**/api/protokolle/etb/entries/existing",async route=>{
      expect(canEdit).toBe(true);
      expect(route.request().method()).toBe("PUT");
      const payload=route.request().postDataJSON();
      expect(payload).toMatchObject({scenarioId:"modal-fixture",revision:0,information:"Bearbeiteter Eintrag",sender:"S3"});
      const before={...etbEntries[0]};
      Object.assign(etbEntries[0],{information:payload.information,notes:payload.notes,revision:1,
        revision_history:[{revision:1,at:"2026-12-03T10:00:00Z",actor_name:"S3",before,after:payload}]});
      await route.fulfill({json:{entry:etbEntries[0]}});
    });
    const storedFiles=new Map();let firstNewUpload=true;
    await ms.page.route(/\/api\/protokolle\/etb\/entries\/[^/]+\/attachments(?:\?|$)/,async route=>{
      const url=new URL(route.request().url()),id=url.pathname.split("/").at(-2);
      expect(url.searchParams.get("scenarioId")).toBe("modal-fixture");
      if(route.request().method()==="POST"){
        expect(canEdit).toBe(true);
        expect(route.request().headers()["content-type"]).toContain("multipart/form-data");
        if(id==="new"&&firstNewUpload){firstNewUpload=false;return route.fulfill({status:503,json:{error:"Test-Ausfall"}});}
        const name=id==="new"?"ETB-3 - Lageplan.txt":"ETB-1 - Foto.txt";
        const files=[{id:"file-"+id,name,size:4}];storedFiles.set(id,files);
        return route.fulfill({status:201,json:{files}});
      }
      await route.fulfill({json:{files:storedFiles.get(id)||[]}});
    });
    await ms.page.route("**/api/speech/config",route=>route.fulfill({json:{ok:true,browser:true,browserRequireLocal:false,lang:"de-AT"}}));
    await ms.page.evaluate(()=>{window.SpeechRecognition=class {};});
    const openEtb=ms.page.getByRole("button",{name:"ETB öffnen"});
    await openEtb.click();
    const modal=ms.page.getByRole("dialog",{name:"Einsatztagebuch – Einträge"});
    await expect(modal).toBeVisible();
    const proposalsRegion=modal.getByRole("region",{name:/Offene Übernahmevorschläge/});
    const entriesRegion=modal.getByRole("region",{name:/Vorhandene Einträge/});
    const proposalsToggle=proposalsRegion.getByRole("button",{name:/Offene Übernahmevorschläge/});
    const entriesToggle=entriesRegion.getByRole("button",{name:/Vorhandene Einträge/});
    await expect(proposalsToggle).toHaveAttribute("aria-expanded","false");
    await expect(entriesToggle).toHaveAttribute("aria-expanded","false");
    await expect(proposalsRegion.getByRole("table")).toBeHidden();
    await expect(entriesRegion.getByRole("table")).toBeHidden();
    await expect(modal.getByRole("form")).toHaveCount(0);
    await proposalsToggle.click();await entriesToggle.click();
    await expect(proposalsRegion.getByText("Vorschlag 1",{exact:true})).toBeVisible();
    await expect(entriesRegion.getByText("Bestehender ETB-Eintrag",{exact:true})).toBeVisible();
    await expect(modal.getByRole("button",{name:"Nicht relevant"})).toHaveCount(0);
    await entriesRegion.getByRole("button",{name:"Details zu ETB-Eintrag 1"}).click();
    await expect(entriesRegion.getByRole("button",{name:"Bearbeiten",exact:true})).toHaveCount(0);
    await ms.page.keyboard.press("Escape");
    await expect(modal).toHaveCount(0);
    canEdit=true;
    await openEtb.click();
    const inbox=proposalsRegion,list=entriesRegion;
    const form=modal.getByRole("form",{name:"Neuer ETB-Eintrag"});
    await expect(form).toBeVisible();
    await expect(form.getByRole("button",{name:"Sprechen",exact:true})).toBeVisible();
    await expect(proposalsToggle).toHaveAttribute("aria-expanded","false");
    await expect(entriesToggle).toHaveAttribute("aria-expanded","false");
    const modalBox=await modal.boundingBox();
    expect(modalBox.width).toBeGreaterThan(1440*0.95);
    expect(modalBox.height).toBeGreaterThan(900*0.90);
    await proposalsToggle.click();await entriesToggle.click();
    await expect(inbox.getByRole("table")).toBeVisible();
    await expect(inbox.getByRole("row")).toHaveCount(3);
    await expect(inbox.getByRole("textbox",{name:"Vorschlag Information"})).toHaveCount(0);
    const rejectRow=inbox.getByRole("row").nth(1);
    expect((await rejectRow.boundingBox()).height).toBeLessThan(40);
    const reject=rejectRow.getByRole("button",{name:"Nicht relevant",exact:true});
    await expect(reject).toBeEnabled();
    await reject.click();
    await expect(inbox.getByRole("button",{name:"Offene Übernahmevorschläge (1)",exact:true})).toBeVisible();
    expect(decisions[0]).toMatchObject({sourceKey:"proposal-reject",decision:"reject",notes:"Nicht relevant"});
    await inbox.getByText("Vorschlag 2",{exact:true}).click();
    await expect(inbox.getByRole("textbox",{name:"Vorschlag Information"})).toBeVisible();
    await expect(inbox.getByRole("button",{name:"Sprechen",exact:true})).toBeVisible();
    await inbox.getByRole("textbox",{name:"Vorschlag Information"}).fill("Überarbeiteter Vorschlag");
    await inbox.getByRole("button",{name:"Übernehmen",exact:true}).click();
    await expect(inbox.getByRole("button",{name:"Offene Übernahmevorschläge (0)",exact:true})).toBeVisible();
    await expect(list.getByText("Überarbeiteter Vorschlag",{exact:true})).toBeVisible();
    expect(decisions[1]).toMatchObject({sourceKey:"proposal-accept",decision:"accept",information:"Überarbeiteter Vorschlag"});
    proposals.push(...["a","b"].map(key=>({source_key:key,payload:{eventTime:"2026-12-03T08:00:00Z",rule:"incident.created",direction:"intern",sender:"S2",information:"Sammelvorschlag "+key}})));
    await inbox.getByRole("button",{name:"Aktualisieren",exact:true}).click();
    await inbox.getByRole("checkbox",{name:"Vorschlag auswählen: Sammelvorschlag a",exact:true}).check();
    await expect(inbox.getByText("1 von 2 ausgewählt")).toBeVisible();
    await inbox.getByRole("checkbox",{name:"Alle Vorschläge auswählen"}).check();
    await expect(inbox.getByText("2 von 2 ausgewählt")).toBeVisible();
    ms.page.once("dialog",dialog=>dialog.accept());
    await inbox.getByRole("button",{name:"Ausgewählte verwerfen"}).click();
    await expect(inbox.getByText("Keine offenen Vorschläge.")).toBeVisible();
    expect(decisions[2]).toMatchObject({sourceKeys:["a","b"],decision:"reject",notes:"Nicht relevant"});
    await expect(list.getByText("Überarbeiteter Vorschlag",{exact:true})).toBeVisible();
    await expect(list.getByText("Bestätigter Vorschlag",{exact:false})).toHaveCount(0);
    await list.getByText("Bestehender ETB-Eintrag",{exact:true}).click();
    await list.getByRole("button",{name:"Bearbeiten",exact:true}).click();
    const editForm=list.getByRole("form",{name:"ETB-Eintrag 1 bearbeiten"});
    await expect(editForm.getByRole("button",{name:"Sprechen",exact:true})).toBeVisible();
    await editForm.getByLabel("Information",{exact:true}).fill("Bearbeiteter Eintrag");
    // The real dictionary offers "Eintragung". Saving must work while the
    // suggestion popup is still open, not only after an Escape/forced click.
    await expect(editForm.getByRole("listbox").getByRole("option",{name:"Wort Eintragung",exact:true})).toBeVisible();
    await editForm.getByRole("button",{name:"Änderungen speichern"}).click();
    await expect(editForm).toHaveCount(0);
    await expect(list.getByRole("row").nth(1)).toContainText("Bearbeiteter Eintrag");
    await expect(list.getByText("Änderungsverlauf (1)",{exact:true})).toBeVisible();
    await list.getByText("Änderungsverlauf (1)",{exact:true}).click();
    await expect(list.getByText("Vorher",{exact:true})).toBeVisible();
    await list.getByLabel("Anhänge auswählen").setInputFiles({name:"Foto.txt",mimeType:"text/plain",buffer:Buffer.from("Foto")});
    await list.getByRole("button",{name:"Anhänge hinzufügen",exact:true}).click();
    await expect(list.getByRole("link",{name:"ETB-1 - Foto.txt"})).toBeVisible();
    await list.getByRole("button",{name:"Details zu ETB-Eintrag 1"}).click();
    await expect(list.getByRole("row")).toHaveCount(3);
    const eventTime=form.getByLabel("Ereigniszeit (optional)",{exact:true});
    await expect(eventTime).toHaveAttribute("placeholder","TT.MM.JJJJ HH:MM");
    await eventTime.fill("03.12.2026 13:05");
    await eventTime.click();
    await expect(modal.getByText("Dezember 2026",{exact:true})).toBeVisible();
    await expect(modal.getByText("Uhrzeit",{exact:true})).toBeVisible();
    await expect(modal.getByText("13:05",{exact:true})).toBeAttached();
    await form.getByLabel("Information",{exact:true}).fill("Neue Entscheidung");
    await form.getByLabel("Anhänge auswählen").setInputFiles({name:"Lageplan.txt",mimeType:"text/plain",buffer:Buffer.from("Plan")});
    await form.getByRole("button",{name:"ETB-Eintrag speichern"}).click();
    await expect(form.getByRole("button",{name:"Upload erneut versuchen"})).toBeVisible();
    await form.getByRole("button",{name:"Upload erneut versuchen"}).click();
    await expect(form.getByRole("button",{name:"Upload erneut versuchen"})).toHaveCount(0);
    await expect(list.getByText("Neue Entscheidung")).toBeVisible();
    await list.getByText("Neue Entscheidung",{exact:true}).click();
    await expect(list.getByRole("link",{name:"ETB-3 - Lageplan.txt"})).toBeVisible();
    expect(submittedEventTime).toBe(await ms.page.evaluate(()=>new Date(2026,11,3,13,5).toISOString()));
    await expect(eventTime).toHaveValue("");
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
    // Direct transfer from saved message: stable GZ reference and editable prefilled
    // subject/information, without saving the underlying message again.
    await setPolicy("edit");
    await ms.page.goto("/#/protokoll/edit/"+created.nr);
    const transfer=ms.page.getByRole("button",{name:"Ins ETB übernehmen"});
    await expect(transfer).toBeVisible();
    await transfer.click();
    const transferDialog=ms.page.getByRole("dialog",{name:"Einsatztagebuch – Einträge"});
    await expect(transferDialog.getByText("Bezug: GZ "+created.nr,{exact:false})).toBeVisible();
    await expect(transferDialog.getByLabel(/^GZ/)).toHaveValue(String(created.nr));
    await expect(transferDialog.getByLabel("Information",{exact:true})).toHaveValue("Korrigierter Betreff\n"+changed);
    await ms.page.keyboard.press("Escape");
    await expect(transferDialog).toHaveCount(0);
    await expect(transfer).toBeVisible();
    const unchanged = (await listProtocols(ms.api)).find(x => x.id === created.id);
    expect(unchanged.information).toBe(changed);
    expect(unchanged.revision).toBe(item.revision);
    await setPolicy("none");
    expect((await ms.api.get("/api/protokolle/geschaeftsbuch/download")).status()).toBe(403);
  } finally {
    try { if (original) expect((await admin.api.put("/api/user/roles", { data: { roles: original } })).ok()).toBeTruthy(); }
    finally { await Promise.allSettled([admin.close(), ms.close(), anon.dispose()]); }
  }
});
