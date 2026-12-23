// Lagekarte (lagekarte.info, offline aus dem Repo-Cache) ↔ Einsatzboard: Abnahmeszenarien
// A01–A06, A08–A10, A12 (gegen das gecachte Bundle), A13, A14, A21 im echten Browser.
// Bedienung über die Original-Oberfläche der Lagekarte (Zeichnen, Kontextmenü, Import/Export-Dialog)
// und den ESAS-Standarddialog; API nur zum Lesen/Prüfen bzw. für die ESAS-seitige Umbenennung.
import { test, expect } from "@playwright/test";
import fs from "node:fs";
import { asRole, operationalOptions, cardOptions, uniq } from "../support/helpers.mjs";
import { validateNativeLagekarte } from "../../server/utils/lagekarteExport.mjs";

const LAGEKARTE = "/api/assetproxy/de/?target=https%3A%2F%2Fwww.lagekarte.info";

async function openLagekarte(page) {
  await page.goto(LAGEKARTE);
  await page.waitForFunction(() => window.map && window.zeichnungen && window.L && window.__esasLinkState, null, { timeout: 30000 });
  await page.waitForFunction(() => window.__esasLinkState().ready, null, { timeout: 30000 });
  // Willkommensdialog der Lagekarte (erster Aufruf im Browser) wie ein Benutzer schließen
  const welcome = page.locator("#customModal.show", { hasText: "Willkommen" });
  if (await welcome.isVisible().catch(() => false)) {
    await welcome.getByRole("button", { name: "Abbrechen" }).click();
    await expect(welcome).toBeHidden();
  }
  // Erstabgleich (Anzeige verknüpfter Flächen) abwarten
  await page.waitForFunction(() => !window.__esasLinkState().busy, null, { timeout: 30000 });
}
// Fläche mit dem Geoman-Zeichenwerkzeug der Lagekarte per Maus zeichnen.
async function drawPolygon(page, pts) {
  const c = [pts.reduce((a, p) => a + p[0], 0) / pts.length, pts.reduce((a, p) => a + p[1], 0) / pts.length];
  await page.evaluate((center) => window.map.setView(center, 15), c);
  await page.waitForTimeout(300);
  const box = await page.locator("#map").boundingBox();
  const px = await page.evaluate((p) => p.map(([lat, lng]) => window.map.latLngToContainerPoint([lat, lng])), pts);
  const before = await page.evaluate(() => window.zeichnungen.getLayers().filter(l => l instanceof L.Polygon).length);
  await page.evaluate(() => window.map.pm.enableDraw("Polygon"));
  for (const p of px) { await page.mouse.click(box.x + p.x, box.y + p.y); await page.waitForTimeout(120); }
  // Abschluss wie „Klick auf ersten Marker“ (Geoman), im Headless-Browser nicht zuverlässig per Maus
  await page.evaluate(() => window.map.pm.Draw.Polygon._finishShape());
  await page.waitForFunction((n) => window.zeichnungen.getLayers().filter((l) => l instanceof L.Polygon).length > n, before, { timeout: 10000 });
}
const polygons = (page) => page.evaluate(() => window.zeichnungen.getLayers().filter((l) => l instanceof L.Polygon).map((l) => ({
  lid: l.options.esasLink?.lid || null, label: l.infoData?.label || "", ring: l.toGeoJSON().geometry.coordinates[0] })));
async function rightClickPolygon(page, index = -1) {
  const pt = await page.evaluate((i) => {
    const list = window.zeichnungen.getLayers().filter((l) => l instanceof L.Polygon && !l.options.esasLink);
    const layer = list.at(i);
    return window.map.latLngToContainerPoint(layer.getCenter());
  }, index);
  const box = await page.locator("#map").boundingBox();
  await page.mouse.click(box.x + pt.x, box.y + pt.y, { button: "right" });
}
async function boardCards(api) {
  const r = await api.get("/api/board");
  expect(r.ok()).toBeTruthy();
  return Object.values((await r.json()).columns).flatMap((c) => c.items);
}
async function nativeExport(page, file) {
  await page.evaluate(() => { const t = document.querySelector("#save-tab"); if (t && window.jQuery) window.jQuery(t).triggerHandler("click"); });
  await page.evaluate(() => document.querySelector("#save #btn-export-data").click());
  await page.waitForSelector("#customBody #export-format-select", { state: "attached" });
  await page.waitForTimeout(400);
  const download = page.waitForEvent("download");
  await page.evaluate(() => {
    document.querySelector("#export-format-select").value = "Lagekarte";
    document.querySelector("#export-type-select").value = "Download";
    document.querySelector("#btn-custom").click();
  });
  await (await download).saveAs(file);
  return JSON.parse(fs.readFileSync(file, "utf8"));
}
async function nativeImport(page, text) {
  await page.evaluate(() => { const t = document.querySelector("#save-tab"); if (t && window.jQuery) window.jQuery(t).triggerHandler("click"); });
  await page.evaluate(() => document.querySelector("#save #btn-import-data").click());
  await page.waitForSelector("#customBody #import-type-select", { state: "attached" });
  await page.waitForTimeout(400);
  await page.evaluate((t) => {
    const s = document.querySelector("#import-type-select"); s.value = "Text"; window.jQuery?.(s).trigger("change");
    document.querySelector("#import-text").value = t;
    document.querySelector("#btn-custom").click();
  }, text);
  await page.waitForTimeout(1500);
}

