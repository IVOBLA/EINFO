import { test, expect } from "@playwright/test";
import { operationalOptions, cardOptions, asRole, uniq } from "../support/helpers.mjs";

test("Abschnitt summiert Einsätze und freie Bereiche ohne Doppelzählung im Spaltenheader @prio1", async ({ browser }) => {
  const session = await asRole(browser, "S2");
  const { api, page } = session;
  const title = uniq("Abschnitt-Summe");
  const create = async (kind, name) => {
    const r = await api.post("/api/cards", await operationalOptions(api,{title:name,cardKind:kind,columnId:"in-bearbeitung"}));
    expect(r.ok(), await r.text()).toBeTruthy();
    return (await r.json()).card.id;
  };
  const add = async (cardId, label, mannschaft) => {
    const v = await api.post("/api/vehicles",await operationalOptions(api,{ort:title,label,mannschaft}));
    expect(v.ok(), await v.text()).toBeTruthy();
    const id = (await v.json()).vehicle.id;
    const a = await api.post(`/api/cards/${cardId}/assign`,await cardOptions(api,cardId,{vehicleId:id}));
    expect(a.ok(), await a.text()).toBeTruthy();
  };
  const attach = async (id, areaCardId) => {
    const r = await api.patch(`/api/cards/${id}`,await cardOptions(api,id,{areaCardId}));
    expect(r.ok(), await r.text()).toBeTruthy();
  };
  try {
    const section = await create("section", title);
    const incident = await create("incident", title+" Einsatz");
    const area = await create("area", title+" Bereitstellung");
    await add(section,"Direkt",2);
    await add(incident,"Einsatz",6);
    await add(area,"Bereitstellung",4);
    await page.goto("/");
    const tile = page.locator("li").filter({has:page.getByText(title,{exact:true})});
    const units = tile.getByTitle(/Fahrzeuge des Abschnitts/);
    const personnel = tile.getByTitle(/Mannschaft des Abschnitts/);
    await expect(units).toContainText("🚒 1");
    await expect(personnel).toHaveText("👥 2");
    const header = page.locator("section h2").filter({hasText:"In Bearbeitung"});
    const columnCounts = async () => [await header.locator('[data-variant="units"]').innerText(),
      await header.locator('[data-variant="persons"]').innerText()];
    const before = await columnCounts();
    await attach(incident,section);
    await attach(area,section);
    await page.reload();
    await expect(units).toContainText("🚒 3");
    await expect(personnel).toHaveText("👥 12");
    expect(await columnCounts()).toEqual(before);
    await personnel.click();
    // Edit the displayed total, but persist only the direct contribution.
    const input=tile.getByRole("spinbutton",{name:"Abschnittsstärke gesamt"});
    await expect(input).toHaveValue("12");
    await input.fill("15");
    const saved=page.waitForResponse(r=>r.url().includes(`/api/cards/${section}/personnel`)&&r.request().method()==="PATCH");
    await tile.getByRole("button",{name:"Speichern"}).click();
    expect((await saved).ok()).toBeTruthy();
    await expect(personnel).toHaveText("👥 15");
    const board=await (await api.get("/api/board")).json();
    expect(board.columns["in-bearbeitung"].items.find(c=>c.id===section).manualPersonnel).toBe(5);
    const afterManual=await columnCounts();
    expect(afterManual[0]).toEqual(before[0]);
    expect(Number(afterManual[1].match(/\d+$/)[0])).toBe(Number(before[1].match(/\d+$/)[0])+3);
    await attach(area,null);
    await page.reload();
    await expect(units).toContainText("🚒 2");
    await expect(personnel).toHaveText("👥 11");
    expect(await columnCounts()).toEqual(afterManual);
    await personnel.click();
    await expect(input).toHaveValue("11");
    await input.fill("");
    const reset=page.waitForResponse(r=>r.url().includes(`/api/cards/${section}/personnel`)&&r.request().method()==="PATCH");
    await tile.getByRole("button",{name:"Speichern"}).click();
    expect((await reset).ok()).toBeTruthy();
    await expect(personnel).toHaveText("👥 8");
    await expect.poll(columnCounts).toEqual(before);
  } finally {
    await session.close();
  }
});
