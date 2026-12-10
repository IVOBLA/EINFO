import { test, expect } from "@playwright/test";
import fs from "node:fs/promises";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { asRole, operationalOptions, cardOptions, listAufgaben, aufgabenKarte } from "../support/helpers.mjs";
import { user } from "../support/credentials.mjs";
import { BASE_URL, expectInOverview, listProtocols } from "../support/helpers.mjs";
import { VIEWPORT as SIZE, DEVICE_SCALE, BEFORE_ACTION_MS, AFTER_ACTION_MS, SPEECH_WPM, wait, stepHold, captionCues } from "./pacing.mjs";

// Start the fictitious workspace before recording (no administrator or lifecycle setup
// in the footage). This uses the same regular lifecycle entry point as functional acceptance.
test.beforeEach(async ({ browser }) => {
  const lt = await asRole(browser, "LTSTB");
  try {
    const status = await lt.api.get("/api/operational/status");
    expect(status.ok(), await status.text()).toBe(true);
    if ((await status.json()).active === true) return;
    const started = await lt.api.post("/api/protocol/stab/hochfahren", {
      headers: { "X-EINFO-Operational-Scope": status.headers()["x-einfo-operational-scope"],
        "X-EINFO-Lifecycle-Request": randomUUID() },
      data: { einsatztitel: "Videohilfe – fiktive Stabsübung", dienststelle: "Übungsstab", exercise: true },
    });
    expect(started.ok(), await started.text()).toBe(true);
  } finally { await lt.close(); }
});

function timestamp(ms) {
  const n = Math.max(0, Math.round(ms));
  return [Math.floor(n / 3600000), Math.floor(n / 60000) % 60, Math.floor(n / 1000) % 60]
    .map(x => String(x).padStart(2, "0")).join(":") + "." + String(n % 1000).padStart(3, "0");
}

const SKKM_CONTEXT = {
  "01-anmeldung": "Im SKKM unterstützt der Stab die Einsatzleitung durch klar verteilte Sachgebiete. Die Rollenanzeige hilft, die eigene Zuständigkeit zu erkennen.",
  "02-einsatzstellen": "Im SKKM bildet die laufende Lagefeststellung die Grundlage für Beurteilung und Entscheidungen. S2 hält dafür die Lageübersicht aktuell.",
  "03-abschnitte": "Im SKKM erleichtert eine klare Führungsorganisation die Koordination der eingesetzten Kräfte. S3 plant die Gliederung für die Einsatzführung; S2 hält die Lageübersicht aktuell. Die tatsächlichen Bearbeitungsrechte sind konfigurierbar.",
  "04-kraefte": "Für die Lagefeststellung und Einsatzplanung nach SKKM ist wichtig, welche Kräfte verfügbar, gebunden und wo eingesetzt sind. S1 führt die Personalübersicht, S2 hält die Kräfte im Lagebild aktuell, S3 verwendet die Übersicht für die Einsatzplanung.",
  "05-meldestelle": "Der ÖBFV-Behelf E-31 beschreibt die nachvollziehbare Erfassung und Weiterleitung des Meldeverkehrs. Die Meldestelle unterstützt damit die Lagefeststellung und die Arbeit der zuständigen Sachgebiete.",
  "06-scan": "Der Meldezettel ist Teil der Stabsdokumentation nach E-31. Die Meldestelle prüft die digitale Erfassung gegen das Original und hält den Inhalt nachvollziehbar fest.",
  "07-sprache": "Für die Stabsarbeit nach SKKM ist die verlässliche Dokumentation wesentlich. Die jeweils erfassende Stabsstelle ist für die Kontrolle des diktierten Inhalts zuständig, in diesem Beispiel die Meldestelle.",
  "08-aufgaben": "Im SKKM-Führungsverfahren folgen auf den Entschluss die Auftragserteilung und die Kontrolle der Durchführung. Die auftragserteilende Stelle legt Zuständigkeit und Rückmeldefrist fest. Das beauftragte Sachgebiet führt den Auftrag aus und meldet das Ergebnis zurück.",
  "09-lagekarte": "S2 unterstützt im SKKM die Lagefeststellung durch ein aktuelles Lagebild. Die Karte dient der Orientierung und gemeinsamen Beurteilung.",
  "10-wetter-pegel": "Wetter und Pegeldaten sind Beiträge zur Lagefeststellung nach SKKM. Die Einsatzleitung beurteilt daraus gemeinsam mit weiteren Informationen die Auswirkungen.",
  "11-protokolle": "Der ÖBFV-Behelf E-31 unterscheidet Geschäftsbuch und Einsatztagebuch. Die Meldestelle dokumentiert den Meldeverkehr; wichtige Ereignisse und Entscheidungen werden durch die nach Stabsorganisation zuständigen und berechtigten Funktionen im Einsatztagebuch festgehalten.",
  "12-postfach": "S6 unterstützt im SKKM die Kommunikation. E-Mails sind ein Übermittlungsweg; relevante Meldungen müssen entsprechend dem Meldeweg dokumentiert werden.",
  "13-dateiablage": "Die geordnete Dokumentation unterstützt die Stabsarbeit nach E-31. Jede zuständige Stabsstelle legt ihre Unterlagen nachvollziehbar ab; S3 zeigt hier die Ablage eines eigenen Dokuments.",
  "14-kontakte": "S6 unterstützt die Kommunikationsorganisation. Die jeweiligen berechtigten Stabsstellen prüfen und pflegen ihre Kontakte entsprechend der vereinbarten Zuständigkeit.",
  "15-stabsuebung": "Das SKKM-Führungsverfahren beginnt mit dem Auftrag und umfasst Lagefeststellung, Beurteilung, Entschluss, Auftragserteilung und Kontrolle. Die folgende Übung zeigt ausgewählte digitale Hilfsmittel dieses Regelkreises."
};

const authenticatedRoles = new WeakMap();
const roleListeners = new WeakMap();
function setRecordedRole(api, role) { authenticatedRoles.set(api, role); roleListeners.get(api)?.(role); }
async function logoutRecorded(api) { const result = await api.post("/api/user/logout"); expect(result.ok()).toBe(true); setRecordedRole(api, "NICHT_ANGEMELDET"); }
const recordedRole = api => authenticatedRoles.get(api) || "NICHT_ANGEMELDET";