test("Zeichnung als Einsatzabschnitt übernehmen, synchronisieren, exportieren und reimportieren @prio1", async ({ browser }, testInfo) => {
  test.setTimeout(240_000);
  const s2 = await asRole(browser, "S2");
  const ltstb = await asRole(browser, "LTSTB");
  const title = uniq("EA Lagekarte");
  try {
    const page = s2.page;
    await openLagekarte(page);
    const cardsBefore = (await boardCards(s2.api)).length;

    // A01/A06: normale Zeichnung – kein ESAS-Objekt
    await drawPolygon(page, [[46.722, 14.085], [46.722, 14.095], [46.728, 14.095], [46.728, 14.085]]);
    expect((await polygons(page)).at(-1).lid).toBeNull();
    expect((await boardCards(s2.api)).length).toBe(cardsBefore);

    // A02: Kontextmenü → ESAS-Standarddialog im eigenen Fenster → genau ein Abschnitt
    await rightClickPolygon(page);
    const entry = page.locator(".leaflet-contextmenu-item", { hasText: "ESAS: Als Einsatzabschnitt übernehmen" });
    await expect(entry).toBeVisible();
    const popupPromise = page.context().waitForEvent("page");
    await entry.click();
    const popup = await popupPromise;
    await expect(popup.getByTestId("lagekarte-prefill")).toBeVisible({ timeout: 30000 });
    await expect(popup.locator("form", { hasText: "Einsatzkachel anlegen" }).getByLabel("Kachelart")).toHaveValue("section");
    await popup.getByPlaceholder(/Abschnitt Nord/).fill(title);
    await popup.locator("form", { hasText: "Einsatzkachel anlegen" }).getByRole("button", { name: "Anlegen", exact: true }).dblclick(); // A08: Mehrfachklick
    await page.waitForFunction(() => window.__esasLinkState().links.length >= 1, null, { timeout: 20000 });
    const sections = (await boardCards(s2.api)).filter((c) => c.content === title);
    expect(sections).toHaveLength(1);
    expect(sections[0].cardKind).toBe("section");
    expect(sections[0].mapLink?.geometryType).toBe("Polygon");
    const lid = sections[0].mapLink.lid;
    await expect.poll(async () => (await polygons(page)).filter((p) => p.lid === lid).length).toBe(1);
    await expect.poll(async () => (await polygons(page)).find((p) => p.lid === lid)?.label).toBe(title);

    // E3: zweiter Browser zeigt die verknüpfte Fläche nativ mit Beschriftung
    await openLagekarte(ltstb.page);
    await expect.poll(async () => (await polygons(ltstb.page)).filter((p) => p.lid === lid).map((p) => p.label), { timeout: 20000 }).toEqual([title]);

    // A04: Umbenennung in ESAS → native Beschriftung in beiden Karten
    const renamed = title + " neu";
    const patch = await s2.api.patch(`/api/cards/${sections[0].id}`, await cardOptions(s2.api, sections[0].id, { title: renamed }));
    expect(patch.ok(), await patch.text()).toBeTruthy();
    await expect.poll(async () => (await polygons(page)).find((p) => p.lid === lid)?.label, { timeout: 40000 }).toBe(renamed);
    await expect.poll(async () => (await polygons(ltstb.page)).find((p) => p.lid === lid)?.label, { timeout: 40000 }).toBe(renamed);

    // A03: Grenze in der Lagekarte bearbeiten → ESAS-Geometrie aktualisiert, im zweiten Browser übernommen
    const x0 = (await polygons(page)).find((p) => p.lid === lid).ring[0][0];
    await page.evaluate((id) => {
      const layer = window.zeichnungen.getLayers().find((l) => l.options.esasLink?.lid === id);
      layer.setLatLngs(layer.getLatLngs()[0].map((p) => L.latLng(p.lat, p.lng + 0.002)));
      layer.fire("pm:edit", { layer });
    }, lid);
    await expect.poll(async () => {
      const r = await s2.api.get("/api/lagekarte/links");
      return (await r.json()).links.find((l) => l.lid === lid)?.mapRevision;
    }, { timeout: 20000 }).toBe(2);
    const serverRing = (await (await s2.api.get("/api/lagekarte/links")).json()).links.find((l) => l.lid === lid).geometry.coordinates[0];
    expect(serverRing[0][0]).toBeCloseTo(x0 + 0.002, 6);
    await expect.poll(async () => (await polygons(ltstb.page)).find((p) => p.lid === lid)?.ring[0][0], { timeout: 40000 }).toBeCloseTo(x0 + 0.002, 6);
    expect(s2.problems.filter((p) => !/favicon|ERR_|net::/.test(p))).toEqual([]);

    // A10: nativer Export enthält die Fläche als normales Lagekarte-Objekt mit Beschriftung
    const file = testInfo.outputPath("lagekarte-export.json");
    const exported = await nativeExport(page, file);
    expect(validateNativeLagekarte(exported).ok).toBe(true);
    const feature = exported.features.flatMap((l) => l.features).find((f) => f.properties?.options?.esasLink?.lid === lid);
    expect(feature?.properties?.type).toBe("polygon");
    expect(feature?.properties?.infoData?.label).toBe(renamed);
    expect(feature?.geometry?.type).toBe("Polygon");

    // A14: gemischte Datei in frischem Browser importieren – normale Zeichnungen bleiben, keine Neuanlage
    const fresh = await asRole(browser, "S2");
    try {
      await openLagekarte(fresh.page);
      await expect.poll(async () => (await polygons(fresh.page)).filter((p) => p.lid === lid).length, { timeout: 20000 }).toBe(1);
      const mixed = structuredClone(exported);
      const layer = mixed.features.find((l) => l.name === "zeichnungen");
      const foreign = structuredClone(feature); foreign.properties.options.esasLink = { v: 1, lid: "9f1c2f3a-2222-4333-9444-a55566667777" };
      foreign.geometry.coordinates[0] = foreign.geometry.coordinates[0].map(([x, y]) => [x + 0.01, y]);
      layer.features.push(foreign);
      const cards = (await boardCards(fresh.api)).length;
      await nativeImport(fresh.page, JSON.stringify(mixed));
      await expect.poll(async () => (await polygons(fresh.page)).filter((p) => p.lid === lid).length, { timeout: 10000 }).toBe(1);
      const all = await polygons(fresh.page);
      expect(all.filter((p) => p.lid === "9f1c2f3a-2222-4333-9444-a55566667777")).toHaveLength(0);
      expect(all.length).toBeGreaterThanOrEqual(3); // verknüpfte Fläche, Kopie als normale Zeichnung, fremde Fläche
      expect((await boardCards(fresh.api)).length).toBe(cards);
    } finally { await fresh.close(); }

    // A09: Verknüpfung über das Kontextmenü aufheben – Kachel bleibt bestehen
    await page.evaluate((id) => window.map.fitBounds(window.zeichnungen.getLayers().find((l) => l.options.esasLink?.lid === id).getBounds()), lid);
    await page.waitForTimeout(400);
    const pt = await page.evaluate((id) => window.map.latLngToContainerPoint(window.zeichnungen.getLayers().find((l) => l.options.esasLink?.lid === id).getCenter()), lid);
    const box = await page.locator("#map").boundingBox();
    await page.mouse.click(box.x + pt.x, box.y + pt.y, { button: "right" });
    await page.locator(".leaflet-contextmenu-item", { hasText: "ESAS: Verknüpfung aufheben" }).click();
    await expect.poll(async () => (await boardCards(s2.api)).find((c) => c.id === sections[0].id)?.mapLink ?? null, { timeout: 10000 }).toBeNull();
    expect((await boardCards(s2.api)).some((c) => c.id === sections[0].id)).toBe(true);
    expect((await polygons(page)).some((p) => p.label === renamed && p.lid === null)).toBe(true);
  } finally {
    await s2.close();
    await ltstb.close();
  }
});

