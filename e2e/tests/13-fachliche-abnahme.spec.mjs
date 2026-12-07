// Fachliche Abnahme (Offene Punkte §4, §10, §11.1): Bearbeitungssperren zwischen Stabsstellen,
// Bestätigung ausschließlich durch LtStb (SKKM/E-31), Rechteentzug durch Admin und
// serverseitige Autorisierung ohne vom Client behauptete Identität.
// Alle Prüfungen laufen gegen den isolierten lokalen Testserver (keine Fremdsysteme).
import { test, expect, request } from "@playwright/test";
import crypto from "node:crypto";
import { asRole, BASE_URL, createProtocolApi, listProtocols, protocolOptions, uniq } from "../support/helpers.mjs";
import { user } from "../support/credentials.mjs";

const lokal = !(process.env.E2E_BASE_URL || process.env.E2E_DATA_DIR || process.env.E2E_REUSE === "1" || process.env.E2E_NO_SERVER === "1");
// Technische Details, die nie an Anwender gehen dürfen (Pfade, Stacktraces, SQL, Treiberfehler).
const INTERN = /(\/home\/|\/srv\/|\/opt\/|node_modules|\bat \S+ \(|\bSELECT\b|\bINSERT\b|\bUPDATE public\.|\bpg_|ECONN|stack)/i;

// Vorherige Specs (z. B. 12) beenden den Einsatz. Fachliche Abläufe brauchen einen laufenden Stab:
// bei Bedarf durch den LtStb über den regulären Lebenszyklus starten.
async function sicherstelleLaufendenStab(browser) {
  const lt = await asRole(browser, "LTSTB");
  try {
    const status = await lt.api.get("/api/operational/status");
    expect(status.ok(), await status.text()).toBe(true);
    if ((await status.json()).active === true) return;
    const r = await lt.api.post("/api/protocol/stab/hochfahren", { headers: { "X-EINFO-Operational-Scope": status.headers()["x-einfo-operational-scope"],
      "X-EINFO-Lifecycle-Request": crypto.randomUUID() }, data: { einsatztitel: uniq("Fachliche Abnahme"), dienststelle: "Teststab", exercise: true } });
    expect(r.ok(), await r.text()).toBe(true);
  } finally { await lt.close(); }
}
test.beforeEach(async ({ browser }) => { if (lokal) await sicherstelleLaufendenStab(browser); });

const put = async (api, nr, data) => api.put("/api/protocol/" + nr, await protocolOptions(api, nr, data));
const entry = async (api, nr) => (await listProtocols(api)).find((x) => Number(x.nr) === Number(nr));
async function body(response) {
  const text = await response.text();
  expect(text, "interne Fehlerdetails in der Antwort").not.toMatch(INTERN);
  try { return JSON.parse(text); } catch { return { text }; }
}

test("Bearbeitungssperre und LtStb-Bestätigung zwischen Stabsstellen @prio1", async ({ browser }) => {
  test.skip(!lokal, "Sperren/Abmeldungen nur auf frischem lokalem Testserver");
  const ms = await asRole(browser, "MS");
  const lt = await asRole(browser, "LTSTB");
  const s1 = await asRole(browser, "S1");
  const s3 = await asRole(browser, "S3");
  try {
    // Ausgehende Meldung an eine externe Stelle: bestätigungspflichtig durch LtStb.
    const created = await createProtocolApi(ms.api, { richtung: "aus", anvon: "Stab", ergehtAn: [], ergehtAnText: "Bezirkshauptmannschaft",
      infoTyp: "Auftrag", information: uniq("Sperre-Bestaetigung") });
    expect(created.ok, JSON.stringify(created)).toBe(true);
    const nr = created.nr;

    // 1) Nur LtStb/LtStbStv dürfen bestätigen; S3 nur, solange keine LtStb-Rolle angemeldet ist.
    let r = await put(s1.api, nr, { otherRecipientConfirmation: { confirmed: true, by: "Gefälscht", byRole: "LTSTB" } });
    expect(r.status(), "S1 darf nicht als LtStb bestätigen").toBe(403);
    expect((await body(r)).error).toBe("CONFIRM_NOT_ALLOWED");
    await lt.api.get("/api/user/me"); // LtStb ist aktiv online
    r = await put(s3.api, nr, { otherRecipientConfirmation: { confirmed: true } });
    expect(r.status(), "S3 bestätigt nur ohne anwesenden LtStb").toBe(403);
    expect((await entry(ms.api, nr)).otherRecipientConfirmation?.confirmed ?? false).toBe(false);

    // 2) LtStb bestätigt. Identität kommt aus der Sitzung, nie aus dem Request-Body.
    r = await put(lt.api, nr, { otherRecipientConfirmation: { confirmed: true, by: "Gefälscht", byRole: "S6" } });
    expect(r.ok(), await r.text()).toBe(true);
    const confirmed = (await entry(ms.api, nr)).otherRecipientConfirmation;
    expect(confirmed).toMatchObject({ confirmed: true, by: user("LTSTB").displayName, byRole: "LTSTB" });

    // 3) Die Bearbeitung des LtStb hält eine Sperre: andere Stellen bekommen 423 mit Namen, keine stille Überschreibung.
    r = await put(s1.api, nr, { anmerkungen: "S1 parallel" });
    expect(r.status(), "parallele Bearbeitung muss gesperrt sein").toBe(423);
    expect((await body(r)).lockedBy).toBe(user("LTSTB").displayName);
    r = await s1.api.post("/api/protocol/" + nr + "/lock", await protocolOptions(s1.api, nr, {}));
    expect(r.status(), "fremde Sperre darf nicht übernommen werden").toBe(423);
    r = await s1.api.delete("/api/protocol/" + nr + "/lock", await protocolOptions(s1.api, nr, {}));
    expect(r.status(), "fremde Sperre darf nicht freigegeben werden").toBe(423);

    // Oberfläche: S1 sieht, wer gerade bearbeitet.
    await s1.page.goto("/#/protokoll/edit/" + nr);
    await expect(s1.page.getByText(`Gerade in Bearbeitung durch ${user("LTSTB").displayName}`).first()).toBeVisible({ timeout: 20_000 });

    // 4) Abmeldung des LtStb gibt seine Sperre frei (Sitzungsende → releaseForActors, ggf. mit Retry).
    await lt.close();
    const lockS1 = async () => s1.api.post("/api/protocol/" + nr + "/lock", await protocolOptions(s1.api, nr, {}));
    await expect.poll(async () => (await lockS1()).status(),
      { timeout: 45_000, message: "Sperre nach Abmeldung nicht freigegeben" }).toBe(200);
    expect((await s1.api.delete("/api/protocol/" + nr + "/lock", await protocolOptions(s1.api, nr, {}))).ok()).toBe(true);

    // 5) Eine LtStb-Bestätigung schützt die Meldung: andere Rollen können sie weder ändern noch zurücknehmen.
    r = await put(s1.api, nr, { anmerkungen: "S1 nach Bestätigung" });
    expect(r.status(), "bestätigte Meldung für S1 schreibgeschützt").toBe(403);
    expect((await body(r)).error).toBe("CONFIRM_LOCKED");
    await s1.api.delete("/api/protocol/" + nr + "/lock", await protocolOptions(s1.api, nr, {}));
    r = await put(ms.api, nr, { otherRecipientConfirmation: { confirmed: false } });
    expect(r.status(), "Rücknahme einer LtStb-Bestätigung durch MS").toBe(403);
    expect((await body(r)).error).toBe("CONFIRM_LOCKED");
    await ms.api.delete("/api/protocol/" + nr + "/lock", await protocolOptions(ms.api, nr, {}));
    const final = await entry(ms.api, nr);
    expect(final.otherRecipientConfirmation).toMatchObject({ confirmed: true, byRole: "LTSTB" });
    expect(final.anmerkungen ?? "").toBe("");
    // Die Meldestelle kann die bestätigte Meldung trotzdem abschließen (fachlicher Abschluss).
    r = await ms.api.post("/api/protocol/" + nr + "/finalize", await protocolOptions(ms.api, nr, {}));
    expect(r.ok(), await r.text()).toBe(true);
    expect([ms, s1, s3].flatMap((s) => s.problems)).toEqual([]);
  } finally {
    await Promise.allSettled([ms.close(), lt.close(), s1.close(), s3.close()]);
  }
});

test("Rechteentzug durch Admin wirkt sofort auf Sitzung und Sperren @prio1", async ({ browser }) => {
  test.skip(!lokal, "Benutzeränderungen nur auf frischem lokalem Testserver");
  const admin = await asRole(browser, "ADMIN");
  const ms = await asRole(browser, "MS");
  const username = "e2e_entzug_" + Date.now().toString(36), password = "e2e-Entzug-1";
  let temp, userId;
  try {
    let r = await admin.api.post("/api/user/users", { data: { username, password, displayName: "E2E Entzug", role: "S4" } });
    expect(r.ok(), await r.text()).toBe(true);
    userId = (await r.json()).user.id;
    temp = await request.newContext({ baseURL: BASE_URL });
    expect((await temp.post("/api/user/login", { data: { username, password } })).ok()).toBe(true);

    const created = await createProtocolApi(ms.api, { information: uniq("Rechteentzug") });
    expect(created.ok, JSON.stringify(created)).toBe(true);
    r = await put(temp, created.nr, { anmerkungen: "S4 bearbeitet" });
    expect(r.ok(), await r.text()).toBe(true); // S4 hält jetzt die Bearbeitungssperre
    expect((await put(ms.api, created.nr, { anmerkungen: "MS" })).status()).toBe(423);

    // Rolle entziehen: bestehende Sitzung ist sofort ungültig, die Sperre wird freigegeben.
    r = await admin.api.patch("/api/user/users/" + userId, { data: { role: "Mitarbeiter", roles: ["Mitarbeiter"] } });
    expect(r.ok(), await r.text()).toBe(true);
    expect((await temp.get("/api/user/me")).status(), "alte Sitzung nach Rollenänderung").toBe(401);
    expect((await put(temp, created.nr, { anmerkungen: "nach Entzug" }).catch(() => ({ status: () => 401 }))).status()).toBe(401);
    await expect.poll(async () => (await put(ms.api, created.nr, { anmerkungen: "MS nach Entzug" })).status(),
      { timeout: 45_000, message: "Sperre nach Rechteentzug nicht freigegeben" }).toBe(200);

    // Neu angemeldet gilt nur noch das Leserecht.
    expect((await temp.post("/api/user/login", { data: { username, password } })).ok()).toBe(true);
    r = await put(temp, created.nr, { anmerkungen: "nur lesen" });
    expect(r.status(), "Mitarbeiter darf Meldungen nicht ändern").toBe(403);
    expect((await entry(ms.api, created.nr)).anmerkungen).toBe("MS nach Entzug");

    // Löschen beendet die Sitzung und verhindert die Anmeldung.
    expect((await admin.api.delete("/api/user/users/" + userId)).ok()).toBe(true);
    userId = null;
    expect((await temp.get("/api/protocol")).status()).toBe(401);
    expect((await temp.post("/api/user/login", { data: { username, password } })).status()).toBe(401);
  } finally {
    if (userId) await admin.api.delete("/api/user/users/" + userId).catch(() => {});
    await temp?.dispose();
    await Promise.allSettled([admin.close(), ms.close()]);
  }
});

test("Serverseitige Autorisierung und sichere Fehlerausgaben @prio1", async ({ browser }) => {
  const anon = await request.newContext({ baseURL: BASE_URL });
  const s2 = await asRole(browser, "S2");
  const ms = await asRole(browser, "MS");
  const viewer = await asRole(browser, "VIEWER");
  try {
    const mail = { to: "test@example.invalid", subject: "E2E", text: "kein Versand", from: "chef@example.invalid", headers: { "X-Test": "1" } };
    // System-Mail-Relay nur für Admin (Sicherheitsbefund 05.12.2026).
    expect((await anon.post("/api/mail/send", { data: mail })).status()).toBe(401);
    for (const s of [s2, ms, viewer]) {
      const r = await s.api.post("/api/mail/send", { data: mail });
      expect(r.status(), s.key + " darf das System-Mail-Relay nicht nutzen").toBe(403);
      await body(r);
    }
    // Vom Client behauptete Rollen/Identitäten werden ignoriert.
    const spoof = { "x-role": "Admin", "x-user-role": "Admin", "x-einfo-role": "Admin", "x-user": "e2e_admin" };
    expect((await s2.api.get("/api/user/users", { headers: spoof })).status()).toBe(403);
    expect((await anon.get("/api/protocol", { headers: spoof })).status()).toBe(401);
    expect((await anon.get("/api/protocol", { headers: { "x-einfo-service-token": "geraten" } })).status()).toBe(401);
    // Nur-Lesen-Rolle kann keine Meldung anlegen, auch nicht über den Aufgabenboard-Weg.
    const r = await createProtocolApi(viewer.api, { information: uniq("Viewer"), headers: { "x-protocol-task-override": "1" } });
    expect(r.status, "Nur-Lesen darf keine Meldung anlegen").toBe(403);
    expect((await listProtocols(ms.api)).some((x) => x.information === r.body.information)).toBe(false);

    // Fehlerfälle liefern verständliche Codes ohne Pfade, SQL oder Stacktraces.
    let res = await ms.api.get("/api/protocol/987654321");
    expect([404, 400]).toContain(res.status());
    await body(res);
    res = await ms.api.fetch("/api/protocol", { method: "POST", headers: { "content-type": "application/json" }, data: "{kaputt" });
    expect(res.status()).toBeGreaterThanOrEqual(400);
    expect(res.status()).toBeLessThan(500);
    await body(res);
    res = await ms.api.put("/api/protocol/1", { data: { information: "ohne Scope und Revision" } });
    expect(res.status()).toBeGreaterThanOrEqual(400);
    expect(res.status()).toBeLessThan(500);
    await body(res);
    res = await s2.api.get("/api/files/download?path=" + encodeURIComponent("../../conf/backup.json"));
    expect([400, 403, 404]).toContain(res.status());
    await body(res);
    expect([s2, ms, viewer].flatMap((s) => s.problems)).toEqual([]);
  } finally {
    await anon.dispose();
    await Promise.allSettled([s2.close(), ms.close(), viewer.close()]);
  }
});

test("Operative Sicherung läuft im Stabsbetrieb und enthält ETB und Geschäftsbuch (CSV/Excel) @prio1", async ({ browser }) => {
  test.skip(!lokal || process.env.E2E_CI_CONTACTS_DB !== "1", "Echter pg_dump nur auf isolierter Test-Datenbank");
  test.setTimeout(240_000);
  const admin = await asRole(browser, "ADMIN");
  const lt = await asRole(browser, "LTSTB");
  const ms = await asRole(browser, "MS");
  const base = "/api/admin/backup/database";
  const json = async (r) => { expect(r.ok(), r.status() + ": " + (await r.text())).toBe(true); return r.json(); };
  try {
    expect((await (await lt.api.get("/api/operational/status")).json()).active, "Stab aktiv").toBe(true);
    const info = uniq("Sicherungsmeldung");
    const created = await createProtocolApi(ms.api, { information: info });
    expect(created.ok, JSON.stringify(created)).toBe(true);

    // Config wartet weiterhin auf einen ruhigen Stab, Core nicht.
    const deferred = await admin.api.post(base + "/jobs", { data: { target: "config" } });
    expect(deferred.status(), "Config-Sicherung im Stabsbetrieb").toBe(409);
    const { job } = await json(await admin.api.post(base + "/jobs", { data: { target: "core" } }));
    let done;
    await expect.poll(async () => { done = (await json(await admin.api.get(base + "/jobs"))).jobs.find((j) => j.id === job.id); return done?.status; },
      { timeout: 180_000, message: "Core-Sicherung im Stabsbetrieb" }).not.toBe("running");
    expect(done.status, JSON.stringify(done)).toBe("completed");
    expect(done.manifest.bytes).toBeGreaterThan(0);
    expect(done.journals?.status, "Journale zur Sicherung").toBe("completed");
    expect(done.journals.files.map((f) => f.name)).toEqual(["Einsatztagebuch.csv", "Einsatztagebuch.xlsx", "Geschaeftsbuch.csv", "Geschaeftsbuch.xlsx"]);

    const file = async (name) => { const r = await admin.api.get(base + "/jobs/" + job.id + "/journals/" + name); expect(r.ok(), name).toBe(true); return r.body(); };
    const gz = (await file("Geschaeftsbuch.csv")).toString("utf8");
    expect(gz, "Geschäftsbuch enthält die aktuelle Meldung").toContain(info);
    const etb = (await file("Einsatztagebuch.csv")).toString("utf8");
    expect(etb.split(/\r?\n/)[0], "S3-Exportspalten").toContain("INFORMATION");
    for (const name of ["Einsatztagebuch.xlsx", "Geschaeftsbuch.xlsx"]) expect((await file(name)).subarray(0, 2).toString("latin1"), name).toBe("PK");
    // Nur feste Dateinamen, keine Pfade.
    expect((await admin.api.get(base + "/jobs/" + job.id + "/journals/" + encodeURIComponent("../job.json"))).status()).toBe(404);
    expect((await ms.api.get(base + "/jobs/" + job.id + "/journals/Geschaeftsbuch.csv")).status(), "nur Admin").toBe(403);

    // Eine Zeile pro Sicherung in der Admin-Oberfläche; lokales Löschen auch im Stabsbetrieb.
    await admin.page.goto("/user-admin");
    await admin.page.getByRole("button", { name: "Sicherung & Wartung" }).click();
    await admin.page.getByRole("button",{name:"Alle aufklappen"}).click(); // Abschnitte sind standardmäßig eingeklappt
    await expect(admin.page.getByLabel("Art der manuellen Sicherung").locator("option")).toHaveText([
      "Operatives Paket – Core und Dateien","Config – Einstellungen","Vollpaket – einschließlich Geo",
    ]);
    const setup = admin.page.locator("#backup-external-setup");
    const steps = setup.getByRole("listitem");
    await expect(steps.getByRole("heading")).toHaveText([
      "1. Sicherungsziel konfigurieren","2. Zugangsschlüssel erstellen","3. Identität des Zielservers prüfen",
      "4. Zusätzliche Dateiverschlüsselung","5. Verbindung testen","6. Automatische externe Sicherung aktivieren",
    ]);
    await expect(setup.getByLabel("Pfad zum privaten SSH-Schlüssel")).toBeHidden();
    const gpg=setup.getByRole("checkbox",{name:"Externe Sicherungsdateien mit GPG verschlüsseln"});
    await expect(gpg).toBeChecked();
    await gpg.uncheck();
    await expect(setup.getByLabel("Öffentlicher GPG-Schlüssel (.asc)")).toHaveCount(0);
    await expect(setup.getByText("Die Sicherungsdateien liegen am externen Ziel unverschlüsselt.",{exact:false})).toBeVisible();
    await gpg.check();
    const row = admin.page.locator('tr[data-job-id="' + job.id + '"]');
    await expect(row, "eine Tabellenzeile je Sicherung").toHaveCount(1, { timeout: 30_000 });
    await expect(row.getByRole("link", { name: "Download" })).toBeVisible();
    await admin.page.getByLabel("Sicherungsart",{exact:true}).selectOption("config");
    await expect(row).toHaveCount(0);
    await admin.page.getByLabel("Sicherungsart",{exact:true}).selectOption("core");
    await expect(row).toHaveCount(1);
    await row.getByRole("button",{name:"Rücksichern"}).click();
    await expect(admin.page.getByText("Lokale Sicherung ausgewählt",{exact:false})).toBeVisible();
    const restoreButton=admin.page.getByRole("button",{name:"Gesamte DB rücksichern"});
    if(await restoreButton.count())await expect(restoreButton).toBeDisabled();
    const targetUrl="**/api/admin/backup/database/restore-target";
    await admin.page.route(targetUrl,route=>route.fulfill({status:503,json:{ok:false}}));
    await admin.page.reload();
    await admin.page.getByRole("button",{name:"Sicherung & Wartung"}).click();
    await admin.page.getByRole("button",{name:"Alle aufklappen"}).click();
    const restoreDetails=admin.page.locator("#backup-restore");
    if((await restoreDetails.getAttribute("open"))===null)await restoreDetails.locator("summary").click();
    await expect(admin.page.getByText("Die Statusabfrage ist vorübergehend nicht verfügbar (HTTP 503).",{exact:false})).toBeVisible();
    await admin.page.unroute(targetUrl);
    const statusResponse=admin.page.waitForResponse(response=>response.url().endsWith("/database/restore-target")&&response.ok());
    await admin.page.getByRole("button",{name:"Restore-Status erneut prüfen"}).click();
    await statusResponse;
    await expect(admin.page.getByText("Die Statusabfrage ist vorübergehend nicht verfügbar (HTTP 503).",{exact:false})).toHaveCount(0);


    await expect(row.getByRole("button", { name: "Intern löschen" })).toBeEnabled();
    expect((await ms.api.delete(base + "/jobs/" + job.id)).status(), "Löschen nur Admin").toBe(403);
    expect((await admin.api.delete(base + "/jobs/" + job.id + "?scope=alles")).status(), "unbekannter Bereich").toBe(400);
    // Bestätigungsdialog bewusst annehmen (Helfer würde unerwartete Dialoge ablehnen).
    await admin.page.evaluate(() => { window.confirm = () => true; });
    await row.getByRole("button", { name: "Intern löschen" }).click();
    await expect(row, "Zeile nach Löschen entfernt").toHaveCount(0, { timeout: 30_000 });
    expect((await json(await admin.api.get(base + "/jobs"))).jobs.some((j) => j.id === job.id)).toBe(false);
    expect((await admin.api.get(base + "/jobs/" + job.id + "/download")).ok(), "Download nach Löschen").toBe(false);
  } finally {
    await Promise.allSettled([admin.close(), lt.close(), ms.close()]);
  }
});

test("Anzeige-Bildschirm bleibt ohne Eingabe angemeldet, Stabsplatz wird nach Inaktivität abgemeldet @prio1", async ({ browser }) => {
  test.skip(!lokal, "Rollenänderungen nur auf frischem lokalem Testserver");
  test.setTimeout(120_000);
  const admin = await asRole(browser, "ADMIN");
  const username = "e2e_anzeige_" + Date.now().toString(36), password = "e2e-Anzeige-1";
  let original, userId, display, s2;
  const ok = async (r) => { expect(r.ok(), r.status() + ": " + (await r.text())).toBe(true); return r.json(); };
  try {
    original = (await ok(await admin.api.get("/api/user/roles"))).roles;
    const anzeige = { id: "Anzeige", label: "Anzeige-Bildschirm", passiveDisplay: true,
      apps: { einsatzboard: "view", aufgabenboard: "view", protokoll: "view" } };
    // Server erzwingt: nur reine Leserollen, keine Stabsrolle.
    let r = await admin.api.put("/api/user/roles", { data: { roles: [...original, { ...anzeige, apps: { ...anzeige.apps, protokoll: "edit" } }] } });
    expect(r.status(), "Anzeige-Rolle mit Schreibrecht").toBe(400);
    r = await admin.api.put("/api/user/roles", { data: { roles: original.map((x) => /^LtStb$/i.test(x.id) ? { ...x, passiveDisplay: true } : x) } });
    expect(r.status(), "Stabsrolle als Anzeige").toBe(400);
    const saved = (await ok(await admin.api.put("/api/user/roles", { data: { roles: [...original, anzeige] } }))).roles;
    expect(saved.find((x) => x.id === "Anzeige")?.passiveDisplay).toBe(true);
    userId = (await ok(await admin.api.post("/api/user/users", { data: { username, password, displayName: "E2E Anzeige", role: "Anzeige" } }))).user.id;

    // Anzeige-Bildschirm: eigener Browser, Uhr kontrolliert.
    const context = await browser.newContext({ baseURL: BASE_URL, locale: "de-AT", timezoneId: "Europe/Vienna" });
    const origin = new URL(BASE_URL).origin;
    await context.route((url) => url.origin !== origin, (route) => route.abort());
    expect((await context.request.post("/api/user/login", { data: { username, password } })).ok()).toBe(true);
    display = { context, page: await context.newPage() };
    const me = await ok(await context.request.get("/api/user/me"));
    expect(me.session.passiveDisplay, "Server kennzeichnet Anzeige-Sitzung").toBe(true);
    s2 = await asRole(browser, "S2");
    const s2Session = (await ok(await s2.api.get("/api/user/me"))).session;
    expect(s2Session.passiveDisplay).toBe(false);
    // Grenze aus der Sitzungsrichtlinie (Fixture: 240 min) plus 5 Minuten ohne Eingabe.
    const idleMs = s2Session.idleTimeoutMs + 5 * 60_000;

    for (const page of [display.page, s2.page]) { await page.clock.install(); await page.goto("/"); }
    await display.page.waitForLoadState("networkidle").catch(() => {});
    await s2.page.waitForLoadState("networkidle").catch(() => {});
    await Promise.all([display.page.clock.fastForward(idleMs), s2.page.clock.fastForward(idleMs)]);
    await expect.poll(async () => (await s2.api.get("/api/user/me")).status(), { timeout: 20_000, message: "S2 nach Inaktivität abgemeldet" }).toBe(401);
    expect((await display.context.request.get("/api/user/me")).status(), "Anzeige-Bildschirm bleibt angemeldet").toBe(200);
    // Anzeige hat weiterhin nur Leserechte.
    const write = await createProtocolApi(display.context.request, { information: uniq("Anzeige") });
    expect(write.status, "Anzeige darf keine Meldung anlegen").toBe(403);
  } finally {
    await display?.context.close().catch(() => {});
    await s2?.context.close().catch(() => {});
    if (userId) await admin.api.delete("/api/user/users/" + userId).catch(() => {});
    if (original) await admin.api.put("/api/user/roles", { data: { roles: original } }).catch(() => {});
    await admin.close();
  }
});
