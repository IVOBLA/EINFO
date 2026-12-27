// Vorgaben 27.12.2026, Bedienung über die Oberfläche (API nur zum Lesen):
//  1. Abschnitte und freie Bereiche in der ESAS-Karte als Fläche zeichnen, ändern, entfernen – gleicher Stand in der Lagekarte.
//  2. Meldung verwerfen: LtStb selbst oder Meldestelle nach Papierentscheidung; danach vollständig gesperrt und gekennzeichnet.
import { test, expect } from "@playwright/test";
import crypto from "node:crypto";
import { asRole, createProtocolUI, listProtocols, protocolOptions, uniq } from "../support/helpers.mjs";

const LAGEKARTE = "/api/assetproxy/de/?target=https%3A%2F%2Fwww.lagekarte.info";
const links = async (api) => (await api.get("/api/lagekarte/links")).json();
// „pageerror: Event“: Google Places lässt sich im gesperrten Netz nicht laden (Anlegedialog), gehört nicht hierher.
const echteProbleme = (s) => s.problems.filter((p) => !/favicon|ERR_|net::|^pageerror: Event$/.test(p));

test.beforeEach(async ({ browser }) => {
  const lt = await asRole(browser, "LTSTB");
  try {
    const status = await lt.api.get("/api/operational/status");
    if ((await status.json()).active === true) return;
    const r = await lt.api.post("/api/protocol/stab/hochfahren", { headers: { "X-EINFO-Operational-Scope": status.headers()["x-einfo-operational-scope"],
      "X-EINFO-Lifecycle-Request": crypto.randomUUID() }, data: { einsatztitel: uniq("Flächen und Verwerfen"), dienststelle: "Teststab", exercise: true } });
    expect(r.ok(), await r.text()).toBe(true);
  } finally { await lt.close(); }
});

async function neueKachel(page, title, kind) {
  await page.goto("/");
  await page.getByTitle("Einsatz anlegen").click();
  const form = page.locator("form", { hasText: "Einsatzkachel anlegen" });
  await form.getByLabel("Kachelart").selectOption(kind);
  await form.getByRole("textbox", { name: /^Bezeichnung/ }).fill(title);
  await form.getByRole("button", { name: "Anlegen", exact: true }).click();
  await expect(form).toBeHidden({ timeout: 15000 });
}
async function oeffneKarte(page, title) {
  const kachel = page.locator("li", { hasText: title }).first();
  await kachel.hover(); // klappt die Kachel auf
  await page.waitForTimeout(600);
  await kachel.getByRole("button", { name: "Karte", exact: true }).click();
  await expect(page.getByTestId("map-area-controls").getByRole("button").first()).toBeEnabled({ timeout: 30000 });
}
async function klicke(page, punkte) {
  const box = await page.locator(".maplibregl-canvas").boundingBox();
  for (const [i, [x, y]] of punkte.entries()) {
    await page.mouse.move(box.x + box.width * x, box.y + box.height * y, { steps: 4 });
    if (i === punkte.length - 1) await page.mouse.dblclick(box.x + box.width * x, box.y + box.height * y);
    else await page.mouse.click(box.x + box.width * x, box.y + box.height * y);
    await page.waitForTimeout(350); // sonst zählen zwei Klicks als Doppelklick
  }
}
async function ziehe(page, von, nach) {
  const box = await page.locator(".maplibregl-canvas").boundingBox();
  await page.waitForTimeout(500);
  await page.mouse.move(box.x + box.width * von[0], box.y + box.height * von[1]);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * nach[0], box.y + box.height * nach[1], { steps: 8 });
  await page.mouse.up();
}
const flaechen = (page, lid) => page.evaluate((id) => window.zeichnungen.getLayers().filter((l) => l.options?.esasLink?.lid === id)
  .map((l) => ({ label: l.infoData?.label, color: l.options.color, ring: l.toGeoJSON().geometry.coordinates[0] })), lid);