test("Abbruch im ESAS-Dialog lässt die Zeichnung unverändert; bestehende Kachel verknüpfen (A05/A07)", async ({ browser }) => {
  test.setTimeout(180_000);
  const s2 = await asRole(browser, "S2");
  const title = uniq("EA Bestand");
  try {
    const created = await s2.api.post("/api/cards", await operationalOptions(s2.api, { title, cardKind: "section", columnId: "in-bearbeitung", latitude: 46.6, longitude: 14.2 }));
    expect(created.ok(), await created.text()).toBeTruthy();
    const card = (await created.json()).card;
    const page = s2.page;
    await openLagekarte(page);
    await drawPolygon(page, [[46.752, 14.185], [46.752, 14.195], [46.758, 14.195], [46.758, 14.185]]);
    const cardsBefore = (await boardCards(s2.api)).length;

    // A07: Dialog abbrechen → keine Kachel, keine Verknüpfung
    await rightClickPolygon(page);
    let popupPromise = page.context().waitForEvent("page");
    await page.locator(".leaflet-contextmenu-item", { hasText: "ESAS: Als Einsatzabschnitt übernehmen" }).click();
    let popup = await popupPromise;
    await expect(popup.getByTestId("lagekarte-prefill")).toBeVisible({ timeout: 30000 });
    await popup.getByRole("button", { name: "Abbrechen" }).click();
    await page.waitForFunction(() => window.__esasLinkState().requests === 0, null, { timeout: 15000 });
    expect((await polygons(page)).filter((p) => p.lid === null)).toHaveLength(1);
    expect((await boardCards(s2.api)).length).toBe(cardsBefore);

    // A05: mit bestehender Kachel verknüpfen – keine Neuanlage, Status/Position unverändert
    await rightClickPolygon(page);
    popupPromise = page.context().waitForEvent("page");
    await page.locator(".leaflet-contextmenu-item", { hasText: "ESAS: Mit bestehender Kachel verknüpfen" }).click();
    popup = await popupPromise;
    const candidates = popup.getByTestId("lagekarte-link-candidates");
    await expect(candidates).toBeVisible({ timeout: 30000 });
    await candidates.getByRole("button", { name: new RegExp(title) }).click();
    await expect.poll(async () => (await boardCards(s2.api)).find((c) => c.id === card.id)?.mapLink?.geometryType ?? null, { timeout: 20000 }).toBe("Polygon");
    const after = (await boardCards(s2.api)).find((c) => c.id === card.id);
    expect(after.mapLink?.geometryType).toBe("Polygon");
    expect([after.latitude, after.longitude]).toEqual([46.6, 14.2]);
    expect((await boardCards(s2.api)).length).toBe(cardsBefore);
  } finally {
    await s2.close();
  }
});

test("Export: Verknüpfungs-ID abschaltbar, ESAS-Momentaufnahme ohne Doppelobjekte, Kontakte nur bei Auswahl (A13/A22)", async ({ browser }, testInfo) => {
  test.setTimeout(180_000);
  const admin = await asRole(browser, "ADMIN");
  const s2 = await asRole(browser, "S2");
  const title = uniq("Einsatz Export");
  try {
    const set = async (linkMetadata) => {
      const r = await admin.api.put("/api/lagekarte/start/admin", { data: { start: { mode: "area", linkMetadata } } });
      expect(r.ok(), await r.text()).toBeTruthy();
    };
    await set(false);
    const created = await s2.api.post("/api/cards", await operationalOptions(s2.api, { title, latitude: 46.7, longitude: 14.05,
      responsible: { name: "Max Muster", function: "Einsatzleiter", channel: { type: "radio", value: "Florian Test 1" } } }));
    expect(created.ok(), await created.text()).toBeTruthy();
    const page = s2.page;
    await openLagekarte(page);
    const linked = await page.evaluate(() => window.__esasLinkState().links.length);
    expect(linked).toBeGreaterThan(0); // verknüpfte Fläche aus dem vorherigen Test
    // Momentaufnahme im ESAS-Bedienfeld einschalten, zunächst OHNE Kontakte
    const panel = page.locator("[data-esas-link-panel]");
    await panel.getByLabel("ESAS-Ebenen in Export aufnehmen").check();
    await expect(panel.getByLabel("Verantwortliche/Kontakte")).not.toBeChecked();
    await page.waitForTimeout(1500); // Momentaufnahme-Daten laden
    const layersBefore = await page.evaluate(() => window.zeichnungen.getLayers().length);
    let data = await nativeExport(page, testInfo.outputPath("snapshot-ohne-kontakte.json"));
    expect(validateNativeLagekarte(data).ok).toBe(true);
    const text = JSON.stringify(data);
    expect(text).not.toContain("esasLink");                       // Admin-Einstellung: keine Verknüpfungs-ID
    expect(text).not.toContain("Florian Test 1");                 // Kontakte nicht ohne ausdrückliche Auswahl
    const features = data.features.flatMap((l) => l.features);
    const circle = features.find((f) => f.properties.type === "circle" && String(f.properties.infoData?.label).includes(title));
    expect(circle, "Einsatzstelle als eigenständiges Objekt").toBeTruthy();
    expect(features.filter((f) => f.properties.type === "polygon").length).toBeGreaterThan(0);
    // Keine Doppelobjekte: verknüpfte Kacheln erscheinen nur als ihre Fläche
    const linkedTitles = await page.evaluate(() => window.zeichnungen.getLayers().filter((l) => l.options.esasLink).map((l) => l.infoData?.label));
    for (const t of linkedTitles) expect(features.filter((f) => f.properties.type === "circle" && String(f.properties.infoData?.label).endsWith(t))).toHaveLength(0);
    // Karte nach dem Export unverändert, Verknüpfungen wieder vorhanden
    await expect.poll(() => page.evaluate(() => window.zeichnungen.getLayers().length)).toBe(layersBefore);
    expect(await page.evaluate(() => window.zeichnungen.getLayers().filter((l) => l.options.esasLink).length)).toBe(linkedTitles.length);
    // Mit ausdrücklicher Auswahl werden Verantwortliche als Objektinformation exportiert –
    // auch an verknüpften Flächen, wenn die Verknüpfungs-ID abgeschaltet ist (Codex #1012).
    const linkedCard = (await boardCards(s2.api)).find((c) => c.mapLink);
    const resp = await s2.api.patch(`/api/cards/${linkedCard.id}`, await cardOptions(s2.api, linkedCard.id,
      { responsible: { name: "Abschnittsleiterin Test", channel: { type: "phone", value: "0664 999" } } }));
    expect(resp.ok(), await resp.text()).toBeTruthy();
    await expect.poll(() => page.evaluate(() => window.__esasLinkState().busy)).toBe(false);
    await panel.getByLabel("Verantwortliche/Kontakte").check();
    await page.waitForTimeout(1500);
    data = await nativeExport(page, testInfo.outputPath("snapshot-mit-kontakten.json"));
    const all = data.features.flatMap((l) => l.features);
    const withContact = all.find((f) => String(f.properties.infoData?.label).includes(title));
    expect(withContact.properties.popup?.content).toContain("Florian Test 1");
    const linkedPolygon = all.find((f) => f.properties.type === "polygon" && f.properties.infoData?.label === linkedCard.content);
    expect(linkedPolygon?.properties?.popup?.content).toContain("0664 999");
    expect(JSON.stringify(data)).not.toContain("esasLink");
    await set(true);
  } finally {
    await admin.close();
    await s2.close();
  }
});

