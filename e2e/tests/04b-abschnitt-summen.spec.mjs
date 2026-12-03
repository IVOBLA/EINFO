import { test, expect } from "@playwright/test";
import { asRole, uniq } from "../support/helpers.mjs";

test("Abschnitt summiert Einsätze und freie Bereiche ohne Doppelzählung im Spaltenheader @prio1", async ({ browser }) => {
  const session = await asRole(browser, "S2");
  const { api, page } = session;
  const title = uniq("Abschnitt-Summe");
  const create = async (kind, name) => {
    const r = await api.post("/api/cards", {data:{title:name,cardKind:kind,columnId:"in-bearbeitung"}});
    expect(r.ok(), await r.text()).toBeTruthy();
    return (await r.json()).card.id;
  };
  const add = async (cardId, label, mannschaft) => {
    const v = await api.post("/api/vehicles",{data:{ort:title,label,mannschaft}});
    expect(v.ok(), await v.text()).toBeTruthy();
    const id = (await v.json()).vehicle.id;
    const a = await api.post(`/api/cards/${cardId}/assign`,{data:{vehicleId:id}});
    expect(a.ok(), await a.text()).toBeTruthy();
  };
  const attach = async (id, areaCardId) => {
    const r = await api.patch(`/api/cards/${id}`,{data:{areaCardId}});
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
    // The aggregate must never become a persisted manual direct-personnel value.
    await expect(tile.locator('input[type="number"]')).toHaveValue("2");
    await attach(area,null);
    await page.reload();
    await expect(units).toContainText("🚒 2");
    await expect(personnel).toHaveText("👥 8");
    expect(await columnCounts()).toEqual(before);
  } finally {
    await session.close();
  }
});