for (const [kind, name] of [["section", "Abschnitt"], ["area", "Freier Bereich"]]) {
  test(`${name} in der ESAS-Karte als Fläche zeichnen, ändern und entfernen @prio1`, async ({ browser }, testInfo) => {
    test.setTimeout(180_000);
    const s2 = await asRole(browser, "S2"), lage = await asRole(browser, "LTSTB");
    try {
      const { page, api } = s2, title = uniq(name);
      await neueKachel(page, title, kind);
      await oeffneKarte(page, title);
      const leiste = page.getByTestId("map-area-controls");
      await leiste.getByRole("button", { name: "Fläche zeichnen" }).click();
      await leiste.getByRole("button", { name: "Fläche speichern" }).click();
      await expect(leiste.getByRole("status")).toContainText("Noch keine fertige Fläche");
      // Angefangene Zeichnung: Schließen fragt nach, die Karte bleibt offen (der Test lehnt ab)
      const karte = await page.locator(".maplibregl-canvas").boundingBox();
      await page.mouse.click(karte.x + karte.width * 0.4, karte.y + karte.height * 0.4);
      await page.getByRole("button", { name: "Schließen", exact: true }).click();
      expect(s2.problems.filter((p) => /noch nicht gespeichert/.test(p))).toHaveLength(1);
      s2.problems.length = 0;
      await leiste.getByRole("button", { name: "Abbrechen" }).click();
      await leiste.getByRole("button", { name: "Fläche zeichnen" }).click();
      await klicke(page, [[0.3, 0.3], [0.7, 0.3], [0.7, 0.7], [0.3, 0.7]]);
      await leiste.getByRole("button", { name: "Fläche speichern" }).click();
      await expect(leiste.getByRole("status")).toContainText("Fläche gespeichert");
      await expect(page.locator(".esas-area-label", { hasText: title })).toBeVisible();
      await page.screenshot({ path: testInfo.outputPath("esas-karte.png") });

      let link = (await links(api)).links.find((l) => l.title === title);
      expect(link).toMatchObject({ cardKind: kind, mapRevision: 1, geometry: { type: "Polygon" } });
      expect(link.geometry.coordinates[0]).toHaveLength(5);

      // Dieselbe Fläche erscheint in der Lagekarte eines anderen Arbeitsplatzes.
      await lage.page.goto(LAGEKARTE);
      await lage.page.waitForFunction(() => window.__esasLinkState?.().ready, null, { timeout: 30000 });
      const willkommen = lage.page.locator("#customModal.show", { hasText: "Willkommen" });
      if (await willkommen.isVisible().catch(() => false)) await willkommen.getByRole("button", { name: "Abbrechen" }).click();
      await expect.poll(async () => (await flaechen(lage.page, link.lid)).map((f) => f.label), { timeout: 40000 }).toEqual([title]);

      // Eckpunkt ziehen
      await leiste.getByRole("button", { name: "Fläche bearbeiten" }).click();
      await ziehe(page, [0.7, 0.7], [0.8, 0.8]);
      await leiste.getByRole("button", { name: "Fläche speichern" }).click();
      await expect(leiste.getByRole("button", { name: "Fläche bearbeiten" })).toBeVisible();
      const vorher = JSON.stringify(link.geometry);
      link = (await links(api)).links.find((l) => l.title === title);
      expect(link.mapRevision).toBe(2);
      expect(JSON.stringify(link.geometry)).not.toBe(vorher);
      await expect.poll(async () => (await flaechen(lage.page, link.lid))[0]?.ring.flat().map((v) => v.toFixed(5)), { timeout: 40000 })
        .toEqual(link.geometry.coordinates[0].flat().map((v) => v.toFixed(5)));

      // Entfernen: Kachel bleibt, Fläche verschwindet überall
      await leiste.getByRole("button", { name: "Fläche entfernen" }).click();
      await expect(leiste.getByRole("status")).toContainText("Fläche entfernt");
      await expect(page.locator(".esas-area-label", { hasText: title })).toHaveCount(0);
      await expect.poll(async () => (await flaechen(lage.page, link.lid)).length, { timeout: 40000 }).toBe(0);
      await expect.poll(() => lage.page.evaluate((t) => window.zeichnungen.getLayers().filter((l) => l.infoData?.label === t).length, title)).toBe(0);
      await page.getByRole("button", { name: "Schließen", exact: true }).click();
      await expect(page.locator("li", { hasText: title }).first()).toBeVisible();
      expect(echteProbleme(s2)).toEqual([]);
    } finally { await Promise.allSettled([s2.close(), lage.close()]); }
  });
}