test("ESAS-Ausfall: Änderung bleibt ausstehend; Konflikt aus zwei Browsern wird angezeigt und aufgelöst (A08/A16)", async ({ browser }) => {
  test.setTimeout(180_000);
  const a = await asRole(browser, "S2");
  const b = await asRole(browser, "LTSTB");
  try {
    await openLagekarte(a.page);
    await openLagekarte(b.page);
    const lid = await a.page.evaluate(() => window.__esasLinkState().links[0]);
    expect(lid).toBeTruthy();
    const rev = async () => (await (await a.api.get("/api/lagekarte/links")).json()).links.find((l) => l.lid === lid).mapRevision;
    const shift = (page, dx) => page.evaluate(([id, d]) => {
      const layer = window.zeichnungen.getLayers().find((l) => l.options.esasLink?.lid === id);
      layer.setLatLngs(layer.getLatLngs()[0].map((p) => L.latLng(p.lat, p.lng + d)));
      layer.fire("pm:edit", { layer });
    }, [lid, dx]);
    const start = await rev();
    // A16: ESAS für Browser B nicht erreichbar → normale Bearbeitung, Änderung ausstehend, Status sichtbar
    await b.page.route("**/api/lagekarte/links**", (route) => route.abort());
    await shift(b.page, 0.001);
    await expect.poll(() => b.page.evaluate(() => window.__esasLinkState().pending.length)).toBe(1);
    await expect(b.page.locator("[data-esas-link-panel] [data-role=status]")).toContainText(/unterbrochen|ausstehend/);
    expect(await rev()).toBe(start);
    // Browser A ändert dieselbe Grenze inzwischen erfolgreich
    await shift(a.page, -0.001);
    await expect.poll(rev, { timeout: 15000 }).toBe(start + 1);
    // Wiederverbindung von B: keine stille Überschreibung, Konflikt wird angezeigt
    await b.page.unroute("**/api/lagekarte/links**");
    await b.page.evaluate(() => window.dispatchEvent(new Event("online")));
    await expect(b.page.locator("[data-esas-link-panel]")).toContainText("Konflikt", { timeout: 20000 });
    expect(await rev()).toBe(start + 1);
    // Auflösen: ESAS-Stand laden → B zeigt die Grenze von A, nichts mehr ausstehend
    await b.page.locator("[data-esas-link-panel]").getByRole("button", { name: "ESAS-Stand laden" }).click();
    await expect.poll(() => b.page.evaluate(() => window.__esasLinkState().pending.length)).toBe(0);
    const serverX = (await (await a.api.get("/api/lagekarte/links")).json()).links.find((l) => l.lid === lid).geometry.coordinates[0][0][0];
    await expect.poll(() => b.page.evaluate((id) => window.zeichnungen.getLayers().find((l) => l.options.esasLink?.lid === id)?.toGeoJSON().geometry.coordinates[0][0][0], lid), { timeout: 20000 })
      .toBeCloseTo(serverX, 6);
    expect(await rev()).toBe(start + 1);
  } finally {
    await a.close();
    await b.close();
  }
});

test("Zweite Grenzänderung während laufender Übertragung geht nicht verloren; alter Sendezustand blockiert nach Neuladen nicht", async ({ browser }) => {
  test.setTimeout(150_000);
  const s2 = await asRole(browser, "S2");
  try {
    const page = s2.page;
    await openLagekarte(page);
    const lid = await page.evaluate(() => window.__esasLinkState().links[0]);
    expect(lid).toBeTruthy();
    const server = async () => (await (await s2.api.get("/api/lagekarte/links")).json()).links.find((l) => l.lid === lid);
    const shift = (dx) => page.evaluate(([id, d]) => {
      const layer = window.zeichnungen.getLayers().find((l) => l.options.esasLink?.lid === id);
      layer.setLatLngs(layer.getLatLngs()[0].map((p) => L.latLng(p.lat, p.lng + d)));
      layer.fire("pm:edit", { layer });
    }, [lid, dx]);
    const x0 = (await server()).geometry.coordinates[0][0][0];
    // Erste Übertragung künstlich verzögern, währenddessen erneut ändern
    let held = 0;
    await page.route(`**/api/lagekarte/links/${lid}`, async (route) => {
      if (route.request().method() === "PATCH" && held++ === 0) await new Promise((r) => setTimeout(r, 3000));
      await route.continue();
    });
    await shift(0.001);
    await page.waitForTimeout(1200);           // erste Anfrage läuft
    await shift(0.001);
    await expect.poll(async () => (await server()).geometry.coordinates[0][0][0], { timeout: 20000 }).toBeCloseTo(x0 + 0.002, 6);
    await expect.poll(() => page.evaluate(() => window.__esasLinkState().pending.length)).toBe(0);
    await page.unroute(`**/api/lagekarte/links/${lid}`);

    // Gespeicherte ausstehende Änderung mit altem Übertragungszustand: nach Neuladen trotzdem gesendet
    const cur = await server();
    const geometry = { type: "Polygon", coordinates: [cur.geometry.coordinates[0].map(([x, y]) => [x + 0.001, y])] };
    await page.evaluate(([id, g, rev]) => localStorage.setItem("esas_link_pending",
      JSON.stringify({ [id]: { geometry: g, style: {}, baseRev: rev, seq: 3, sending: true } })), [lid, geometry, cur.mapRevision]);
    await openLagekarte(page);
    await expect.poll(async () => (await server()).geometry.coordinates[0][0][0], { timeout: 30000 }).toBeCloseTo(x0 + 0.003, 6);
    await expect.poll(() => page.evaluate(() => window.__esasLinkState().pending.length)).toBe(0);
  } finally {
    await s2.close();
  }
});