async function record(browser, testInfo, id, action) {
  const dir = testInfo.outputPath(id);
  await fs.mkdir(dir, { recursive: true });
  const context = await browser.newContext({
    baseURL: BASE_URL, viewport: SIZE, deviceScaleFactor: DEVICE_SCALE, locale: "de-AT", timezoneId: "Europe/Vienna",
    recordVideo: { dir, size: SIZE },
  });
  const origin = new URL(BASE_URL).origin;
  await context.route(url => url.origin !== origin, route => route.abort());
  // Same-origin proxy would otherwise contact an external map provider.
  await context.route("**/api/tileproxy/**", route => route.abort());
  await context.addInitScript(({chapter, version}) => {
    window.addEventListener("DOMContentLoaded", () => {
      const label = document.createElement("div"); label.textContent = "ESAS · ÜBUNG – fiktive Daten · " + chapter + " · " + version;
      Object.assign(label.style, { position:"fixed", bottom:"8px", left:"8px", zIndex:"2147483646", background:"#10243a", color:"#fff", padding:"6px 12px", borderRadius:"5px", font:"bold 16px sans-serif", pointerEvents:"none" });
      document.body.append(label);
    });
    // A non-interactive cursor marker for the recorded browser page only.
    window.addEventListener("pointermove", e => {
      let marker = document.getElementById("video-help-pointer");
      if (!marker) {
        marker = document.createElement("div");
        marker.id = "video-help-pointer";
        Object.assign(marker.style, {
          position: "fixed", zIndex: "2147483647", pointerEvents: "none", width: "28px",
          height: "28px", border: "3px solid #d73535", borderRadius: "50%",
          background: "#ffffff66", transform: "translate(-50%, -50%)",
        });
        document.documentElement.append(marker);
      }
      marker.style.left = e.clientX + "px";
      marker.style.top = e.clientY + "px";
    }, true);
  }, {chapter: id.slice(0, 2), version: (process.env.GITHUB_SHA || "Teststand").slice(0, 12)});
  const page = await context.newPage();
  const api = context.request;
  const video = page.video();
  const started = performance.now();
  const cues = [];
  const roleEvents = [];
  roleListeners.set(api, role => roleEvents.push({ms:performance.now()-started,role}));
  let success = false;
  const step = async (text, fn, hold = 0) => {
    if (cues.length === 0) text += " " + SKKM_CONTEXT[id];
    const wav = path.join(dir, "cue-" + cues.length + ".wav");
    execFileSync("espeak-ng", ["-v", "de", "-s", String(SPEECH_WPM), "-w", wav, text]);
    const seconds = Number(execFileSync("ffprobe", ["-v","error","-show_entries","format=duration","-of","csv=p=0",wav], {encoding:"utf8"}));
    if (!Number.isFinite(seconds) || seconds <= 0) throw new Error("Ungültige Sprecheraufnahme");
    // First scene establishes the visible page; subsequent narration introduces
    // the action shortly before it happens. Keep the result visible until the narration and reading pause finish.
    const first = cues.length === 0;
    const startUrl = page.url();
    const startRole = recordedRole(api);
    const eventStart = performance.now() - started;
    let captureStart = eventStart;
    const startsBlank = page.url() === "about:blank";
    const visibleStart = () => { captureStart = performance.now() - started; };
    if (first && startsBlank) page.once("domcontentloaded", visibleStart);
    try { if (first) await fn(); } finally { page.off("domcontentloaded", visibleStart); }
    const start = performance.now() - started;
    if (!first) {
      await wait(BEFORE_ACTION_MS);
      await fn();
    }
    const actionEnd = performance.now() - started;
    await wait(stepHold(seconds * 1000, performance.now() - started - start, hold));
    const endRole = recordedRole(api);
    cues.push({ captureStart, actionEnd, start, end: start + seconds * 1000, sceneEnd: performance.now() - started, text, wav: path.basename(wav), startUrl, endUrl: page.url(), startRole, endRole, roleEvents:roleEvents.filter(e=>e.ms>=eventStart) });
  };
  try {
    await action(page, api, step);
    success = true;
  } finally {
    await context.request.post("/api/user/logout").catch(() => {});
    await context.close();
    if (success) {
      await video.saveAs(path.join(dir, id + ".webm"));
      await video.delete();
      await fs.writeFile(path.join(dir, id + ".json"), JSON.stringify(cues));
      await fs.writeFile(path.join(dir, id + ".vtt"), "WEBVTT\n\n" + cues.flatMap(c => captionCues(c.text, c.start, c.end)).map(c =>
        timestamp(c.start) + " --> " + timestamp(c.end) + "\n" + c.text + "\n").join("\n"));
    } else {
      await fs.rm(dir, { recursive: true, force: true });
    }
  }
}

async function loginAs(api, role) {
  const account = user(role);
  const login = await api.post("/api/user/login", {data: {username:account.username,password:account.password}});
  expect(login.ok(), await login.text()).toBe(true);
  setRecordedRole(api, role);
}
async function click(locator) {
  await locator.scrollIntoViewIfNeeded();
  await locator.hover();
  await wait(BEFORE_ACTION_MS);
  await locator.click();
  await wait(AFTER_ACTION_MS);
}
async function check(locator) {
  await locator.scrollIntoViewIfNeeded();
  await locator.hover();
  await wait(BEFORE_ACTION_MS);
  await locator.check();
  await wait(AFTER_ACTION_MS);
}
async function select(locator, value) {
  await locator.scrollIntoViewIfNeeded();
  await locator.hover();
  await wait(BEFORE_ACTION_MS);
  await locator.selectOption(value);
  await wait(AFTER_ACTION_MS);
}
async function fill(locator, value) {
  await click(locator);
  await locator.fill(value);
  await wait(AFTER_ACTION_MS);
}