test("Zwei Arbeitsplätze ändern dieselbe Fläche: Konflikt statt stillem Überschreiben @prio1", async ({ browser }) => {
  test.setTimeout(120_000);
  const a = await asRole(browser, "S2"), b = await asRole(browser, "S2");
  try {
    const title = uniq("Konflikt"), leiste = (s) => s.page.getByTestId("map-area-controls");
    const knopf = (s, name) => leiste(s).getByRole("button", { name }).click();
    const stand = async () => (await links(a.api)).links.find((l) => l.title === title);
    await neueKachel(a.page, title, "section");
    await oeffneKarte(a.page, title);
    await knopf(a, "Fläche zeichnen");
    await klicke(a.page, [[0.3, 0.3], [0.7, 0.3], [0.7, 0.7], [0.3, 0.7]]);
    await knopf(a, "Fläche speichern");
    await expect(leiste(a).getByRole("status")).toContainText("Fläche gespeichert");

    // A beginnt zu bearbeiten, B ändert und speichert zuerst
    await knopf(a, "Fläche bearbeiten");
    await b.page.goto("/");
    await oeffneKarte(b.page, title);
    await knopf(b, "Fläche bearbeiten");
    await ziehe(b.page, [0.7, 0.7], [0.65, 0.65]); // gleiche Ansicht: höchste Zoomstufe, Fläche mittig
    await knopf(b, "Fläche speichern");
    await expect(leiste(b).getByRole("status")).toContainText("Fläche gespeichert");
    const vonB = await stand();
    expect(vonB.mapRevision).toBe(2);
    await a.page.waitForTimeout(2500); // Abgleich im Hintergrund bei A abwarten

    await ziehe(a.page, [0.7, 0.7], [0.8, 0.8]);
    await knopf(a, "Fläche speichern");
    await expect(leiste(a).getByRole("status")).toContainText("Der aktuelle Stand ist geladen");
    expect(await stand()).toEqual(vonB); // nichts überschrieben
    await knopf(a, "Fläche speichern"); // ausdrücklich übernehmen
    await expect(leiste(a).getByRole("status")).toContainText("Fläche gespeichert");
    expect((await stand()).mapRevision).toBe(3);
  } finally { await Promise.allSettled([a.close(), b.close()]); }
});