test("Umbenennung in ESAS während laufender Bearbeitung: Fläche bleibt sichtbar, Beschriftung folgt danach", async ({ browser }) => {
  test.setTimeout(120_000);
  const s2 = await asRole(browser, "S2");
  try {
    const page = s2.page;
    await openLagekarte(page);
    const lid = await page.evaluate(() => window.__esasLinkState().links[0]);
    const link = (await (await s2.api.get("/api/lagekarte/links")).json()).links.find((l) => l.lid === lid);
    await page.evaluate(() => window.map.pm.enableGlobalEditMode());
    const card = (await boardCards(s2.api)).find((c) => c.id === link.incidentId);
    const title = uniq("EA umbenannt");
    const r = await s2.api.patch(`/api/cards/${card.id}`, await cardOptions(s2.api, card.id, { title }));
    expect(r.ok(), await r.text()).toBeTruthy();
    await page.waitForTimeout(4000);               // Abgleich läuft, Bearbeitung noch aktiv
    expect((await polygons(page)).filter((p) => p.lid === lid)).toHaveLength(1);
    await page.evaluate(() => window.map.pm.disableGlobalEditMode());
    await expect.poll(async () => (await polygons(page)).filter((p) => p.lid === lid).map((p) => p.label), { timeout: 20000 }).toEqual([title]);

    // Nur der Stil wird in einer anderen Karte geändert → diese Karte übernimmt ihn (Codex #1012)
    const current = (await (await s2.api.get("/api/lagekarte/links")).json()).links.find((l) => l.lid === lid);
    const restyled = await s2.api.patch(`/api/lagekarte/links/${lid}`, await operationalOptions(s2.api,
      { mapRevision: current.mapRevision, geometry: current.geometry, style: { ...current.style, color: "#1565c0", fillColor: "#1565c0" } }));
    expect(restyled.ok(), await restyled.text()).toBeTruthy();
    await expect.poll(() => page.evaluate((id) => window.zeichnungen.getLayers().find((l) => l.options.esasLink?.lid === id)?.options.color, lid), { timeout: 40000 })
      .toBe("#1565c0");
  } finally {
    await s2.close();
  }
});

test("Verborgener Stammkontakt kann nicht teilweise überschrieben werden (A22, Codex #1012)", async ({ browser }) => {
  test.setTimeout(120_000);
  const admin = await asRole(browser, "ADMIN");
  const ltstb = await asRole(browser, "LTSTB");
  const s2 = await asRole(browser, "S2");
  const title = uniq("Bereich verborgen");
  try {
    const contact = await admin.api.post("/api/contacts", { data: { display_name: "Nur für LtStb", role_function: "Leiter Bereitstellungsraum",
      visible_roles: ["LTSTB"], channels: [{ type: "phone", value: "0664 777" }] } });
    expect(contact.status(), await contact.text()).toBe(201);
    const contactId = Number((await contact.json()).id);
    const created = await ltstb.api.post("/api/cards", await operationalOptions(ltstb.api, { title, cardKind: "area",
      responsible: { contactId, channel: { value: "0664 777" } } }));
    expect(created.ok(), await created.text()).toBeTruthy();
    const card = (await created.json()).card;
    // S2 sieht Name und Funktion, nicht die Kontaktmöglichkeit
    const seen = (await boardCards(s2.api)).find((c) => c.id === card.id);
    expect(seen.responsible).toMatchObject({ name: "Nur für LtStb", channel: null, channelHidden: true });
    // Bearbeitungsdialog: verborgene Angabe gesperrt, Speichern anderer Felder lässt sie unverändert
    const page = s2.page;
    await page.goto("/");
    const tile = page.locator("li").filter({ has: page.getByText(title, { exact: true }) });
    await tile.hover();
    await tile.getByTitle("Einsatz-Info").click();
    await page.getByRole("button", { name: "Bearbeiten" }).click();
    await expect(page.getByTestId("edit-responsible-masked")).toBeVisible();
    await expect(page.getByTestId("edit-responsible-field").getByPlaceholder("z. B. Max Muster")).toHaveCount(0);
    const titleInput = page.locator("form").filter({ has: page.getByTestId("edit-responsible-field") }).getByLabel("Titel");
    await titleInput.fill(title + " neu");
    await page.getByRole("button", { name: "Speichern" }).click();
    await expect.poll(async () => (await boardCards(s2.api)).find((c) => c.id === card.id)?.content).toBe(title + " neu");
    // Für die berechtigte Rolle ist die Kontaktzuordnung samt Kontaktmöglichkeit unverändert
    const forLtStb = (await boardCards(ltstb.api)).find((c) => c.id === card.id);
    expect(forLtStb.responsible).toMatchObject({ source: "contact", contactId, channel: { value: "0664 777" } });
  } finally {
    await admin.close();
    await ltstb.close();
    await s2.close();
  }
});