test("01 – Anmeldung und Navigation", async ({ browser }, testInfo) => {
  await record(browser, testInfo, "01-anmeldung", async (page, api, step) => {
    const account = user("S4");
    await step("Übung: Anmeldung als Sachgebiet S4. Nur fiktive Testdaten. Die persönliche Anmeldung sorgt dafür, dass Sie in der richtigen Stabsfunktion arbeiten. Prüfen Sie nach dem Login die angezeigte Rolle, bevor Sie einen Auftrag bearbeiten.", async () => {
      await page.goto("/user-login");
      await expect(page.getByRole("heading", { name: "Anmeldung" })).toBeVisible();
    });
    await step("Benutzername und persönliches Passwort eingeben. Das Passwort bleibt verdeckt.", async () => {
      await fill(page.locator('input[autocomplete="username"]'), account.username);
      await fill(page.locator('input[autocomplete="current-password"]'), account.password);
    });
    await step("Login öffnet das Aufgabenboard der eigenen Stabsstelle.", async () => {
      await click(page.getByRole("button", { name: "Login", exact: true }));
      await expect(page.getByRole("heading", { name: "Aufgaben" })).toBeVisible();
      await expect(page.getByLabel("Rolle auswaehlen")).toHaveValue("S4");
      setRecordedRole(api, "S4");
    });
    await step("Rechts unten führt M zur Meldestelle. Sichtbare Funktionen hängen von den Rollenrechten ab.", async () => {
      await click(page.getByRole("button", { name: "Zur Meldestelle" }));
      await expect(page).toHaveURL(/#\/protokoll/);
      await expect(page.getByRole("button", { name: "+ Eintrag anlegen" })).toBeVisible();
    });
    await step("Die Schaltfläche i öffnet die PDF-Bedienungsanleitung. Die Buttons am rechten Rand führen zu den jeweiligen Fachbereichen.", async () => {
      await page.getByRole("link", { name: "Hilfe – Meldestelle/Protokoll" }).hover();
    });
  });
});

test("05 – Neue eingehende Meldung", async ({ browser }, testInfo) => {
  await record(browser, testInfo, "05-meldestelle", async (page, api, step) => {
    await loginAs(api,"MS");
    await step("Übung: Die Meldestelle erfasst eine eingehende Information. Eine eingehende Meldung kommt von außerhalb des Stabes. Die Meldestelle dokumentiert sie, damit die zuständigen Sachgebiete dieselbe Information erhalten und der Vorgang nachvollziehbar bleibt.", async () => {
      await page.goto("/#/protokoll");
      await expect(page.getByRole("button", { name: "+ Eintrag anlegen" })).toBeEnabled();
    });
    await step("Mit + Eintrag anlegen öffnen Sie das Meldeformular. Die Protokollnummer vergibt ESAS beim Speichern.", async () => {
      await click(page.getByRole("button", { name: "+ Eintrag anlegen" }));
      await expect(page.getByRole("button", { name: "Speichern", exact: true })).toBeEnabled();
    });
    await step("Info, Von, Kanal und Richtung Eingang erfassen; Datum und Zeit prüfen.", async () => {
      await check(page.locator('input[name="infoTyp"][value="Information"]'));
      await fill(page.locator('input[name="anvonName"]'), "FF Musterort");
      await fill(page.locator('input[name="kanalNr"]'), "Funk");
      await check(page.locator('input[name="richtung"][value="ein"]'));
    });
    const text = "ÜBUNG: Wasser steigt am fiktiven Übungsobjekt. Sandsäcke werden benötigt.";
    await step("Unter Information/Auftrag die Meldung kurz, eindeutig und vollständig eintragen.", async () => {
      const area = page.locator('textarea[name="information"]');
      await fill(await area.count() ? area : page.locator('[contenteditable="true"]').first(), text);
    });
    await step("Unter Ergeht an immer den Leiter des Stabes markieren. Je nach Vereinbarung wählt die Meldestelle die weiteren Sachgebiete vor oder der Leiter legt sie fest. Der Leiter kontrolliert und korrigiert die Zuordnung bei Bedarf.", async () => {
      await check(page.locator('input[name="ergehtAn"][value="LtStb"]'));
      await check(page.locator('input[name="ergehtAn"][value="S2"]'));
      await check(page.locator('input[name="ergehtAn"][value="S4"]'));
    });
    await step("Meldung speichern. In der Meldungsübersicht wird der Eintrag mit seiner Nummer angezeigt.", async () => {
      const post = page.waitForResponse(r => r.url().endsWith("/api/protocol") && r.request().method() === "POST");
      await click(page.getByRole("button", { name: "Speichern", exact: true }));
      expect((await post).ok()).toBe(true);
      await page.goto("/#/protokoll");
      await expectInOverview(page, text);
      const entry = (await listProtocols(api)).find(e => e.information === text);
      expect(entry).toBeTruthy();
      expect(entry.ergehtAn).toEqual(expect.arrayContaining(["LtStb", "S2", "S4"]));
    });
  });
});

async function createCard(api, title, kind = "incident", extra = {}) {
  const response = await api.post("/api/cards", await operationalOptions(api, { title, cardKind:kind, columnId:"in-bearbeitung", ...extra }));
  expect(response.ok(), await response.text()).toBe(true);
  return (await response.json()).card;
}
const tile = (page, title) => page.locator("li").filter({has:page.getByText(title,{exact:true})});
const board = async (page) => {
  await page.goto("/");
  await expect(page.getByRole("switch",{name:"Ansicht Stab / BAWZ"})).toBeVisible();
  await expect(page.locator("section h2").first()).toBeVisible();
};
const formStart = async (page) => {
  await page.goto("/#/protokoll/neu");
  await expect(page.getByRole("button",{name:"Speichern",exact:true})).toBeEnabled();
};
const infoField = page => page.locator('textarea[name="information"]');

test("02 – Einsatzstellenübersicht", async ({browser}, ti) => {
  await record(browser, ti, "02-einsatzstellen", async (page,api,step) => {
    await loginAs(api,"S2");
    await createCard(api,"Übung Abschnitt Nord","section");
    await createCard(api,"Übung Bereitstellungsraum","area");
    await createCard(api,"Übung Hochwasser Bach","incident",{typ:"Hochwasser"});
    const mode = page.getByRole("switch",{name:"Ansicht Stab / BAWZ"});
    await step("Die Einsatzstellenübersicht hat drei Spalten: Neu, In Bearbeitung und Erledigt. Die Zähler geben den Gesamtüberblick über Karten, Fahrzeuge und Mannschaft. Lesen Sie die Spalten von links nach rechts. Neu bedeutet noch nicht begonnen. In Bearbeitung zeigt laufende Arbeiten, Erledigt abgeschlossene Vorgänge. Die Kopfzahlen helfen bei der Lageübersicht.",async()=>{
      await board(page); await expect(page.getByText("Übung Abschnitt Nord",{exact:true})).toBeVisible();
    });
    await step("Die Stab-Ansicht zeigt Abschnitte und freie Bereiche. BAWZ zeigt zusätzlich die einzelnen Einsatzstellen. Die Zähler bleiben vollständig.",async()=>{
      await click(mode); await expect(mode).toHaveAttribute("aria-checked","true");
      await expect(page.getByText("Übung Hochwasser Bach",{exact:true})).toBeVisible();
    });
    await step("Mit der Suche grenzen Sie die sichtbaren Kacheln ein. Der Filter ändert keine Einsatzdaten.",async()=>{
      await fill(page.locator("#boardSearch"),"Übung Hochwasser");
      await expect(page.getByText("Übung Hochwasser Bach",{exact:true})).toBeVisible();
    });
    await step("Die Suche wieder leeren. Wechseln Sie zur Stab-Ansicht zurück, wenn Sie den Überblick über die Abschnitte benötigen.",async()=>{
      await fill(page.locator("#boardSearch"), ""); await click(mode);
      await expect(mode).toHaveAttribute("aria-checked","false");
    });
  });
});

test("03 – Einsatzstellen und Abschnitte", async ({browser},ti) => {
  await record(browser,ti,"03-abschnitte",async(page,api,step)=>{
    await loginAs(api,"S2");
    await step("Der Plus-Button öffnet die Eingabemaske. Legen Sie zuerst einen Abschnitt als organisatorische Kachel an. Ein Abschnitt bündelt mehrere Einsatzstellen oder freie Bereiche unter einer gemeinsamen Führung. Er ist nicht mit einer einzelnen Einsatzstelle gleichzusetzen.",async()=>{
      await board(page); await click(page.getByRole("button",{name:"Einsatz anlegen"}));
      await select(page.getByLabel("Kachelart"), "section");
    });
    await step("Die Bezeichnung ist Pflicht. Eine Farbe erleichtert die Zuordnung. Mit Anlegen speichern Sie die neue Abschnittskachel.",async()=>{
      await fill(page.getByPlaceholder("z. B. Abschnitt Nord"),"Übung Abschnitt Süd");
      await click(page.getByRole("button",{name:"Anlegen",exact:true}));
      await expect(page.getByText("Übung Abschnitt Süd",{exact:true})).toBeVisible();
    });
    await step("Freie Bereiche eignen sich zum Beispiel für einen Bereitstellungsraum. Wählen Sie den Abschnitt, dem der Bereich zugeordnet werden soll.",async()=>{
      await click(page.getByRole("button",{name:"Einsatz anlegen"}));
      await select(page.getByLabel("Kachelart"), "area");
      await fill(page.getByPlaceholder("z. B. Bereitstellungsraum"),"Übung Materiallager");
      const modal=page.locator("form").filter({has:page.getByRole("heading",{name:"Einsatzkachel anlegen"})});
      const sectionSelect=modal.locator("select").filter({has:page.locator('option', {hasText:"— Abschnitt auswählen —"})});
      const sectionOption=sectionSelect.locator("option").filter({hasText:"Übung Abschnitt Süd"});
      await expect(sectionOption).toHaveCount(1);
      await select(sectionSelect, await sectionOption.getAttribute("value"));
    });
    await step("Die Zuordnung wird beim Anlegen gespeichert. Die Kachel erscheint im Board in der Spalte Neu.",async()=>{
      await click(page.getByRole("button",{name:"Anlegen",exact:true}));
      await expect(page.getByText("Übung Materiallager",{exact:true})).toBeVisible();
    });
    await step("Mit dem Pfeil weiter verschieben Sie die Kachel in die nächste Spalte. Die Statusänderung dokumentiert den Bearbeitungsfortschritt.",async()=>{
      const k=tile(page,"Übung Materiallager"); await k.hover();
      await click(k.getByTitle("weiter"));
      await expect(page.getByText("Übung Materiallager",{exact:true})).toBeVisible();
    });
  });
});

test("04 – Fahrzeuge und Mannschaft",async({browser},ti)=>{
  await record(browser,ti,"04-kraefte",async(page,api,step)=>{
    await loginAs(api,"S2");
    const sec=await createCard(api,"Übung Abschnitt West","section");
    const area=await createCard(api,"Übung Pumpenplatz","area");
    const link=await api.patch("/api/cards/"+area.id,await cardOptions(api,area.id,{areaCardId:sec.id}));
    expect(link.ok(),await link.text()).toBe(true);
    for(const [card,label,mannschaft] of [[sec,"KDO Übung",2],[area,"TLF Übung",6]]){
      const r=await api.post("/api/vehicles",await operationalOptions(api,{ort:"FF Musterort",label,mannschaft}));
      expect(r.ok(),await r.text()).toBe(true);
      const id=(await r.json()).vehicle.id;
      const a=await api.post("/api/cards/"+card.id+"/assign",await cardOptions(api,card.id,{vehicleId:id}));
      expect(a.ok(),await a.text()).toBe(true);
    }
    await step("Feuerwehren werden links gruppiert dargestellt. Ganze Feuerwehren oder einzelne Fahrzeuge können Einsatzkacheln zugewiesen werden. Hier sind zwei Übungsfahrzeuge bereits zugeordnet. Die Zuordnung beantwortet die Frage, welche Kräfte wo eingesetzt sind. Prüfen Sie bei einer Änderung immer die betroffene Kachel und die angezeigte Mannschaftsstärke.",async()=>{
      await board(page); await expect(page.getByText("Übung Abschnitt West",{exact:true})).toBeVisible();
    });
    const k=tile(page,"Übung Abschnitt West");
    await step("Die Abschnittskachel summiert direkt zugewiesene Kräfte und Kräfte der zugeordneten Bereiche. Die Gesamtzähler zählen dieselben Fahrzeuge nicht doppelt.",async()=>{
      await expect(k.getByTitle(/Fahrzeuge des Abschnitts/)).toContainText("2");
      await expect(k.getByTitle(/Mannschaft des Abschnitts/)).toContainText("8");
      await k.getByTitle(/Mannschaft des Abschnitts/).hover();
    });
    await step("Klicken Sie auf die Mannschaftszahl, um eine gemeldete Gesamtstärke zu korrigieren. Hier erhöhen wir sie im Übungsabschnitt von acht auf zehn.",async()=>{
      await click(k.getByTitle(/Mannschaft des Abschnitts/));
      await fill(k.getByRole("spinbutton",{name:"Abschnittsstärke gesamt"}),"10");
    });
    await step("Speichern übernimmt die neue Gesamtstärke. Die zugeordneten Fahrzeuge bleiben unverändert.",async()=>{
      await click(k.getByRole("button",{name:"Speichern"}));
      await expect(k.getByTitle(/Mannschaft des Abschnitts/)).toContainText("10");
    });
  });
});

test("06 – Meldezettel-Scan mit Übungsdaten",async({browser},ti)=>{
  await record(browser,ti,"06-scan",async(page,api,step)=>{
    await loginAs(api,"MS");
    const id="uebung-scan";
    const item={id,kind:"blank",status:"ready",origin:"upload",createdAt:Date.now(),createdBy:{label:"Übung"},
      prefill:{kind:"blank",infoTyp:"Information",richtung:"ein",ergehtAn:["S2"]},
      handwritten:["anvon","information"],fields:{anvon:{label:"Von",crop:"von.png"},information:{label:"Information/Auftrag",crop:"info.png"}},
      ai:{status:"done",suggestions:{anvon:{text:"FF Musterort"},information:{text:"Übung: Wasserstand steigt.",error:"Teilvorschlag"}}}};
    await page.route("**/api/scan/config",r=>r.fulfill({json:{ok:true,enabled:true,canScan:true,source:"Feeder"}}));
    await page.route("**/api/scan/inbox",r=>r.fulfill({json:{ok:true,items:[item]}}));
    await page.route("**/api/scan/inbox/"+id,r=>r.fulfill({json:{ok:true,item}}));
    // Fiktive Musterbilder, keine echten Formulare oder Handschrift-Erkennungsresultate.
    await page.route("**/api/scan/inbox/"+id+"/image?*",r=>r.fulfill({contentType:"image/svg+xml",body:'<svg xmlns="http://www.w3.org/2000/svg" width="640" height="180"><rect width="100%" height="100%" fill="white"/><text x="20" y="46" font-size="24">ÜBUNGSBEISPIEL – simulierte Scan-Daten</text><text x="20" y="105" font-size="24" font-style="italic">Wasserstand steigt.</text></svg>'}));
    await step("Das ist ein simuliertes Scan-Ergebnis, keine Live-Erkennung. Im Scan-Eingang können JPEG-, PNG- und PDF-Dateien hochgeladen oder Meldezettel am eingerichteten Scanner eingelesen werden.",async()=>{
      await page.goto("/#/protokoll/scan");
      await expect(page.getByRole("button",{name:"Dateien hochladen"})).toBeEnabled();
    });
    await step("Ein Leerformular wird als neuer Eintrag angeboten. Ein bereits gedruckter Meldezettel wird seiner bestehenden Meldung zugeordnet. Öffnen Sie den gewünschten Scan. Der Unterschied ist wichtig: Bei einer bereits vorhandenen Meldung darf keine zweite Protokollnummer durch eine Neuanlage entstehen. Prüfen Sie deshalb vor der Übernahme die Zuordnung.",async()=>{
      await click(page.getByRole("button",{name:"Öffnen",exact:true}));
      await expect(page.getByText(/Eingescannter Meldezettel/)).toBeVisible();
    });
    await step("Eindeutige Werte werden vorbefüllt. Unsichere Teilvorschläge bleiben sichtbar. Die Protokollnummer ist niemals ein Handschrift-Vorschlag.",async()=>{
      await expect(page.getByText(/Teilvorschlag:/)).toBeVisible();
    });
    await step("Vergleichen Sie den Text mit dem Original. Übernehmen fügt den Teilvorschlag in das Originalfeld ein und blendet ihn aus. Sie können den Text direkt im Formular korrigieren.",async()=>{
      await click(page.getByRole("button",{name:"Übernehmen",exact:true}));
      await expect(page.getByRole("button",{name:"Übernehmen",exact:true})).toHaveCount(0);
    });
    await step("Erst Speichern erzeugt den Protokolleintrag. Bei einem erneut gescannten Ausdruck wird nur die geprüfte Ergänzung übernommen. Da diese Aufnahme simuliert ist, speichern wir hier nicht.",async()=>{
      await page.getByRole("button",{name:"Speichern",exact:true}).hover();
    });
  });
});

test("07 – Spracheingabe",async({browser},ti)=>{
  await record(browser,ti,"07-sprache",async(page,api,step)=>{
    await loginAs(api,"MS");
    await page.route("**/api/speech/config",r=>r.fulfill({json:{ok:true,browser:true,browserRequireLocal:false,lang:"de-AT"}}));
    // No browser speech service or physical microphone is contacted.
    await page.addInitScript(()=>{window.SpeechRecognition=class {
      start(){this.onstart?.();setTimeout(()=>{const result=[{transcript:"Übung Wasserstand steigt."}];result.isFinal=true;this.onresult?.({resultIndex:0,results:[result]});},250);}
      stop(){this.onend?.();}
      abort(){this.onend?.();}
    }});
    await step("Spracheingabe ist bei freigeschalteter Funktion im Meldetext und im Einsatztagebuch möglich. Diese Übung verwendet ein simuliertes Diktat.",async()=>{
      await formStart(page); await expect(page.getByRole("button",{name:"Sprechen",exact:true}).first()).toBeVisible();
    });
    await step("Setzen Sie den Cursor an die gewünschte Textposition. Mit Sprechen beginnt die Eingabe. In der Praxis benötigt der Browser Mikrofonfreigabe. Diktieren ersetzt nicht die fachliche Kontrolle. Besonders Ortsnamen, Zahlen und Uhrzeiten müssen Sie vor dem Speichern mit der gesprochenen Meldung vergleichen.",async()=>{
      await click(infoField(page)); await click(page.getByRole("button",{name:"Sprechen",exact:true}).first());
    });
    await step("Kontrollieren Sie den erkannten Text, den Pegel und die Statusmeldung. Mit Stopp beenden Sie die Aufnahme; korrigieren Sie Fehler direkt im Textfeld.",async()=>{
      const stop=page.getByRole("button",{name:"Stopp",exact:true}).first();
      if(await stop.isVisible()) await click(stop);
      await fill(infoField(page),"Übung: Wasserstand steigt. Pegel wird beobachtet.");
    });
    await step("Je nach Freigabe lassen sich auch Audiodateien transkribieren. Das Ergebnis muss geprüft und bewusst übernommen oder verworfen werden. Gespeichert wird wie bei einer normalen Meldung.",async()=>{
      await page.getByRole("button",{name:"Speichern",exact:true}).hover();
    });
  });
});

test("08 – Aufgabenboard",async({browser},ti)=>{
  await record(browser,ti,"08-aufgaben",async(page,api,step)=>{
    await loginAs(api,"S4");
    const title="Übung: Sandsäcke bereitstellen";
    await step("Im Aufgabenboard arbeitet jedes Sachgebiet mit seinen eigenen Aufträgen. Neu, In Bearbeitung und Erledigt zeigen den Fortschritt. Der Status soll der tatsächlichen Arbeit entsprechen. Ein neuer Auftrag bleibt sichtbar, bis die zuständige Stelle beginnt; erledigt bedeutet, dass die Aufgabe fachlich abgeschlossen ist.",async()=>{
      await page.goto("/aufgaben"); await page.reload(); await expect(page.getByRole("heading",{name:"Aufgaben"})).toBeVisible();
    });
    await step("Plus Neu öffnet den Auftrag. Tragen Sie einen kurzen Titel, den Typ und eine aussagekräftige Notiz mit Rückmeldezeit ein.",async()=>{
      await click(page.getByRole("button",{name:"+ Neu",exact:true}));
      const form=page.locator("form").filter({has:page.getByRole("button",{name:"Anlegen",exact:true})});
      await fill(form.locator("label",{hasText:"Titel"}).locator("input"),title);
      await fill(form.locator("label",{hasText:/^Typ/}).locator("input"),"Material");
      await fill(form.locator("textarea"),"20 Sandsäcke am Übungsobjekt bereitstellen. Rückmeldung bis 16 Uhr.");
    });
    await step("Mit Anlegen speichern. Die neue Aufgabenkarte erscheint unter Neu. Frist, Verantwortlichkeit und Beschreibung bleiben sichtbar.",async()=>{
      await click(page.getByRole("button",{name:"Anlegen",exact:true}));
      await expect(aufgabenKarte(page,title)).toBeVisible();
    });
    await step("Wenn die Arbeit beginnt, klicken Sie auf den Statuspfeil. Die Karte wechselt in Bearbeitung.",async()=>{
      const k=aufgabenKarte(page,title); await k.hover(); await click(k.getByTitle("Status weiter"));
      await expect(page.locator('section[id="In Bearbeitung"]').getByText(title,{exact:true})).toBeVisible();
    });
    await step("Nach der Erledigung erneut auf den Pfeil klicken und die Sicherheitsabfrage bestätigen. Nun ist der Auftrag abgeschlossen.",async()=>{
      page.once("dialog",d=>d.accept()); const k=aufgabenKarte(page,title); await k.hover(); await click(k.getByTitle("Status weiter"));
      await expect(page.locator('section[id="Erledigt"]').getByText(title,{exact:true})).toBeVisible();
      await expect.poll(async () => (await listAufgaben(api,"S4")).find(x=>x.title===title)?.status).toBe("Erledigt");
    });
    await step("Über Meldung aus Aufgabe erstellen kann eine Rückmeldung mit den Aufgabendaten vorbereitet werden. Das Geschäftsbuch bleibt mit der Meldestelle verbunden.",async()=>{
      await aufgabenKarte(page,title).hover();
      const action=aufgabenKarte(page,title).getByTitle("Meldung aus Aufgabe erstellen");
      if(await action.isVisible()) await action.hover();
    });
  });
});

test("09 – Karte und Einsatzposition",async({browser},ti)=>{
  await record(browser,ti,"09-lagekarte",async(page,api,step)=>{
    await loginAs(api,"S2");
    await createCard(api,"Übung Kartenpunkt","area",{ort:"Feldkirchen in Kärnten",lat:46.72,lng:14.09});
    await step("Die Lagekarte im Kopfbereich öffnet die zentrale Karte in einem neuen Tab. Sie zeigt Einsatzstellen, Abschnitte und Fahrzeuge. In der isolierten Übung zeigen wir die lokale Kartenansicht einer Kachel.",async()=>{
      await board(page); await page.getByRole("button",{name:"Lagekarte",exact:true}).hover();
    });
    await step("Über Ort in Karte öffnen gelangen Sie zur Position der Kachel und zu weiteren aktiven Einsätzen. Vergleichen Sie die Markierung mit der bekannten Einsatzadresse. Eine ungenaue Lageposition kann zu falschen Zuordnungen führen.",async()=>{
      const k=tile(page,"Übung Kartenpunkt"); await k.hover(); await click(k.getByTitle("Ort in Karte öffnen").first());
      await expect(page.getByText(/Karte:.*weitere Einsätze/)).toBeVisible();
    });
    await step("Markierungen zeigen Details beim Darüberfahren. Bearbeitungsberechtigte können die Kartenmarkierung an die genaue Stelle ziehen; die Änderung wird gespeichert. Externe Kartenkacheln stehen in dieser Offline-Aufnahme nicht zur Verfügung.",async()=>{
      await expect(page.getByRole("button",{name:"Schließen",exact:true})).toBeVisible();
    });
    await step("Schließen kehrt zurück zur Einsatzstellenübersicht. In der zentralen Lagekarte lassen sich abhängig von den bereitgestellten Daten weitere Ebenen einblenden.",async()=>{
      await click(page.getByRole("button",{name:"Schließen",exact:true}));
      await expect(page.getByText("Übung Kartenpunkt",{exact:true})).toBeVisible();
    });
  });
});

test("10 – Wetterinformationen und Pegel",async({browser},ti)=>{
  await record(browser,ti,"10-wetter-pegel",async(page,api,step)=>{
    await loginAs(api,"S2");
    await page.route("**/api/weather/alerts",r=>r.fulfill({json:{enabled:true,sound:false,updatedAt:new Date().toISOString(),attribution:"Fiktive Übungswarnung – keine Echtwetterdaten",warnings:[{key:"uebung",level:2,levelName:"Orange",typeName:"Starkregen (Übung)",active:true,start:new Date().toISOString(),end:new Date(Date.now()+3600000).toISOString(),gemeinden:["Musterort"],text:"Simulierter Starkregen.",recommendations:"Lage beobachten; keine reale Warnung."}]}}));
    await step("Wetterwarnungen werden mit Anzahl und Farbe der höchsten Warnstufe angezeigt. Das Beispiel ist eine simulierte Warnung und kein aktueller Wetterbericht. Die Farbe dient der raschen Orientierung. Für die Beurteilung einer Einsatzstelle sind auch der betroffene Ort, die Gültigkeitsdauer und die konkrete Warnbeschreibung wichtig.",async()=>{
      await board(page); await expect(page.getByRole("button",{name:"Wetterwarnungen"})).toBeVisible();
    });
    await step("Klicken Sie auf Wetter. Lesen Sie Warnstufe, Gültigkeit, betroffene Gemeinde, Text und Empfehlungen. Das Öffnen markiert die Warnung als gesehen.",async()=>{
      await click(page.getByRole("button",{name:"Wetterwarnungen"}));
      await expect(page.getByText(/Starkregen \(Übung\)/)).toBeVisible();
    });
    await step("Pegel in der Lagekarte zeigen Abfluss oder Wasserstand. Trendpfeile geben steigend, fallend oder gleichbleibend an. Prüfen Sie Messzeit, Hochwasserstufe und Entwicklung; ein alter Messwert ist keine aktuelle Lage.",async()=>{
      await click(page.getByRole("button",{name:"schließen",exact:true}));
      await page.getByRole("button",{name:"Lagekarte",exact:true}).hover();
    });
    await step("Im Einsatztagebuch können berechtigte Rollen Wetter- und Pegellage übernehmen. Beurteilen Sie die Daten und halten Sie Entscheidungen und Maßnahmen fest.",async()=>{
      await logoutRecorded(api); await loginAs(api,"LTSTB");
      await page.goto("/#/protokolle"); await page.reload();
      await expect(page.getByRole("button",{name:"ETB öffnen"})).toBeVisible();
    });
  });
});

test("11 – Geschäftsbuch und Einsatztagebuch",async({browser},ti)=>{
  await record(browser,ti,"11-protokolle",async(page,api,step)=>{
    await loginAs(api,"LTSTB");
    await step("Protokolle stellt Geschäftsbuch, Einsatztagebuch und Journale für berechtigte Stabsstellen bereit. Die Liste zeigt Status und Zeitraum der Dateien. Das Geschäftsbuch dokumentiert den Meldeverkehr. Im Einsatztagebuch werden wichtige Ereignisse, Lageentwicklungen, Entscheidungen und Maßnahmen festgehalten. Verwechseln Sie diese Zwecke nicht.",async()=>{
      await page.goto("/#/protokolle"); await expect(page.getByRole("heading",{name:"Protokolle",exact:true})).toBeVisible();
      await expect(page.getByRole("heading",{name:"Einsatztagebuch (ETB)"})).toBeVisible();
    });
    await step("Die Schaltflächen CSV und Excel dienen zum Herunterladen. Geschäftsbuch und Meldungshistorie dokumentieren Meldungen und deren Weiterbearbeitung.",async()=>{
      await page.getByRole("heading",{name:/Geschäftsbuch/}).first().hover();
    });
    await step("ETB öffnen zeigt die Einträge und Übernahmevorschläge. Einträge sind zeitlich nachvollziehbar. Nur berechtigte Rollen können bei laufendem Stab neue Einträge speichern.",async()=>{
      await click(page.getByRole("button",{name:"ETB öffnen"}));
      await expect(page.getByRole("dialog",{name:"Einsatztagebuch – Einträge"})).toBeVisible();
    });
    await step("Klappen Sie Vorhandene Einträge auf. Bei einer Übernahme aus der Meldestelle oder Einsatzstelle werden Angaben vorbefüllt. Prüfen und ergänzen Sie Information, Anmerkungen und Anhänge.",async()=>{
      const b=page.getByRole("button",{name:/Vorhandene Einträge/});
      if(await b.getAttribute("aria-expanded")==="false") await click(b);
    });
  });
});

test("12 – E-Mail-Postfach mit Übungsdaten",async({browser},ti)=>{
  await record(browser,ti,"12-postfach",async(page,api,step)=>{
    await loginAs(api,"S6");
    const messages=[{id:"uebung1",subject:"Übung Materialanforderung",from:{name:"FF Musterort",address:"uebung@example.invalid"},to:[{address:"s6@example.invalid"}],snippet:"Bitte Rückmeldung zum Material.",text:"Übungsnachricht. Bitte Rückmeldung zum Material.",date:new Date().toISOString(),seen:false,attachments:[]},{id:"uebung2",subject:"Übung Lagemeldung",from:{name:"Musterstelle",address:"lage@example.invalid"},to:[],snippet:"Keine reale Mail.",text:"Keine reale Mail.",date:new Date().toISOString(),seen:true,attachments:[]}];
    await page.route("**/api/mailbox",r=>r.fulfill({json:{mailboxes:[{role:"S6",own:true,displayName:"S6 Übung",address:"s6@example.invalid",canSend:true,canReceive:true}]}}));
    await page.route("**/api/mailbox/S6/messages?*",r=>r.fulfill({json:{items:new URL(r.request().url()).searchParams.get("folder")==="sent"?[]:messages,folderIds:messages.map(x=>x.id),unread:1}}));
    await page.route("**/api/mailbox/S6/messages/uebung1",r=>r.fulfill({json:{message:messages[0]}}));
    await step("Im Postfach sehen Sie Eingang und Gesendet. Die Nachrichten in diesem Beispiel sind simuliert; es wird keine echte E-Mail abgerufen oder versendet. Im Eingang stehen empfangene Nachrichten. Im Ordner Gesendet kontrollieren Sie bereits versandte Nachrichten. Prüfen Sie bei der Bearbeitung immer zuerst den gewählten Ordner.",async()=>{
      await page.goto("/#/postfach"); await expect(page.getByRole("heading",{name:"Postfach"})).toBeVisible();
      await expect(page.getByText("Übung Materialanforderung",{exact:true})).toBeVisible();
    });
    await step("Klicken Sie auf eine Nachricht. Rechts stehen Absender, Empfänger, Datum, Nachrichtentext und gegebenenfalls Anhänge. Antworten oder Ins Protokoll übernehmen stehen abhängig von Rechten zur Verfügung.",async()=>{
      await click(page.getByRole("button",{name:/Übung Materialanforderung/}));
      await expect(page.getByRole("heading",{name:"Übung Materialanforderung"})).toBeVisible();
    });
    await step("Mehrere Nachrichten können über die Kontrollkästchen ausgewählt werden. Ausgewählte löschen betrifft nur die gewählten Nachrichten; Alle löschen betrifft den Ordner. Wir löschen im Beispiel nichts.",async()=>{
      await check(page.getByLabel("E-Mail auswählen: Übung Materialanforderung"));
      await check(page.getByLabel("E-Mail auswählen: Übung Lagemeldung"));
      await expect(page.getByRole("button",{name:"Ausgewählte löschen"})).toBeEnabled();
    });
    await step("Auswahl aufheben entfernt die Markierung ohne Daten zu löschen. Mit der Suche finden Sie Nachrichten nach Betreff, Absender oder Empfänger.",async()=>{
      await click(page.getByRole("button",{name:"Auswahl aufheben"})); await fill(page.getByLabel("Nachrichten durchsuchen"),"Material");
    });
  });
});

test("13 – Dateiablage",async({browser},ti)=>{
  await record(browser,ti,"13-dateiablage",async(page,api,step)=>{
    await loginAs(api,"S3");
    await step("Die Dateiablage ist der gemeinsame Arbeitsbereich für Dokumente. Rechts sehen Sie den Ordnerinhalt, links können Sie nach Stabsstelle filtern. Die Zugriffsrechte bestimmen, was Sie lesen oder ändern dürfen. Wählen Sie vor dem Hochladen den vorgesehenen Ordner. Ein aussagekräftiger Dateiname hilft den anderen Sachgebieten, die richtige Unterlage wiederzufinden.",async()=>{
      await page.goto("/#/dateien"); await expect(page.getByRole("heading",{name:"Dateiablage"})).toBeVisible();
    });
    await step("Plus Hochladen lädt Dateien in den geöffneten Ordner. Ziehen und Ablegen ist ebenfalls möglich. Wählen Sie zuerst den richtigen Ordner; Anhänge aus dem ETB finden Sie im vorgesehenen ETB-Ordner.",async()=>{
      await page.getByRole("button",{name:"+ Hochladen",exact:true}).hover();
      await expect(page.getByRole("button",{name:"Alle Ordner & Dateien"})).toBeVisible();
    });
    await step("Die Befehlsleiste enthält Öffnen, Herunterladen, als E-Mail-Anhang versenden, Umbenennen, Freigabe und Löschen. Nicht erlaubte Aktionen sind ausgegraut.",async()=>{
      await page.getByTitle("Als E-Mail-Anhang versenden").hover({force:true});
    });
    await step("Mit der Suche nach Namen finden Sie Dokumente im aktuellen Ordner. Aktualisieren lädt den Inhalt neu.",async()=>{
      await fill(page.getByLabel("Im Ordner suchen"),"Übung");
      await click(page.getByRole("button",{name:"Aktualisieren",exact:true}).first());
    });
  });
});

test("14 – Kontakte",async({browser},ti)=>{
  await record(browser,ti,"14-kontakte",async(page,api,step)=>{
    await loginAs(api,"S6");
    await step("Kontakte enthält die für Ihre Rolle sichtbaren Ansprechpartner. Sie können nach Namen suchen sowie nach Funktion und Organisation filtern. Kontrollieren Sie vor einer Kontaktaufnahme die Organisation und den vorgesehenen Kanal. Gleichlautende Namen können zu unterschiedlichen Stellen gehören.",async()=>{
      await page.goto("/#/kontakte"); await expect(page.getByRole("heading",{name:"Kontakte"})).toBeVisible();
    });
    await step("Mit Plus Neu können berechtigte Benutzer einen Kontakt anlegen. Erfassen Sie Anzeigename, Funktion, Organisation und die benötigten Kontaktkanäle. Wir verwenden eine fiktive Übungsstelle.",async()=>{
      await click(page.getByRole("button",{name:"+ Neu",exact:true}));
      await fill(page.getByPlaceholder("Anzeigename"),"Übung Materialstelle");
      await fill(page.getByPlaceholder("Funktion"),"Versorgung");
      await fill(page.getByPlaceholder("Organisation"),"FF Musterort");
    });
    await step("Sichtbarkeit und Kontaktkanäle sind bewusst zu prüfen. Unbestätigte Angaben nicht als verifiziert ausgeben. Speichern übernimmt den Übungskontakt in die Liste.",async()=>{
      await click(page.getByRole("button",{name:"Speichern",exact:true}));
      await expect(page.getByText("Übung Materialstelle",{exact:true})).toBeVisible();
    });
    await step("Nur aktiv blendet inaktive Kontakte aus. In der E-Mail-Erstellung können vorhandene Kontakte als Empfänger gewählt werden.",async()=>{
      await fill(page.getByPlaceholder("Suche..."),"Material");
      await page.getByLabel("Nur aktiv").uncheck();
    });
  });
});

test("15 – Durchgängige Übung",async({browser},ti)=>{
  await record(browser,ti,"15-stabsuebung",async(page,api,step)=>{
    await loginAs(api,"MS");
    await formStart(page);
    await step("Wir spielen eine fiktive Hochwasserübung durch. Die Meldestelle erfasst eine Information und markiert den Leiter des Stabes sowie S2 und S4. Achten Sie in dieser Übung besonders auf die Übergabe zwischen den Rollen. S2 benötigt die Information für die Lage, S4 für die Versorgung. Die Meldung bleibt der gemeinsame Bezug des Vorgangs.",async()=>{
      await check(page.locator('input[name="infoTyp"][value="Information"]'));
      await fill(page.locator('input[name="anvonName"]'),"FF Musterort");
      await fill(page.locator('input[name="kanalNr"]'),"Funk");
      await check(page.locator('input[name="richtung"][value="ein"]'));
      await fill(infoField(page),"ÜBUNG: Wasser dringt in den Bereitstellungsraum ein. Material anfordern.");
      for(const role of ["LtStb","S2","S4"])await check(page.locator('input[name="ergehtAn"][value="'+role+'"]'));
    });
    await step("Die Meldestelle speichert die Meldung. Die automatische Protokollnummer dokumentiert den Geschäftsvorgang.",async()=>{
      const post=page.waitForResponse(r=>r.url().endsWith("/api/protocol")&&r.request().method()==="POST");
      await click(page.getByRole("button",{name:"Speichern",exact:true})); expect((await post).ok()).toBe(true);
      await expectInOverview(page,"ÜBUNG: Wasser dringt in den Bereitstellungsraum ein. Material anfordern.");
    });
    const title="Übung: Material zum Bereitstellungsraum";
    await step("Der Leiter des Stabes öffnet die Meldung, kontrolliert Ergeht an und ergänzt bei Bedarf weitere Sachgebiete. Unter Maßnahmen weist er den Auftrag S4 zu. Der Pfeil Aufgabe anlegen überträgt ihn ins Rollenboard.",async()=>{
      await logoutRecorded(api); await loginAs(api,"LTSTB");
      const entry=(await listProtocols(api)).find(x=>x.information==="ÜBUNG: Wasser dringt in den Bereitstellungsraum ein. Material anfordern.");
      expect(entry).toBeTruthy();
      await page.goto("/#/protokoll/edit/"+entry.nr); await page.reload();
      await expect(page.getByRole("button",{name:"Speichern",exact:true})).toBeEnabled();
      for(const r of ["LtStb","S2","S4"]) await expect(page.locator('input[name="ergehtAn"][value="'+r+'"]')).toBeChecked();
      await fill(page.locator('input[name="m_massnahme_0"]'),title);
      await fill(page.locator('input[name="m_verantwortlich_0"]'),"S4");
      // The toast can disappear during the deliberate tutorial pause.
      // Verify the actual task-creation response, then the persistent S4 card below.
      const [created] = await Promise.all([
        page.waitForResponse(r => r.url().endsWith("/api/aufgaben/ensure") && r.request().method() === "POST"),
        click(page.getByTitle("Aufgabe anlegen").first()),
      ]);
      expect(created.ok(), await created.text()).toBe(true);
    });
    await step("S2 führt die Lageübersicht. Ein Abschnitt und ein Bereitstellungsraum bündeln Einsatzstellen und Kräfte. Die Stab-Ansicht reduziert die sichtbaren Kacheln auf diese Führungsebenen.",async()=>{
      await logoutRecorded(api); await loginAs(api,"S2");
      await page.reload();
      await createCard(api,"Übung Hochwasser Abschnitt","section");
      await createCard(api,"Übung neuer Bereitstellungsraum","area");
      await board(page);
      await expect(page.getByText("Übung Hochwasser Abschnitt",{exact:true})).toBeVisible();
    });
    await step("S4 findet die zugewiesene Materialanforderung im eigenen Aufgabenboard. Die Karte ist mit der Meldung verbunden. Wie Sie den Auftrag bearbeiten, abschließen und eine Rückmeldung vorbereiten, zeigt Kapitel acht.",async()=>{
      await logoutRecorded(api); await loginAs(api,"S4");
      await page.goto("/aufgaben"); await page.reload();
      await expect(page.getByRole("heading",{name:"Aufgaben"})).toBeVisible();
      await expect(page.getByLabel("Rolle auswaehlen")).toHaveValue("S4");
      const k=aufgabenKarte(page,title);
      await expect(k).toBeVisible();
      await expect.poll(async()=> (await listAufgaben(api,"S4")).some(x=>x.title.includes(title))).toBe(true);
      await k.hover();
      await expect(k.getByTitle("Meldung aus Aufgabe erstellen")).toBeVisible();
      await k.getByTitle("Meldung aus Aufgabe erstellen").hover();
    });
    await step("Der Leiter des Stabes öffnet die Protokolle. Das Geschäftsbuch und das Einsatztagebuch dokumentieren Informationen, Entscheidungen und Maßnahmen. Die Kontrolle der tatsächlichen Durchführung und die erneute Lagefeststellung schließen den Führungskreislauf; sie erfolgen durch die zuständigen Führungskräfte.",async()=>{
      await logoutRecorded(api); await loginAs(api,"LTSTB");
      await page.goto("/#/protokolle"); await page.reload();
      await expect(page.getByRole("button",{name:"ETB öffnen"})).toBeVisible();
      await click(page.getByRole("button",{name:"ETB öffnen"}));
      await expect(page.getByRole("dialog",{name:"Einsatztagebuch – Einträge"})).toBeVisible();
    });
  });
});