test("Meldung verwerfen: LtStb selbst, Meldestelle nach Papierentscheidung, danach gesperrt @prio1", async ({ browser }, testInfo) => {
  test.setTimeout(180_000);
  const ms = await asRole(browser, "MS"), lt = await asRole(browser, "LTSTB"), s2 = await asRole(browser, "S2");
  const meldung = async (nr) => (await listProtocols(ms.api)).find((x) => x.nr === nr);
  const verwirf = async (page, nr, grund, { ungespeichert = "" } = {}) => {
    await page.goto(`/#/protokoll/edit/${nr}`);
    if (ungespeichert) await page.locator('input[name="m_massnahme_1"]').fill(ungespeichert);
    await page.getByRole("button", { name: "Verwerfen", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Grund (optional)").fill(grund);
    const text = await dialog.innerText();
    await dialog.getByRole("button", { name: "Meldung verwerfen" }).click();
    await expect(page.getByTestId("discarded-banner")).toContainText(grund);
    return text;
  };
  try {
    const anlegen = async (information) => {
      await createProtocolUI(ms.page, { richtung: "ein", anvon: "Polizei", information, ergehtAn: ["S2"] });
      let nr;
      await expect.poll(async () => (nr = (await listProtocols(ms.api)).find((x) => x.information.includes(information))?.nr) ?? 0).toBeGreaterThan(0);
      await ms.page.goto("/#/protokoll");
      return nr;
    };
    const textLt = uniq("Verworfen-LtStb"), textMs = uniq("Verworfen-Papier");
    const nrLt = await anlegen(textLt), nrMs = await anlegen(textMs);

    // Andere Stabsstelle: keine Schaltfläche, Server lehnt ab
    await s2.page.goto(`/#/protokoll/edit/${nrLt}`);
    await expect(s2.page.locator('input[name="datum"]')).toBeVisible({ timeout: 15000 });
    await expect(s2.page.getByRole("button", { name: "Verwerfen", exact: true })).toHaveCount(0);
    expect((await s2.api.post(`/api/protocol/${nrLt}/discard`, await protocolOptions(s2.api, nrLt, { paperDecision: true }))).status()).toBe(403);
    await s2.page.goto("/#/protokoll");

    // LtStb verwirft selbst
    expect(await verwirf(lt.page, nrLt, "doppelt erfasst", { ungespeichert: "nicht gespeichert" })).not.toContain("am Ausdruck");
    await expect(lt.page.getByRole("button", { name: "Speichern", exact: true })).toBeDisabled();
    await expect(lt.page.locator('input[name="m_massnahme_1"]')).toBeDisabled();
    await expect(lt.page.locator('input[name="m_massnahme_1"]')).toHaveValue(""); // zeigt den gespeicherten Stand
    await lt.page.screenshot({ path: testInfo.outputPath("verworfen.png") });
    expect((await meldung(nrLt)).discarded).toMatchObject({ byRole: "LTSTB", paper: false, reason: "doppelt erfasst" });

    // Meldestelle trägt die Entscheidung vom Ausdruck nach
    expect(await verwirf(ms.page, nrMs, "Entscheidung am Ausdruck")).toContain("am Ausdruck verworfen");
    await expect(ms.page.getByRole("button", { name: "Erledigt", exact: true })).toBeDisabled();
    await expect(ms.page.getByRole("button", { name: "Drucken (1 Kopie)" })).toBeEnabled();
    expect((await meldung(nrMs)).discarded).toMatchObject({ byRole: "MS", paper: true });

    // Vollständig gesperrt, auch direkt an der Schnittstelle
    for (const [method, url, data] of [["put", "", { anmerkungen: "geändert" }], ["post", "/finalize", {}], ["post", "/discard", { paperDecision: true }]]) {
      const r = await ms.api[method](`/api/protocol/${nrMs}${url}`, await protocolOptions(ms.api, nrMs, data));
      expect(r.status(), url).toBe(409);
      expect((await r.json()).error).toBe("DISCARDED");
    }
    // Übersicht: nicht unter „Offen“, unter „Alle“ gekennzeichnet
    await s2.page.reload();
    await s2.page.getByRole("button", { name: "Offen", exact: true }).click();
    await expect(s2.page.getByRole("row", { name: textLt })).toHaveCount(0);
    await s2.page.getByRole("button", { name: "Alle", exact: true }).click();
    const zeile = s2.page.locator("tr", { hasText: textLt });
    await expect(zeile.getByText("VERWORFEN", { exact: true })).toBeVisible();
    await s2.page.screenshot({ path: testInfo.outputPath("uebersicht.png") });
    expect((await meldung(nrLt)).information).toContain(textLt);
    for (const s of [ms, lt, s2]) expect(echteProbleme(s)).toEqual([]);
  } finally { await Promise.allSettled([ms.close(), lt.close(), s2.close()]); }
});