async function nativeSnapshot(page) {
  return page.evaluate(() => {
    window.createSavePoint();
    const d = window.getLastSavePoint().data;
    return typeof d === "string" ? JSON.parse(d) : d;
  });
}
function groupedFixture() {
  const shape = (label, g, x) => ({ type: "Feature", geometry: { type: "Polygon", coordinates: [[[x,46.79],[x+0.001,46.79],[x+0.001,46.791],[x,46.79]]] },
    properties: { type: "polygon", options: { color: "#336699", g: [g] }, infoData: { label }, popup: {content: "Gruppeninfo"} } });
  return { type: "FeatureCollection", name: "map", groups: [{ name: "eg_0", g_name: "ESAS Gruppe sichtbar", disabled: false }, { name: "eg_1", g_name: "ESAS Gruppe verborgen", disabled: true }],
    features: [{ type: "FeatureCollection", name: "zeichnungen", features: [shape("Gruppenfläche sichtbar", "eg_0", 14.11), shape("Gruppenfläche verborgen", "eg_1", 14.12)] }] };
}
function assertNativeGroups(snapshot) {
  expect(snapshot.groups.map(g => [g.g_name,g.disabled])).toEqual([["ESAS Gruppe sichtbar",false],["ESAS Gruppe verborgen",true]]);
  const features = snapshot.features.flatMap(c => c.features);
  for (const [label, group] of [["Gruppenfläche sichtbar", "eg_0"],["Gruppenfläche verborgen", "eg_1"]]) {
    const match = features.filter(f => f.properties?.infoData?.label === label);
    expect(match).toHaveLength(1);
    expect(match[0].properties.options.g).toContain(group);
    expect(match[0].properties.popup.content).toBe("Gruppeninfo");
  }
}
// Hält die Antwort des nächsten Abgleichs zurück, bis die Seite window.__releaseSync() aufruft. Danach läuft die
// Verarbeitung nur über Microtasks, also vor jedem bereits geplanten setTimeout.
async function holdNextSync(page) {
  await page.evaluate(() => {
    const original = window.fetch;
    window.fetch = async function (url, options) {
      const response = await original.call(this, url, options);
      if (String(url) !== "/api/lagekarte/links" || (options?.method || "GET") !== "GET" || window.__releaseSync) return response;
      const body = await response.json();
      return new Promise((resolve) => {
        window.__releaseSync = () => {
          window.fetch = original;
          resolve({ ok: response.ok, status: response.status, headers: response.headers, json: () => Promise.resolve(body) });
        };
      });
    };
    window.dispatchEvent(new Event("online"));
  });
  await page.waitForFunction(() => window.__releaseSync, null, { timeout: 40000 });
}
async function addToNativeGroup(page, lid, group) {
  await page.evaluate(({ lid, group }) => {
    const l = window.zeichnungen.getLayers().find(l => l.options.esasLink?.lid === lid);
    l.options.contextmenuItems.find(i => i.text === "Zu Gruppe hinzufügen" || i.text === "Gruppenoptionen").callback({ relatedTarget: l });
    document.querySelector("#groupselect").value = String(group);
    document.querySelector("#btn-add-group").click();
  }, {lid,group});
  await page.waitForTimeout(500);
  await page.evaluate(() => window.jQuery("#groupModal").modal("hide"));
  await expect(page.locator("#groupModal")).not.toBeVisible();
}

test("Native Gruppen bleiben beim Materialisieren neuer ESAS-Verknüpfungen erhalten", async ({ browser }) => {
  const role = await asRole(browser, "S2");
  try {
    const page = role.page;
    await openLagekarte(page);
    await nativeImport(page, JSON.stringify(groupedFixture()));
    assertNativeGroups(await nativeSnapshot(page));
    const lid = crypto.randomUUID();
    const response = await role.api.post("/api/cards", await operationalOptions(role.api, { title: uniq("EA Gruppenabgleich"), cardKind: "section",
      mapLink: { lid, geometry: { type: "Polygon", coordinates: [[[14.15,46.78],[14.16,46.78],[14.16,46.79],[14.15,46.78]]] } } }));
    expect(response.ok(), await response.text()).toBeTruthy();
    await expect.poll(async () => (await polygons(page)).filter(p => p.lid === lid).length, {timeout: 40000}).toBe(1);
    await page.waitForFunction(() => !window.__esasLinkState().busy);
    assertNativeGroups(await nativeSnapshot(page));
  } finally { await role.close(); }
});
test("Native Intervallimporte bleiben bei Gruppen-ID-Lücken genau einmal registriert", async ({ browser }) => {
  test.setTimeout(120_000);
  const role = await asRole(browser, "S2");
  try {
    const page = role.page;
    // Den nativen Minuten-Worker kontrolliert auslösen. Native Intervallverwaltung,
    // Originalimport und tatsächlicher AJAX-Aufruf bleiben unverändert.
    await page.addInitScript(() => {
      const Worker = window.Worker;
      window.__esasTestMinuteWorkers = [];
      window.Worker = function (url, options) {
        if (!String(url).includes("worker-timer.js")) return new Worker(url, options);
        return { onmessage: null, postMessage(m) { if (m.type === "min") window.__esasTestMinuteWorkers.push(this); }, terminate() {} };
      };
    });
    let requests = 0;
    await page.route(/interval-test\.geojson/, async route => {
      requests++;
      await route.fulfill({ json: { type: "FeatureCollection", features: [] } });
    });
    await openLagekarte(page);
    const fixture = groupedFixture();
    fixture.groups.push({ name: "eg_2", g_name: "Intervall-Gruppe", disabled: false,
      intervalOptions: { url: "https://example.invalid/interval-test.geojson", name: "Intervall-Gruppe", format: "GeoJSON", interval: 1, options: { color: "#123456", fillColor: "#123456" } } });
    await nativeImport(page, JSON.stringify(fixture));
    // Eine vorher gelöschte Benutzergruppe hinterlässt die native ID 1 als Lücke.
    page.removeAllListeners("dialog");
    page.on("dialog", d => /Gruppe (ESAS Gruppe verborgen|Intervall-Gruppe) löschen/.test(d.message()) ? d.accept() : d.dismiss());
    await page.evaluate(() => document.getElementById("group_1").parentElement.querySelector(".group-delete").click());
    await expect(page.locator("#group_1")).toHaveCount(0);
    expect((await nativeSnapshot(page)).groups.map(g => g.name)).toEqual(["eg_0", "eg_2"]);
    const lid = crypto.randomUUID();
    const created = await role.api.post("/api/cards", await operationalOptions(role.api, { title: uniq("EA Intervallabgleich"), cardKind: "section",
      mapLink: { lid, geometry: { type: "Polygon", coordinates: [[[14.20,46.78],[14.21,46.78],[14.21,46.79],[14.20,46.78]]] } } }));
    expect(created.ok(), await created.text()).toBeTruthy();
    await expect.poll(async () => (await polygons(page)).filter(p => p.lid === lid).length, {timeout: 40000}).toBe(1);
    await page.waitForFunction(() => !window.__esasLinkState().busy);
    const groups = (await nativeSnapshot(page)).groups;
    expect(groups.map(g => g.name)).toEqual(["eg_0", "eg_2"]);
    expect(groups.find(g => g.name === "eg_2").intervalOptions.url).toContain("interval-test.geojson");
    expect(await page.evaluate(() => window.__esasTestMinuteWorkers.some(w => typeof w.onmessage === "function"))).toBe(true);
    await page.clock.install();
    await page.clock.fastForward(61_000);
    await page.evaluate(() => window.__esasTestMinuteWorkers.forEach(w => w.onmessage({data: 1})));
    await expect.poll(() => requests).toBe(1);
    await page.waitForTimeout(600);
    expect(requests).toBe(1);
    // Der ursprüngliche native Löschvorgang muss alle Abrufe dieser Gruppe beenden.
    await page.evaluate(() => document.getElementById("group_2").parentElement.querySelector(".group-delete").click());
    await page.clock.fastForward(61_000);
    await page.evaluate(() => window.__esasTestMinuteWorkers.forEach(w => w.onmessage({data: 1})));
    await page.waitForTimeout(600);
    expect(requests).toBe(1);
  } finally { await role.close(); }
});
test("Schneiden einer verknüpften Fläche: Innenring und native Sperre/Popup bei ESAS-Umbenennung", async ({ browser }) => {
  test.setTimeout(180_000);
  const a = await asRole(browser, "S2");
  const b = await asRole(browser, "LTSTB");
  try {
    const lid = crypto.randomUUID(), title = uniq("EA Schnitt");
    const ring = [[14.255,46.76],[14.265,46.76],[14.265,46.77],[14.255,46.77],[14.255,46.76]];
    const response = await a.api.post("/api/cards", await operationalOptions(a.api, { title, cardKind: "section",
      mapLink: { lid, geometry: { type: "Polygon", coordinates: [ring] }, style: { color: "#c62828", weight: 4 } } }));
    expect(response.ok(), await response.text()).toBeTruthy();
    const card = (await response.json()).card;
    await openLagekarte(a.page);
    await openLagekarte(b.page);
    const page = a.page;
    await nativeImport(page, JSON.stringify(groupedFixture()));
    await addToNativeGroup(page, lid, 0);
    assertNativeGroups(await nativeSnapshot(page));
    await page.evaluate(id => {
      const l = window.zeichnungen.getLayers().find(l => l.options.esasLink?.lid === id);
      l.bindPopup("Native Objektinformation");
      l.options.locked = true;
      l.options.pmIgnore = true;
      l.options.filltype = "full";
    }, lid);
    const renamed = title + " neu";
    const rename = await a.api.patch("/api/cards/" + card.id, await cardOptions(a.api, card.id, { title: renamed }));
    expect(rename.ok(), await rename.text()).toBeTruthy();
    await expect.poll(async () => (await polygons(page)).find(p => p.lid === lid)?.label, { timeout: 40000 }).toBe(renamed);
    expect(await page.evaluate(id => {
      const l = window.zeichnungen.getLayers().find(l => l.options.esasLink?.lid === id);
      return [l.getPopup()?.getContent(), l.options.locked, l.options.pmIgnore, l.options.filltype];
    }, lid)).toEqual(["Native Objektinformation", true, true, "full"]);
    await page.evaluate(id => {
      const l = window.zeichnungen.getLayers().find(l => l.options.esasLink?.lid === id);
      l.options.locked = false; l.options.pmIgnore = false;
      window.map.setView([46.765,14.26],15);
    }, lid);
    await page.waitForTimeout(300);
    const px = await page.evaluate(() => [[46.763,14.258],[46.767,14.258],[46.767,14.262],[46.763,14.262]].map(x => window.map.latLngToContainerPoint(x)));
    const box = await page.locator("#map").boundingBox();
    const polygonCount = () => page.evaluate(() => window.zeichnungen.getLayers().filter(l => l instanceof L.Polygon).length);
    const countBefore = await polygonCount();
    // Ungünstigster Zeitpunkt: Die Antwort eines laufenden Abgleichs mit dem alten Stand trifft genau dann ein,
    // wenn Geoman das Original entfernt hat und finishCut() noch aussteht.
    await holdNextSync(page);
    await page.evaluate(() => window.map.pm.enableDraw("Cut"));
    for (const pt of px) { await page.mouse.click(box.x + pt.x, box.y + pt.y); await page.waitForTimeout(120); }
    await page.evaluate(() => { window.map.pm.Draw.Cut._finishShape(); window.__releaseSync(); });
    const geometry = async () => (await (await a.api.get("/api/lagekarte/links")).json()).links.find(l => l.lid === lid).geometry;
    await expect.poll(async () => (await geometry()).coordinates.length, { timeout: 20000 }).toBe(2);
    const localGeometry = p => p.evaluate(id => window.zeichnungen.getLayers().filter(l => l.options.esasLink?.lid === id).map(l => l.toGeoJSON().geometry), lid);
    await expect.poll(async () => (await localGeometry(b.page))[0]?.coordinates.length, { timeout: 40000 }).toBe(2);
    await expect.poll(() => localGeometry(page), { timeout: 10000 }).toHaveLength(1);
    expect(await localGeometry(b.page)).toHaveLength(1);
    expect(await page.evaluate(() => window.__esasLinkState().removed)).not.toContain(lid);
    expect(await b.page.evaluate(() => window.__esasLinkState().removed)).not.toContain(lid);
    expect(await page.evaluate(id => window.zeichnungen.getLayers().find(l => l.options.esasLink?.lid === id).getPopup()?.getContent(), lid)).toBe("Native Objektinformation");
    const snapshot = await nativeSnapshot(page);
    assertNativeGroups(snapshot);
    expect(snapshot.features.flatMap(c => c.features).find(f => f.properties.options.esasLink?.lid === lid).properties.options.g).toContain("eg_0");
    await expect(page.locator("#groupModal")).not.toBeVisible();
    expect(await polygonCount(), "nach dem Schnitt keine überzähligen Teilflächen").toBe(countBefore);
    // Zweiter Schnitt durch beide Ränder: Geoman erzeugt mehrere Teilflächen.
    const stripe = await page.evaluate(() => [[46.759,14.2595],[46.771,14.2595],[46.771,14.2605],[46.759,14.2605]].map(x => window.map.latLngToContainerPoint(x)));
    await page.evaluate(() => window.map.pm.enableDraw("Cut"));
    for (const pt of stripe) { await page.mouse.click(box.x + pt.x, box.y + pt.y); await page.waitForTimeout(120); }
    await page.evaluate(() => window.map.pm.Draw.Cut._finishShape());
    await expect.poll(async () => (await geometry()).type, { timeout: 20000 }).toBe("MultiPolygon");
    await expect.poll(async () => (await localGeometry(b.page))[0]?.type, { timeout: 40000 }).toBe("MultiPolygon");
    expect(await localGeometry(page)).toHaveLength(1);
    expect(await localGeometry(b.page)).toHaveLength(1);
    expect((await geometry()).coordinates).toHaveLength(2);
    expect(await page.evaluate(() => window.__esasLinkState().removed)).not.toContain(lid);
    expect(await polygonCount(), "nach dem zweiten Schnitt keine überzähligen Teilflächen").toBe(countBefore);
    const split = await nativeSnapshot(page);
    expect(split.features.flatMap(c => c.features).find(f => f.properties.options.esasLink?.lid === lid).properties.options.g).toContain("eg_0");
  } finally { await a.close(); await b.close(); }
});

test("A07: lesende Stabsstelle sieht keine ESAS-Übernahme- oder Verknüpfungsmenüs", async ({ browser }) => {
  const role = await asRole(browser, "S1");
  try {
    await openLagekarte(role.page);
    expect((await (await role.api.get("/api/lagekarte/links")).json()).canEdit).toBe(false);
    await drawPolygon(role.page, [[46.80,14.10],[46.80,14.11],[46.805,14.11],[46.805,14.10]]);
    await rightClickPolygon(role.page);
    await expect(role.page.locator(".leaflet-contextmenu-item", { hasText: /ESAS: Als.*übernehmen|ESAS: Mit bestehender Kachel/ })).toHaveCount(0);
  } finally { await role.close(); }
});

test("A18: manuelle und automatische Sicherung erhalten Verknüpfung ohne ESAS-Momentaufnahme", async ({ browser }) => {
  test.setTimeout(120_000);
  const admin = await asRole(browser, "ADMIN");
  const role = await asRole(browser, "S2");
  try {
    const set = await admin.api.put("/api/lagekarte/start/admin", { data: { start: { mode: "area", linkMetadata: false } } });
    expect(set.ok()).toBeTruthy();
    const lid = crypto.randomUUID(), title = uniq("EA Autosicherung");
    const response = await role.api.post("/api/cards", await operationalOptions(role.api, { title, cardKind: "section",
      mapLink: { lid, geometry: { type: "Polygon", coordinates: [[[14.18,46.76],[14.19,46.76],[14.19,46.77],[14.18,46.76]]] } } }));
    expect(response.ok(), await response.text()).toBeTruthy();
    const page = role.page;
    await openLagekarte(page);
    await expect.poll(async () => (await polygons(page)).filter(p => p.lid === lid).length, { timeout: 40000 }).toBe(1);
    // Vorhandene Lagekarte-Steuerungen bleiben auch bei aktiver Verknüpfung funktionsfähig.
    const wms = name => page.evaluate(name => Object.values(window.map._layers).some(l => l.wmsParams?.layers === name), name);
    for (const [selector, name] of [["[data-esas-inc]", "lage:incidents"], ["[data-esas-veh]", "lage:vehicles"]]) {
      await page.locator(selector).uncheck();
      await expect.poll(() => wms(name)).toBe(false);
      await page.locator(selector).check();
      await expect.poll(() => wms(name)).toBe(true);
    }
    await expect(page.locator("[data-esas-start]")).toBeVisible();
    for (const [selector, key] of [["[data-wx-warn]","esas_wx_warnings"],["[data-pegel-on]","esas_pegel"]]) {
      await page.locator(selector).check();
      expect(await page.evaluate(k => localStorage.getItem(k), key)).toBe("1");
      await page.locator(selector).uncheck();
      expect(await page.evaluate(k => localStorage.getItem(k), key)).toBe("0");
    }
    await page.evaluate(id => window.zeichnungen.getLayers().find(l => l.options.esasLink?.lid === id).fire("mouseover", { containerPoint: L.point(100,100) }), lid);
    await expect(page.locator("[data-esas-link-hover]")).toContainText(title);
    await page.evaluate(id => window.zeichnungen.getLayers().find(l => l.options.esasLink?.lid === id).fire("mouseout"), lid);
    await expect(page.locator("[data-esas-link-hover]")).not.toBeVisible();
    await page.locator("[data-esas-link-panel]").getByLabel("ESAS-Ebenen in Export aufnehmen").check();
    const verify = async () => {
      const saved = await role.api.get("/api/lagekarte/export");
      expect(saved.ok()).toBeTruthy();
      const f = (await saved.json()).features.flatMap(l => l.features);
      expect(f.filter(x => x.properties?.options?.esasLink?.lid === lid)).toHaveLength(1);
      expect(f.filter(x => x.properties?.type === "circle")).toHaveLength(0);
    };
    const manual = page.waitForResponse(r => r.url().includes("/api/lagekarte/export?") && r.request().method() === "POST", { timeout: 45000 });
    await page.locator("[data-esas-save]").click();
    expect((await manual).ok()).toBeTruthy();
    await verify();
    await page.waitForFunction(() => !window.__esasExportBusy && !window.__esasLinkState().busy);
    await page.clock.install();
    await page.locator("[data-esas-auto]").check();
    const automatic = page.waitForResponse(r => r.url().includes("/api/lagekarte/export?") && r.request().method() === "POST", { timeout: 45000 });
    await page.clock.fastForward(5 * 60 * 1000);
    await page.clock.runFor(5000);
    expect((await automatic).ok()).toBeTruthy();
    await verify();
    await page.locator("[data-esas-auto]").uncheck();
  } finally {
    await admin.api.put("/api/lagekarte/start/admin", { data: { start: { mode: "area", linkMetadata: true } } });
    await admin.close(); await role.close();
  }
});

test("Punktsymbol: vorhandene native Beschriftung aktualisieren, Symbol und Drehung erhalten", async ({ browser }) => {
  const role = await asRole(browser, "S2");
  try {
    const title = uniq("Marker Symbol"), lid = crypto.randomUUID();
    const response = await role.api.post("/api/cards", await operationalOptions(role.api, { title,
      mapLink: { lid, geometry: { type: "Point", coordinates: [14.2,46.8] } } }));
    expect(response.ok(), await response.text()).toBeTruthy();
    const card = (await response.json()).card;
    await openLagekarte(role.page);
    const before = await role.page.evaluate(id => {
      const l = window.zeichnungen.getLayers().find(l => l.options.esasLink?.lid === id);
      l.setRotationAngle(45);
      return [l.options.icon.options.iconUrl, l.options.rotationAngle];
    }, lid);
    const renamed = title + " neu";
    const rename = await role.api.patch("/api/cards/" + card.id, await cardOptions(role.api, card.id, { title: renamed }));
    expect(rename.ok(), await rename.text()).toBeTruthy();
    await expect.poll(() => role.page.evaluate(id => window.zeichnungen.getLayers().find(l => l.options.esasLink?.lid === id)?.infoData?.label, lid), { timeout: 40000 }).toBe(renamed);
    const after = await role.page.evaluate(id => {
      const l = window.zeichnungen.getLayers().find(l => l.options.esasLink?.lid === id);
      return [l.options.icon.options.iconUrl, l.options.rotationAngle];
    }, lid);
    expect(after).toEqual(before);
  } finally { await role.close(); }
});
