import { test, expect } from "@playwright/test";
import fs from "node:fs/promises";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { asRole, operationalOptions, cardOptions, listAufgaben, aufgabenKarte } from "../support/helpers.mjs";
import { user } from "../support/credentials.mjs";
import { BASE_URL, expectInOverview, listProtocols } from "../support/helpers.mjs";
import { VIEWPORT as SIZE, DEVICE_SCALE, BEFORE_ACTION_MS, AFTER_ACTION_MS, SPEECH_WPM, TYPE_DELAY_MS, wait, stepHold, captionCues, estimatedSpeechMs } from "./pacing.mjs";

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

// Die Zuständigkeit laut SKKM erklärt die Anfangsanimation (person_scenes.INTRO), nicht die Bedienung.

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
  // Kartenkacheln kommen über den Kachel-Proxy des Servers (OpenStreetMap, Cache); Lagekarte über den Asset-Proxy.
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
    const wav = path.join(dir, "cue-" + cues.length + ".wav");
    // espeak-Arbeitskopie (nur Ton der Rohaufnahme, render.py). Die Szene hält nach der Dauer der
    // fertigen Piper-Stimme (estimatedSpeechMs); ist espeak langsamer, wird die Arbeitskopie schneller
    // neu gesprochen, damit sie nicht in die nächste Szene ragt („Überlappende Sprecherabschnitte“).
    const speechMs = estimatedSpeechMs(text);
    const espeak = wpm => {
      execFileSync("espeak-ng", ["-v", "de", "-s", String(wpm), "-w", wav, text]);
      return Number(execFileSync("ffprobe", ["-v","error","-show_entries","format=duration","-of","csv=p=0",wav], {encoding:"utf8"}));
    };
    let wpm = SPEECH_WPM, seconds = espeak(wpm);
    for (let i = 0; i < 3 && seconds * 1000 > speechMs && wpm < 400; i++) {
      wpm = Math.min(400, Math.ceil(wpm * seconds * 1000 / speechMs * 1.05));
      seconds = espeak(wpm);
    }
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
    // Haltezeit nach der Dauer der fertigen Piper-Stimme (nicht der espeak-Arbeitskopie):
    // sonst stehen Bild und Ton im Film unterschiedlich lang (Auftrag 2.2).
    // Sicherheitshalber nie kürzer als die Arbeitskopie.
    await wait(stepHold(Math.max(speechMs, seconds * 1000), performance.now() - started - start, hold));
    const endRole = recordedRole(api);
    cues.push({ captureStart, actionEnd, start, end: start + seconds * 1000, sceneEnd: performance.now() - started, text, wav: path.basename(wav), startUrl, endUrl: page.url(), startRole, endRole, roleEvents:roleEvents.filter(e=>e.ms>=eventStart) });
  };
  // Nach der zuletzt aufgezeichneten Szene folgt im Schnitt die benannte Personenanimation (person_scenes.ROUTES).
  const after = name => { const c = cues.at(-1); if (!c) throw new Error("Animation ohne Szene: " + name); c.after = [...(c.after || []), name]; };
  try {
    await action(page, api, step, after);
    success = true;
  } finally {
    // Diagnose: Bildschirmstand beim Abbruch (eigener Ordner, wird als Artefakt hochgeladen).
    if (!success) {
      const failDir = path.join(path.dirname(dir), "fehlerbilder");
      await fs.mkdir(failDir, { recursive: true }).catch(() => {});
      await page.screenshot({ path: path.join(failDir, id + ".png") }).catch(() => {});
    }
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


// ---------------------------------------------------------------------------
// Gemeinsame Hilfen für die Themenfilme
// ---------------------------------------------------------------------------
const LAGEKARTE_URL = "/api/assetproxy/de/?target=https%3A%2F%2Fwww.lagekarte.info";
async function createCard(api, title, kind = "incident", extra = {}) {
  const response = await api.post("/api/cards", await operationalOptions(api, { title, cardKind:kind, columnId:"in-bearbeitung", ...extra }));
  expect(response.ok(), await response.text()).toBe(true);
  return (await response.json()).card;
}
async function assignVehicle(api, card, label, mannschaft, ort = "FF Feldkirchen") {
  const r = await api.post("/api/vehicles", await operationalOptions(api, { ort, label, mannschaft }));
  expect(r.ok(), await r.text()).toBe(true);
  const id = (await r.json()).vehicle.id;
  const a = await api.post("/api/cards/" + card.id + "/assign", await cardOptions(api, card.id, { vehicleId:id }));
  expect(a.ok(), await a.text()).toBe(true);
}

// S1-Arbeitsansicht für die Aufnahme einschalten (Admin-Konfiguration, wie im Adminpanel unter Darstellung).
async function enableWorkplace(browser, role, modules) {
  const admin = await asRole(browser, "ADMIN");
  try {
    const cur = await admin.api.get("/api/admin/workplaces");
    expect(cur.ok(), await cur.text()).toBe(true);
    const cfg = (await cur.json()).config || {};
    const body = { roles:{ ...(cfg.roles||{}), [role]:{ enabled:true, modules } } };
    if (cfg.durationThresholds) body.durationThresholds = cfg.durationThresholds;
    const put = await admin.api.put("/api/admin/workplaces", { data: body });
    expect(put.ok(), await put.text()).toBe(true);
  } finally { await admin.close(); }
}
// Standardrecht der Rolle im Adminpanel ergänzen (SKKM-Standard: S1 Personal, S6 Kachel-Kontakt).
async function grantRoleApps(browser, role, apps) {
  const admin = await asRole(browser, "ADMIN");
  try {
    const cur = await admin.api.get("/api/user/roles");
    expect(cur.ok(), await cur.text()).toBe(true);
    const roles = ((await cur.json()).roles || []).map(r => r.id === role ? { ...r, apps:{ ...(r.apps||{}), ...apps } } : r);
    const put = await admin.api.put("/api/user/roles", { data:{ roles } });
    expect(put.ok(), await put.text()).toBe(true);
  } finally { await admin.close(); }
}
async function dragTo(page, source, target) {
  await source.scrollIntoViewIfNeeded(); await target.scrollIntoViewIfNeeded();
  await source.hover(); await wait(BEFORE_ACTION_MS);
  const a = await source.boundingBox(), b = await target.boundingBox();
  await page.mouse.move(a.x+a.width/2, a.y+a.height/2); await page.mouse.down();
  await page.mouse.move(a.x+a.width/2+12, a.y+a.height/2, {steps:4});
  await page.mouse.move(b.x+b.width/2, b.y+b.height/2, {steps:25});
  for (let i=0;i<2;i++) { const c = await target.boundingBox(); await page.mouse.move(c.x+c.width/2, c.y+c.height/2, {steps:4}); }
  await page.mouse.up(); await wait(AFTER_ACTION_MS);
}
const tile = (page, title) => page.locator("li").filter({has:page.getByText(title,{exact:true})});
const board = async (page) => {
  await page.goto("/");
  await expect(page.getByRole("switch",{name:"Ansicht Stab / BAWZ"})).toBeVisible();
  await expect(page.locator("section h2").first()).toBeVisible();
};
// Einzelne Einsatzstellen zeigt nur die Ansicht BAWZ; die Stab-Ansicht zeigt Abschnitte und freie Bereiche.
const bawz = async (page) => {
  const mode = page.getByRole("switch",{name:"Ansicht Stab / BAWZ"});
  if (await mode.getAttribute("aria-checked") !== "true") await click(mode);
  await expect(mode).toHaveAttribute("aria-checked","true");
};
const formStart = async (page) => {
  await page.goto("/#/protokoll/neu");
  await expect(page.getByRole("button",{name:"Speichern",exact:true})).toBeEnabled();
};
const infoField = page => page.locator('textarea[name="information"]');
async function protocolEntry(api, nr) {
  const r = await api.get("/api/protocol/" + nr);
  expect(r.ok(), await r.text()).toBe(true);
  return (await r.json()).item;
}
// Karten im Film: Der isolierte Testserver hat keine echten Kartendaten. Auf Vorgabe des Anwenders zeigen die
// Filme Bildschirmfotos aus ESAS (e2e/video-hilfe/assets): die kleine Karte aus der Einsatzkachel und die
// Lagekarte. Bedienung (Kachel, Ort in Karte öffnen, Schließen, Schaltfläche Lagekarte) bleibt echt.
const asset = async name => "data:image/png;base64," + (await fs.readFile(new URL("./assets/" + name, import.meta.url))).toString("base64");
const LAGEKARTE_BILD = { width:1915, height:914 };
// Bildschirmfoto der Karte aus der Einsatzkachel über die Kartenfläche des echten Dialogs legen.
async function showKachelKarte(page) {
  await page.evaluate(src => {
    const head = [...document.querySelectorAll("h4")].find(h => /weitere Einsätze/.test(h.textContent || ""));
    const box = head?.closest(".rounded-xl")?.querySelector(".flex-1.min-h-0.rounded-lg.border");
    if (!box) throw new Error("Kartenfläche im Dialog fehlt");
    box.style.position = "relative";
    const img = document.createElement("img");
    img.id = "einsatzkarte-bild"; img.alt = "Karte der Einsatzstelle"; img.src = src;
    Object.assign(img.style, { position:"absolute", inset:"0", width:"100%", height:"100%", objectFit:"cover", zIndex:"1000", pointerEvents:"none", borderRadius:"8px" });
    box.append(img);
  }, await asset("einsatzkarte-kachel.png"));
  await expect(page.locator("#einsatzkarte-bild")).toBeVisible();
}
// Punkt im Kartenbild der Einsatzkachel (Bildkoordinaten 880 × 625) auf der Seite.
async function kachelKartePoint(page, x, y) {
  const b = await page.locator("#einsatzkarte-bild").boundingBox();
  return { x: b.x + b.width * x / 880, y: b.y + b.height * y / 625 };
}
// Die Lagekarte öffnet ESAS über den Asset-Proxy. Im Film zeigt dieselbe Adresse das Bildschirmfoto der Lagekarte.
async function openLagekarte(page) {
  const src = await asset("lagekarte.png");
  await page.route(url => url.pathname.startsWith("/api/assetproxy/"), route => route.fulfill({
    contentType:"text/html; charset=utf-8",
    body:'<!doctype html><html lang="de"><head><meta charset="utf-8"><title>Lagekarte</title><style>html,body{margin:0;height:100%;background:#fff}'+
      'img{display:block;width:100%;height:100%;object-fit:contain;object-position:top left}</style></head><body><img id="lagekarte-bild" alt="Lagekarte" src="'+src+'"></body></html>',
  }));
  await page.getByRole("button",{name:"Lagekarte",exact:true}).hover();
  await wait(BEFORE_ACTION_MS);
  await page.goto(LAGEKARTE_URL);
  await expect(page.locator("#lagekarte-bild")).toBeVisible({timeout:15000});
  await wait(2500);
}
// Mauszeiger auf einen Punkt des Lagekartenbildes (Bildkoordinaten 1915 × 914) bewegen.
async function lagekarteHover(page, x, y) {
  const b = await page.locator("#lagekarte-bild").boundingBox();
  const scale = Math.min(b.width / LAGEKARTE_BILD.width, b.height / LAGEKARTE_BILD.height);
  await page.mouse.move(b.x + x * scale, b.y + y * scale, { steps:15 });
  await wait(900);
}
// ETB-Eintrag durch S3 (Information intern, mit Begründung)
async function etbEntry(page, step, speechOpen, speechFill, speechSave, information, notes) {
  await step(speechOpen, async () => {
    await page.goto("/#/protokolle"); await page.reload();
    await click(page.getByRole("button",{name:"ETB öffnen"}));
    await expect(page.getByRole("dialog",{name:"Einsatztagebuch – Einträge"})).toBeVisible();
  });
  const form = page.locator('form[aria-labelledby="etb-entry-title"]');
  await step(speechFill, async () => {
    await form.scrollIntoViewIfNeeded();
    await select(form.getByLabel("Richtung"), "intern");
    await fill(form.locator("#etb-new-information"), information);
    await fill(form.getByLabel("Anmerkungen / Gründe"), notes);
  });
  await step(speechSave, async () => {
    const post = page.waitForResponse(r => /\/api\/protokolle\/etb\/entries(?:\?|$)/.test(r.url()) && r.request().method() === "POST");
    await click(form.getByRole("button",{name:"ETB-Eintrag speichern"}));
    const response = await post;
    expect(response.ok(), await response.text()).toBe(true);
    // „Vorhandene Einträge“ ist standardmäßig eingeklappt: aufklappen, damit der neue Eintrag sichtbar ist.
    const dialog = page.getByRole("dialog",{name:"Einsatztagebuch – Einträge"});
    const list = dialog.getByRole("button",{name:/Vorhandene Einträge/});
    if (await list.getAttribute("aria-expanded") === "false") await click(list);
    await expect(dialog.getByText(information).first()).toBeVisible({timeout:15000});
  });
}
// Allgemeine Kontakte pflegt S6 (laut SKKM zuständig); für die Filme vor der Aufnahme angelegt.
const BEISPIELKONTAKTE = [
  { display_name:"Bauhof Feldkirchen", role_function:"Bauhof", organization:"Stadtgemeinde Feldkirchen", channels:[{type:"phone",value:"+43 4276 0000 10",label:"Bereitschaft"},{type:"email",value:"bauhof@example.invalid",label:"Dienst"}] },
  { display_name:"Bezirkshauptmannschaft Feldkirchen", role_function:"Katastrophenschutz", organization:"BH Feldkirchen", channels:[{type:"phone",value:"+43 4276 0000 20",label:"Journaldienst"},{type:"email",value:"kats@example.invalid",label:"Dienst"}] },
  { display_name:"Landeswarnzentrale Kärnten", role_function:"Warnzentrale", organization:"Land Kärnten", channels:[{type:"phone",value:"+43 463 0000 30",label:"24 h"},{type:"email",value:"lawz@example.invalid",label:"Dienst"}] },
  { display_name:"Rotes Kreuz Bezirksstelle", role_function:"Sanitätsdienst", organization:"Rotes Kreuz Feldkirchen", channels:[{type:"phone",value:"+43 4276 0000 40",label:"Einsatzleitung"},{type:"email",value:"rk@example.invalid",label:"Dienst"}] },
];
// Kontaktfelder mit vorhandenen Werten sind eine Auswahlliste („— Funktion wählen —“); ein neuer Wert
// wird über „— Anderen Wert eingeben —“ als Text erfasst.
async function comboFill(page, placeholder, value) {
  const list = page.locator("select").filter({has:page.locator("option",{hasText:"— "+placeholder+" wählen —"})});
  if (await list.count()) await select(list.first(), "__custom__");
  await fill(page.getByPlaceholder(placeholder,{exact:true}), value);
}
async function seedContacts(browser) {
  const s6 = await asRole(browser, "S6");
  try {
    const list = await s6.api.get("/api/contacts");
    expect(list.ok(), await list.text()).toBe(true);
    const have = new Set(((await list.json()).items || []).map(c => c.display_name));
    for (const c of BEISPIELKONTAKTE) {
      if (have.has(c.display_name)) continue;
      const r = await s6.api.post("/api/contacts", { data:{ ...c, notes:"", is_active:true, visible_roles:[] } });
      expect(r.ok(), await r.text()).toBe(true);
    }
  } finally { await s6.close(); }
}

// ---------------------------------------------------------------------------
// Themenfilme. Vor jeder Aufnahme steht im Schnitt die Anfangsanimation mit der laut SKKM zuständigen
// Stabsstelle (person_scenes.INTRO). Die Sprechertexte beschreiben nur die tatsächliche Bedienung.
// ---------------------------------------------------------------------------
test("01 – Anmeldung und Navigation", async ({ browser }, testInfo) => {
  await record(browser, testInfo, "01-anmeldung", async (page, api, step) => {
    const account = user("S4");
    await step("Rufen Sie ESAS im Browser auf. Die Anmeldeseite erscheint. Die persönliche Anmeldung sorgt dafür, dass Sie in Ihrer eigenen Stabsfunktion arbeiten.", async () => {
      await page.goto("/user-login");
      await expect(page.getByRole("heading", { name: "Anmeldung" })).toBeVisible();
    });
    await step("Geben Sie Benutzernamen und persönliches Passwort ein. Das Passwort bleibt verdeckt.", async () => {
      await fill(page.locator('input[autocomplete="username"]'), account.username);
      await fill(page.locator('input[autocomplete="current-password"]'), account.password);
    });
    await step("Login öffnet die Aufgabenübersicht der eigenen Stabsstelle, hier S4. Prüfen Sie oben die angezeigte Rolle, bevor Sie einen Auftrag bearbeiten.", async () => {
      await click(page.getByRole("button", { name: "Login", exact: true }));
      await expect(page.getByRole("heading", { name: "Aufgaben" })).toBeVisible();
      await expect(page.getByLabel("Rolle auswaehlen")).toHaveValue("S4");
      setRecordedRole(api, "S4");
    });
    await step("Rechts unten führt M zur Meldestelle. Welche Funktionen sichtbar sind, hängt von den Rechten Ihrer Rolle ab.", async () => {
      await click(page.getByRole("button", { name: "Zur Meldestelle" }));
      await expect(page).toHaveURL(/#\/protokoll/);
      await expect(page.getByRole("button", { name: "+ Eintrag anlegen" })).toBeVisible();
    });
    await step("Die Schaltfläche i öffnet die Bedienungsanleitung als PDF. Die Schaltflächen am rechten Rand führen zu den einzelnen Fachbereichen.", async () => {
      await page.getByRole("link", { name: "Hilfe – Meldestelle/Protokoll" }).hover();
    });
  });
});

test("02 – Einsatzstellenübersicht", async ({browser}, ti) => {
  await record(browser, ti, "02-einsatzstellen", async (page,api,step) => {
    await loginAs(api,"S2");
    const nord = await createCard(api,"Abschnitt Nord","section");
    await createCard(api,"Bereitstellungsraum Bauhof","area");
    const bach = await createCard(api,"Überflutung Bachgasse","incident",{typ:"Hochwasser",ort:"Feldkirchen in Kärnten",lat:46.7236,lng:14.0937});
    await assignVehicle(api, bach, "TLF Feldkirchen", 6);
    await assignVehicle(api, nord, "KDO Feldkirchen", 2);
    const mode = page.getByRole("switch",{name:"Ansicht Stab / BAWZ"});
    await step("Die Einsatzstellenübersicht hat drei Spalten: Neu, In Bearbeitung und Erledigt. Neu bedeutet noch nicht begonnen, In Bearbeitung zeigt laufende Einsätze, Erledigt abgeschlossene. S3 hält damit den Bearbeitungsstand jeder Einsatzstelle aktuell.",async()=>{
      await board(page); await expect(page.getByText("Abschnitt Nord",{exact:true})).toBeVisible();
    });
    await step("Die Zähler im Kopf zeigen Karten, Fahrzeuge und Mannschaft. Diese Stärkenübersicht ist die Grundlage für S1. S2 übernimmt die Einsatzstellen in das Lagebild.",async()=>{
      await page.locator("header, section").first().hover();
    });
    await step("Die Stab-Ansicht zeigt Abschnitte und freie Bereiche. Die Ansicht BAWZ zeigt zusätzlich jede einzelne Einsatzstelle.",async()=>{
      await click(mode); await expect(mode).toHaveAttribute("aria-checked","true");
      await expect(page.getByText("Überflutung Bachgasse",{exact:true})).toBeVisible();
    });
    await step("Mit der Suche grenzen Sie die sichtbaren Kacheln ein. Der Filter ändert keine Einsatzdaten.",async()=>{
      await fill(page.locator("#boardSearch"),"Bachgasse");
      await expect(page.getByText("Überflutung Bachgasse",{exact:true})).toBeVisible();
    });
    await step("Leeren Sie die Suche und wechseln Sie zurück zur Stab-Ansicht, wenn Sie den Überblick über die Abschnitte benötigen.",async()=>{
      await fill(page.locator("#boardSearch"), ""); await click(mode);
      await expect(mode).toHaveAttribute("aria-checked","false");
    });
  });
});

test("03 – Einsatzstellen und Abschnitte", async ({browser},ti) => {
  await record(browser,ti,"03-abschnitte",async(page,api,step)=>{
    await loginAs(api,"S2");
    await step("S3 gliedert den Einsatzraum in Abschnitte. In ESAS legen Sie einen Abschnitt über den Plus-Button als organisatorische Kachel an. Ein Abschnitt bündelt mehrere Einsatzstellen oder freie Bereiche unter einer gemeinsamen Führung.",async()=>{
      await board(page); await click(page.getByRole("button",{name:"Einsatz anlegen"}));
      await select(page.getByLabel("Kachelart"), "section");
    });
    await step("Die Bezeichnung ist Pflicht. Eine Farbe erleichtert die Zuordnung. Mit Anlegen speichern Sie die neue Abschnittskachel.",async()=>{
      await fill(page.getByPlaceholder("z. B. Abschnitt Nord"),"Abschnitt Süd");
      await click(page.getByRole("button",{name:"Anlegen",exact:true}));
      await expect(page.getByText("Abschnitt Süd",{exact:true})).toBeVisible();
    });
    await step("Freie Bereiche legt S2 an, zum Beispiel einen Bereitstellungsraum für Kräfte, die noch keinen Einsatz haben, oder eine Reserve. Wählen Sie die Bereichsart und den Abschnitt, dem der Bereich zugeordnet wird.",async()=>{
      await click(page.getByRole("button",{name:"Einsatz anlegen"}));
      await select(page.getByLabel("Kachelart"), "area");
      await select(page.getByLabel("Bereichsart"), "Bereitstellungsraum");
      await fill(page.getByPlaceholder("z. B. Bereitstellungsraum"),"Bereitstellungsraum Bauhof");
      const modal=page.locator("form").filter({has:page.getByRole("heading",{name:"Einsatzkachel anlegen"})});
      const sectionSelect=modal.locator("select").filter({has:page.locator('option', {hasText:"— Abschnitt auswählen —"})});
      const sectionOption=sectionSelect.locator("option").filter({hasText:"Abschnitt Süd"});
      await expect(sectionOption).toHaveCount(1);
      await select(sectionSelect, await sectionOption.getAttribute("value"));
    });
    await step("Die Zuordnung wird beim Anlegen gespeichert. Die Kachel erscheint in der Spalte Neu. S2 sieht die neue Gliederung sofort im Lagebild. S1 weist dem Bereitstellungsraum später Einheiten zu.",async()=>{
      await click(page.getByRole("button",{name:"Anlegen",exact:true}));
      await expect(page.getByText("Bereitstellungsraum Bauhof",{exact:true}).first()).toBeVisible();
    });
    await step("Mit dem Pfeil weiter verschieben Sie die Kachel in die nächste Spalte. Die Statusänderung dokumentiert den Bearbeitungsfortschritt.",async()=>{
      const k=tile(page,"Bereitstellungsraum Bauhof").first(); await k.hover();
      await click(k.getByTitle("weiter"));
      await expect(page.getByText("Bereitstellungsraum Bauhof",{exact:true}).first()).toBeVisible();
    });
  });
});

test("04 – Fahrzeuge und Mannschaft",async({browser},ti)=>{
  await grantRoleApps(browser,"S1",{personal:"edit"});
  await enableWorkplace(browser,"S1",["forces","sections","tasks","messages"]);
  await record(browser,ti,"04-kraefte",async(page,api,step)=>{
    await loginAs(api,"S2");
    const sec=await createCard(api,"Abschnitt West","section");
    const area=await createCard(api,"Pumpenplatz Tiebelbrücke","area");
    const link=await api.patch("/api/cards/"+area.id,await cardOptions(api,area.id,{areaCardId:sec.id}));
    expect(link.ok(),await link.text()).toBe(true);
    await assignVehicle(api, sec, "KDO Steuerberg", 2, "FF Steuerberg");
    await assignVehicle(api, area, "TLF Steuerberg", 6, "FF Steuerberg");
    await createCard(api,"Bereitstellungsraum Bauhof","area");
    const freeUnit = await api.post("/api/vehicles", await operationalOptions(api, { ort:"FF Feldkirchen", label:"TLF Feldkirchen", mannschaft:6 }));
    expect(freeUnit.ok(), await freeUnit.text()).toBe(true);
    await step("Links sind die Feuerwehren mit ihren Fahrzeugen gruppiert. S3 disponiert ganze Feuerwehren oder einzelne Fahrzeuge zu den Einsatzkacheln. Hier sind zwei Fahrzeuge bereits zugeordnet.",async()=>{
      await board(page); await expect(page.getByText("Abschnitt West",{exact:true})).toBeVisible();
    });
    const k=tile(page,"Abschnitt West");
    await step("Die Abschnittskachel summiert die direkt zugewiesenen Kräfte und die Kräfte der zugeordneten Bereiche. Die Gesamtzähler zählen dasselbe Fahrzeug nicht doppelt. Aus diesen Zahlen führt S1 die Stärkenübersicht.",async()=>{
      await expect(k.getByTitle(/Fahrzeuge des Abschnitts/)).toContainText("2");
      await expect(k.getByTitle(/Mannschaft des Abschnitts/)).toContainText("8");
      await k.getByTitle(/Mannschaft des Abschnitts/).hover();
    });
    await step("Klicken Sie auf die Mannschaftszahl, um eine gemeldete Gesamtstärke zu korrigieren. Hier erhöhen wir sie von acht auf zehn.",async()=>{
      await click(k.getByTitle(/Mannschaft des Abschnitts/));
      await fill(k.getByRole("spinbutton",{name:"Abschnittsstärke gesamt"}),"10");
    });
    await step("Speichern übernimmt die neue Gesamtstärke. Die zugeordneten Fahrzeuge bleiben unverändert.",async()=>{
      await click(k.getByRole("button",{name:"Speichern"}));
      await expect(k.getByTitle(/Mannschaft des Abschnitts/)).toContainText("10");
    });
    await logoutRecorded(api); await loginAs(api,"S1");
    const forces = page.getByRole("region",{name:"Kräfteverwaltung"});
    const details = page.getByRole("region",{name:"Kräfte nach Zuordnung"});
    await step("Zum Bereitstellen von Kräften arbeitet S1 in seiner Arbeitsansicht. Links stehen die Feuerwehren mit ihren Einheiten, rechts die Räume. Meldet S4, dass eine Einheit im Bereitstellungsraum eingetroffen ist, verschiebt S1 sie dorthin.",async()=>{
      await page.goto("/#/arbeitsplatz/S1"); await page.reload();
      await wait(2500);
      console.log("DIAG-S1 url="+page.url()+" workplaces="+JSON.stringify(await (await api.get("/api/workplaces")).json())+" roles="+JSON.stringify(((await (await api.get("/api/user/roles")).json()).roles||[]).filter(r=>r.id==="S1"))+" me="+JSON.stringify(await (await api.get("/api/user/me")).text()).slice(0,300)+" body="+JSON.stringify((await page.locator("body").innerText()).slice(0,400)));
      await expect(forces).toBeVisible(); await expect(details).toBeVisible();
      await fill(forces.getByRole("searchbox",{name:"Kräfte suchen"}),"TLF Feldkirchen");
    });
    await step("Ziehen Sie die Einheit auf den Bereitstellungsraum. Die Zuordnung der Einheit zeigt danach den Raum.",async()=>{
      const row = forces.getByRole("row").filter({hasText:"TLF Feldkirchen"});
      await dragTo(page,row.getByText("TLF Feldkirchen",{exact:true}),details.getByText("Bereitstellungsraum Bauhof",{exact:true}).first());
      await expect(row).toContainText("Bereitstellungsraum");
    });
  });
});

test("05 – Neue eingehende Meldung", async ({ browser }, testInfo) => {
  await record(browser, testInfo, "05-meldestelle", async (page, api, step) => {
    await loginAs(api,"MS");
    await step("Die Meldestelle öffnet die Meldungsübersicht. Eine eingehende Meldung kommt von außerhalb des Stabes. Die Meldestelle dokumentiert sie, damit der Vorgang nachvollziehbar bleibt.", async () => {
      await page.goto("/#/protokoll");
      await expect(page.getByRole("button", { name: "+ Eintrag anlegen" })).toBeEnabled();
    });
    await step("Mit + Eintrag anlegen öffnen Sie das Meldeformular. Die Protokollnummer vergibt ESAS beim Speichern.", async () => {
      await click(page.getByRole("button", { name: "+ Eintrag anlegen" }));
      await expect(page.getByRole("button", { name: "Speichern", exact: true })).toBeEnabled();
    });
    await step("Wählen Sie beim Typ Info. Im Feld Von tragen Sie die meldende Stelle ein, im Feld Kanal den Übermittlungsweg, zum Beispiel Funk. Wählen Sie die Richtung Eingang und prüfen Sie Datum und Uhrzeit.", async () => {
      await check(page.locator('input[name="infoTyp"][value="Information"]'));
      await fill(page.locator('input[name="anvonName"]'), "FF Feldkirchen");
      await fill(page.locator('input[name="kanalNr"]'), "Funk");
      await check(page.locator('input[name="richtung"][value="ein"]'));
    });
    const text = "Wasser steigt in der Bachgasse. Sandsäcke werden benötigt.";
    await step("Unter Information oder Auftrag tragen Sie die Meldung kurz, eindeutig und vollständig ein.", async () => {
      const area = infoField(page);
      await fill(await area.count() ? area : page.locator('[contenteditable="true"]').first(), text);
    });
    await step("Unter Ergeht an markieren Sie immer den Leiter des Stabes. Je nach Vereinbarung wählt die Meldestelle weitere Sachgebiete vor oder der Leiter legt sie fest. Er kontrolliert die Zuordnung und korrigiert sie bei Bedarf.", async () => {
      await check(page.locator('input[name="ergehtAn"][value="LtStb"]'));
      await check(page.locator('input[name="ergehtAn"][value="S2"]'));
      await check(page.locator('input[name="ergehtAn"][value="S4"]'));
    });
    await step("Speichern Sie die Meldung. In der Meldungsübersicht erscheint der Eintrag mit seiner Nummer.", async () => {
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

// Beispielbild eines Meldezettels mit Passmarken; Handschrift als Schreibschrift dargestellt.
const ZETTEL_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="840" height="1188" viewBox="0 0 840 1188">'
  + '<rect width="100%" height="100%" fill="#fff"/>'
  + ['20,20','784,20','20,1132','784,1132'].map(p=>'<rect x="'+p.split(",")[0]+'" y="'+p.split(",")[1]+'" width="36" height="36" fill="#000"/>').join("")
  + '<text x="420" y="110" font-family="sans-serif" font-size="34" font-weight="bold" text-anchor="middle">MELDUNG / INFORMATION / AUFTRAG</text>'
  + '<rect x="70" y="160" width="700" height="80" fill="none" stroke="#000"/><text x="85" y="190" font-family="sans-serif" font-size="20">Von / An</text>'
  + '<text x="240" y="222" font-family="cursive" font-style="italic" font-size="34" fill="#1d3f8f">FF Steuerberg</text>'
  + '<rect x="70" y="260" width="700" height="420" fill="none" stroke="#000"/><text x="85" y="290" font-family="sans-serif" font-size="20">Information / Auftrag</text>'
  + '<text x="100" y="350" font-family="cursive" font-style="italic" font-size="34" fill="#1d3f8f">Wasserstand an der Tiebel steigt,</text>'
  + '<text x="100" y="400" font-family="cursive" font-style="italic" font-size="34" fill="#1d3f8f">Keller in der Bachgasse überflutet.</text>'
  + '<rect x="70" y="700" width="700" height="90" fill="none" stroke="#000"/><text x="85" y="730" font-family="sans-serif" font-size="20">Ergeht an:  LtStb  S1  S2  S3  S4  S5  S6</text>'
  + '</svg>';

test("06 – Meldezettel scannen",async({browser},ti)=>{
  await record(browser,ti,"06-scan",async(page,api,step)=>{
    await loginAs(api,"MS");
    const id="scan-beispiel", nachtrag="scan-nachtrag";
    const item={id,kind:"blank",status:"ready",origin:"scanner",createdAt:Date.now(),createdBy:{label:"Meldestelle"},
      prefill:{kind:"blank",infoTyp:"Information",richtung:"ein",ergehtAn:["LtStb","S2"]},
      handwritten:["anvon","information"],fields:{anvon:{label:"Von",crop:"von.png"},information:{label:"Information/Auftrag",crop:"info.png"}},
      ai:{status:"done",suggestions:{anvon:{text:"FF Steuerberg"},information:{text:"Wasserstand an der Tiebel steigt, Keller in der Bachgasse überflutet.",error:"Teilvorschlag"}}}};
    const supplement={id:nachtrag,kind:"entry",nr:12,recipient:"S2",status:"ready",origin:"upload",createdAt:Date.now(),createdBy:{label:"Meldestelle"},handwritten:["massnahmen"],ai:{status:"done"}};
    await page.route("**/api/scan/config",r=>r.fulfill({json:{ok:true,enabled:true,canScan:true,scanner:"Scanner Meldestelle",source:"Feeder"}}));
    await page.route("**/api/scan/inbox",r=>r.fulfill({json:{ok:true,items:[item,supplement]}}));
    await page.route("**/api/scan/inbox/"+id,r=>r.fulfill({json:{ok:true,item}}));
    await page.route("**/api/scan/inbox/*/image*",r=>r.fulfill({contentType:"image/svg+xml",body:ZETTEL_SVG}));
    await step("Die Meldestelle öffnet den Scan-Eingang. Eingelesen werden nur Meldezettel mit Passmarken, das sind die schwarzen Quadrate in den Ecken. An ihnen richtet ESAS das Blatt aus und findet die Felder.",async()=>{
      await page.goto("/#/protokoll/scan");
      await expect(page.getByRole("button",{name:"Dateien hochladen"})).toBeEnabled();
    });
    await step("Am Netzwerkscanner wählen Sie die Quelle: Einzug für mehrere Blätter oder Glas für ein einzelnes Blatt. Meldezettel scannen startet das Einlesen. Ohne Scanner laden Sie JPEG-, PNG- oder PDF-Dateien über Dateien hochladen.",async()=>{
      await page.getByRole("button",{name:"Meldezettel scannen"}).hover(); await wait(900);
      await page.getByRole("button",{name:"Dateien hochladen"}).hover();
    });
    await step("Jeder eingelesene Zettel erscheint als Karte. Ein Leerformular wird als neuer Eintrag angeboten. Ein bereits gedruckter Meldezettel trägt einen QR-Code und wird als Ergänzung seiner bestehenden Meldung erkannt, hier Meldung zwölf. So entsteht keine zweite Protokollnummer.",async()=>{
      await expect(page.getByText("Leerformular – neuer Eintrag")).toBeVisible();
      await page.getByText(/Ergänzung zu Meldung NR 12/).hover();
    });
    await step("Die Karte zeigt, wie viele Felder Handschrift enthalten und ob die Texterkennung fertig ist. Öffnen Sie das Leerformular.",async()=>{
      await click(page.getByRole("button",{name:"Öffnen",exact:true}).first());
      await expect(page.getByText(/Eingescannter Meldezettel/)).toBeVisible();
    });
    await step("Links sehen Sie das eingescannte Original, im Formular die erkannten Angaben. Eindeutige Werte sind bereits eingetragen, etwa der Absender. Unsichere Erkennungen bleiben als Teilvorschlag neben dem Feld stehen.",async()=>{
      await expect(page.getByText(/Teilvorschlag:/)).toBeVisible();
      await page.getByText(/Teilvorschlag:/).hover();
    });
    await step("Vergleichen Sie jeden Vorschlag Wort für Wort mit dem Original. Übernehmen fügt den Teilvorschlag in das Feld ein. Fehler korrigieren Sie direkt im Formular.",async()=>{
      await click(page.getByRole("button",{name:"Übernehmen",exact:true}));
      await expect(page.getByRole("button",{name:"Übernehmen",exact:true})).toHaveCount(0);
    });
    await step("Ergänzen Sie fehlende Angaben wie den Kanal und prüfen Sie Ergeht an. Die Protokollnummer wird nie aus der Handschrift übernommen; sie vergibt ESAS.",async()=>{
      await fill(page.locator('input[name="kanalNr"]'),"Bote");
      await page.locator('input[name="ergehtAn"][value="LtStb"]').hover();
    });
    await step("Erst Speichern legt den Protokolleintrag an. Der Scan wird dabei in der Dateiablage im Ordner Meldezettel-Scans abgelegt. Mit Verwerfen im Scan-Eingang entfernen Sie einen Fehlscan, ohne etwas ins Protokoll zu übernehmen.",async()=>{
      await page.getByRole("button",{name:"Speichern",exact:true}).hover();
    });
  });
});

test("07 – Spracheingabe",async({browser},ti)=>{
  await record(browser,ti,"07-sprache",async(page,api,step)=>{
    await loginAs(api,"MS");
    await page.route("**/api/speech/config",r=>r.fulfill({json:{ok:true,browser:true,browserRequireLocal:false,lang:"de-AT"}}));
    // Kein Sprachdienst und kein Mikrofon: das Erkennungsergebnis wird im Browser vorgegeben.
    await page.addInitScript(()=>{window.SpeechRecognition=class {
      start(){this.onstart?.();setTimeout(()=>{const result=[{transcript:"Wasserstand an der Tiebel steigt."}];result.isFinal=true;this.onresult?.({resultIndex:0,results:[result]});},250);}
      stop(){this.onend?.();}
      abort(){this.onend?.();}
    }});
    await step("Die Spracheingabe steht bei freigeschalteter Funktion im Meldetext und im Einsatztagebuch zur Verfügung. Die Schaltfläche Sprechen steht neben dem Textfeld.",async()=>{
      await formStart(page); await expect(page.getByRole("button",{name:"Sprechen",exact:true}).first()).toBeVisible();
    });
    await step("Setzen Sie den Cursor an die gewünschte Stelle und wählen Sie Sprechen. Der Browser benötigt dafür die Mikrofonfreigabe. Sprechen Sie deutlich und in ganzen Sätzen.",async()=>{
      await click(infoField(page)); await click(page.getByRole("button",{name:"Sprechen",exact:true}).first());
    });
    await step("Kontrollieren Sie den erkannten Text. Ortsnamen, Zahlen und Uhrzeiten vergleichen Sie besonders genau. Mit Stopp beenden Sie die Aufnahme und korrigieren Fehler direkt im Textfeld.",async()=>{
      const stop=page.getByRole("button",{name:"Stopp",exact:true}).first();
      if(await stop.isVisible()) await click(stop);
      await fill(infoField(page),"Wasserstand an der Tiebel steigt. Pegel wird beobachtet.");
    });
    await step("Je nach Freigabe lassen sich auch Audiodateien umschreiben. Das Ergebnis prüfen Sie und übernehmen oder verwerfen es bewusst. Gespeichert wird wie bei jeder Meldung.",async()=>{
      await page.getByRole("button",{name:"Speichern",exact:true}).hover();
    });
  });
});

test("08 – Aufgabenübersicht",async({browser},ti)=>{
  await record(browser,ti,"08-aufgaben",async(page,api,step)=>{
    await loginAs(api,"S4");
    const title="Sandsäcke zur Bachgasse bringen";
    await step("In der Aufgabenübersicht führt jede Stabsstelle ihre eigenen Aufträge. Die Spalten Neu, In Bearbeitung und Erledigt zeigen den Fortschritt. Der Status soll immer der tatsächlichen Arbeit entsprechen.",async()=>{
      await page.goto("/aufgaben"); await page.reload(); await expect(page.getByRole("heading",{name:"Aufgaben"})).toBeVisible();
    });
    await step("Plus Neu öffnet einen Auftrag. Tragen Sie einen kurzen Titel, den Typ und eine aussagekräftige Notiz mit Rückmeldezeit ein. Der Titel erscheint später auf der Aufgabenkarte.",async()=>{
      await click(page.getByRole("button",{name:"+ Neu",exact:true}));
      const form=page.locator("form").filter({has:page.getByRole("button",{name:"Anlegen",exact:true})});
      await fill(form.locator("label",{hasText:"Titel"}).locator("input"),title);
      await fill(form.locator("label",{hasText:/^Typ/}).locator("input"),"Material");
      await fill(form.locator("textarea"),"200 Sandsäcke vom Bauhof zur Bachgasse. Rückmeldung bis 16 Uhr.");
    });
    await step("Mit Anlegen speichern Sie. Die neue Aufgabenkarte erscheint unter Neu.",async()=>{
      await click(page.getByRole("button",{name:"Anlegen",exact:true}));
      await expect(aufgabenKarte(page,title)).toBeVisible();
    });
    await step("Wenn die Arbeit beginnt, klicken Sie auf den Statuspfeil. Die Karte wechselt nach In Bearbeitung.",async()=>{
      const k=aufgabenKarte(page,title); await k.hover(); await click(k.getByTitle("Status weiter"));
      await expect(page.locator('section[id="In Bearbeitung"]').getByText(title,{exact:true})).toBeVisible();
    });
    await step("Nach der Erledigung klicken Sie erneut auf den Pfeil und bestätigen die Sicherheitsabfrage. Der Auftrag ist abgeschlossen.",async()=>{
      page.once("dialog",d=>d.accept()); const k=aufgabenKarte(page,title); await k.hover(); await click(k.getByTitle("Status weiter"));
      await expect(page.locator('section[id="Erledigt"]').getByText(title,{exact:true})).toBeVisible();
      await expect.poll(async () => (await listAufgaben(api,"S4")).find(x=>x.title===title)?.status).toBe("Erledigt");
    });
    await step("Über Meldung aus Aufgabe erstellen bereiten Sie die Rückmeldung an den Auftraggeber mit den Aufgabendaten vor. Sie läuft wie jede Meldung über die Meldestelle.",async()=>{
      await aufgabenKarte(page,title).hover();
      const action=aufgabenKarte(page,title).getByTitle("Meldung aus Aufgabe erstellen");
      if(await action.isVisible()) await action.hover();
    });
  });
});

test("09 – Einsatzposition und Lagekarte",async({browser},ti)=>{
  await record(browser,ti,"09-lagekarte",async(page,api,step)=>{
    await loginAs(api,"S2");
    const card=await createCard(api,"Wasserversorgung Bachgasse","incident",{typ:"Wassertransport/Wasserversorgung",ort:"Bachgasse, Feldkirchen in Kärnten",lat:46.7236,lng:14.0937});
    await assignVehicle(api, card, "TLF Feldkirchen", 6);
    await step("In der Ansicht BAWZ zeigt die Einsatzstellenübersicht jede Einsatzstelle. Jede Einsatzkachel hat einen Einsatzort. Über Ort in Karte öffnen sehen Sie die Position des Einsatzes, die zugeordneten Fahrzeuge und weitere aktive Einsätze.",async()=>{
      await board(page); await bawz(page);
      const k=tile(page,"Wasserversorgung Bachgasse"); await k.hover(); await click(k.getByTitle("Ort in Karte öffnen").first());
      await expect(page.getByText(/Karte:.*weitere Einsätze/)).toBeVisible();
      await showKachelKarte(page);
      await wait(2500);
    });
    await step("Vergleichen Sie die Markierung mit der bekannten Einsatzadresse. Wer bearbeiten darf, zieht die Markierung an die genaue Stelle; die Position wird gespeichert. Eine falsche Position führt zu falschen Zuordnungen.",async()=>{
      await expect(page.getByRole("button",{name:"Schließen",exact:true})).toBeVisible();
      const marker = await kachelKartePoint(page, 440, 299);
      await page.mouse.move(marker.x, marker.y, { steps:15 }); await wait(1200);
    });
    await step("Schließen führt zurück zur Übersicht. Das Lagebild selbst führt S2 in der Lagekarte. Sie öffnet sich über die Schaltfläche Lagekarte im Kopfbereich.",async()=>{
      await click(page.getByRole("button",{name:"Schließen",exact:true}));
      await expect(page.getByText("Wasserversorgung Bachgasse",{exact:true})).toBeVisible();
      await page.getByRole("button",{name:"Lagekarte",exact:true}).hover();
    });
    await step("Die Lagekarte zeigt den gesamten Einsatzraum. Im ESAS-Bedienfeld blenden Sie Einsätze, Fahrzeuge, Wetterwarnungen, Messstationen und Pegel ein oder aus. Die Einsätze kommen direkt aus der Einsatzstellenübersicht.",async()=>{
      await openLagekarte(page);
      await lagekarteHover(page, 60, 382); await lagekarteHover(page, 64, 430); await lagekarteHover(page, 70, 453);
    });
    await step("Mit den Zeichenwerkzeugen der Lagekarte ergänzt S2 Sperren, Abschnittsgrenzen und taktische Zeichen. So entsteht das gemeinsame Lagebild für den ganzen Stab.",async()=>{
      await lagekarteHover(page, 31, 32); await lagekarteHover(page, 31, 72); await lagekarteHover(page, 31, 112);
      await lagekarteHover(page, 900, 450);
    });
  });
});

test("10 – Wetterinformationen und Pegel",async({browser},ti)=>{
  await record(browser,ti,"10-wetter-pegel",async(page,api,step)=>{
    await loginAs(api,"S2");
    await page.route("**/api/weather/alerts",r=>r.fulfill({json:{enabled:true,sound:false,updatedAt:new Date().toISOString(),attribution:"Beispielwarnung",warnings:[{key:"starkregen",level:2,levelName:"Orange",typeName:"Starkregen",active:true,start:new Date().toISOString(),end:new Date(Date.now()+6*3600000).toISOString(),gemeinden:["Feldkirchen in Kärnten"],text:"Ergiebiger Regen, bis 60 Liter pro Quadratmeter in 12 Stunden.",recommendations:"Bäche und Durchlässe beobachten; Keller sichern."}]}}));
    await step("S2 beschafft Wetter- und Pegelinformationen für das Lagebild. Wetterwarnungen zeigt ESAS im Kopfbereich mit Anzahl und Farbe der höchsten Warnstufe an.",async()=>{
      await board(page); await expect(page.getByRole("button",{name:"Wetterwarnungen"})).toBeVisible();
    });
    await step("Klicken Sie auf die Warnung. Lesen Sie Warnstufe, Gültigkeit, betroffene Gemeinde, Text und Empfehlungen. Das Öffnen markiert die Warnung als gesehen.",async()=>{
      await click(page.getByRole("button",{name:"Wetterwarnungen"}));
      await expect(page.getByText(/Starkregen/).first()).toBeVisible();
    });
    await step("In der Lagekarte blenden Sie im ESAS-Bedienfeld Wetterwarnungen, Messstationen und Pegel ein. Gewarnte Gemeinden sind nach Warnstufe eingefärbt.",async()=>{
      await click(page.getByRole("button",{name:"schließen",exact:true}));
      await openLagekarte(page);
      await lagekarteHover(page, 88, 580); await lagekarteHover(page, 120, 602); await lagekarteHover(page, 820, 260);
    });
    await step("Die Pegelsymbole zeigen Wasserstand oder Abfluss mit Trendpfeil: steigend, fallend oder gleichbleibend. Prüfen Sie Messzeit, Hochwasserstufe und Entwicklung; ein alter Messwert ist keine aktuelle Lage.",async()=>{
      await lagekarteHover(page, 80, 775); await lagekarteHover(page, 1008, 521); await lagekarteHover(page, 1195, 663);
      await wait(1500);
    });
    await logoutRecorded(api); await loginAs(api,"S3");
    await etbEntry(page, step,
      "Dokumentiert wird die Wetter- und Pegellage im Einsatztagebuch. Das Einsatztagebuch führt S3. Er öffnet unter Protokolle das ETB.",
      "Mit Aktuelle Wetter- und Pegeldaten laden übernimmt S3 Messwerte direkt. Eine eigene Beurteilung schreibt er als neuen Eintrag: Richtung intern, die Information und die Begründung.",
      "ETB-Eintrag speichern hält die Beurteilung mit Zeit und Verfasser fest. Der Eintrag erscheint unter Vorhandene Einträge.",
      "Wetterwarnung Starkregen Stufe Orange für Feldkirchen. Pegel Tiebel steigend.",
      "Lage laufend beobachten; Bereitschaft Bauhof verständigt.");
  });
});

test("11 – Geschäftsbuch und Einsatztagebuch",async({browser},ti)=>{
  await record(browser,ti,"11-protokolle",async(page,api,step)=>{
    await loginAs(api,"S3");
    await step("Unter Protokolle stehen Geschäftsbuch, Einsatztagebuch und Journale bereit. Das Geschäftsbuch führt die Meldestelle, es dokumentiert den gesamten Meldeverkehr. Das Einsatztagebuch führt S3.",async()=>{
      await page.goto("/#/protokolle"); await expect(page.getByRole("heading",{name:"Protokolle",exact:true})).toBeVisible();
      await expect(page.getByRole("heading",{name:"Einsatztagebuch (ETB)"})).toBeVisible();
    });
    await step("Mit CSV und Excel laden Sie Geschäftsbuch und Meldungshistorie herunter, zum Beispiel für die Nachbereitung.",async()=>{
      await page.getByRole("heading",{name:/Geschäftsbuch/}).first().hover();
    });
    await etbEntry(page, step,
      "ETB öffnen zeigt die vorhandenen Einträge und Übernahmevorschläge, etwa aus Meldungen oder Einsatzstellen. S3 prüft die Vorschläge und übernimmt die wichtigen.",
      "Wichtige Ereignisse, Lageentwicklungen, Entscheidungen und Maßnahmen schreibt S3 als neuen Eintrag. Bei intern setzt ESAS den Absender automatisch. Unter Anmerkungen hält S3 die Gründe fest.",
      "ETB-Eintrag speichern übernimmt den Eintrag mit Nummer, Zeit und Verfasser. Einträge werden nicht gelöscht; eine Korrektur verweist auf die ursprüngliche Nummer.",
      "Leiter des Stabes ordnet Abschnitt Süd für die Bachgasse an.",
      "Mehrere Einsatzstellen im selben Bereich; gemeinsame Führung erforderlich.");
    await step("Unter Vorhandene Einträge sehen Sie alle Einträge in zeitlicher Reihenfolge. Anhänge werden in der Dateiablage im ETB-Ordner gespeichert.",async()=>{
      const b=page.getByRole("button",{name:/Vorhandene Einträge/});
      if(await b.getAttribute("aria-expanded")==="false") await click(b); else await b.hover();
    });
  });
});

test("12 – E-Mail-Postfach",async({browser},ti)=>{
  await seedContacts(browser);
  await record(browser,ti,"12-postfach",async(page,api,step)=>{
    await loginAs(api,"S4");
    const now=new Date().toISOString();
    const messages=[{id:"m1",subject:"Materialanforderung Sandsäcke",from:{name:"FF Steuerberg",address:"ff-steuerberg@example.invalid"},to:[{address:"s4@example.invalid"}],snippet:"Wir benötigen 200 Sandsäcke.",text:"Wir benötigen 200 Sandsäcke für die Bachgasse.",date:now,seen:false,attachments:[]},{id:"m2",subject:"Lieferschein Pumpen",from:{name:"Bauhof Feldkirchen",address:"bauhof@example.invalid"},to:[],snippet:"Lieferschein im Anhang.",text:"Lieferschein im Anhang.",date:now,seen:true,attachments:[]}];
    const sent=[];
    await page.route("**/api/mailbox",r=>r.fulfill({json:{mailboxes:[{role:"S4",own:true,displayName:"S4 Versorgung",address:"s4@example.invalid",canSend:true,canReceive:true,confirmBeforeSend:false}]}}));
    await page.route("**/api/mailbox/S4/messages?*",r=>r.fulfill({json:{items:new URL(r.request().url()).searchParams.get("folder")==="sent"?sent:messages,folderIds:messages.map(x=>x.id),unread:1}}));
    await page.route("**/api/mailbox/S4/messages/m1",r=>r.fulfill({json:{message:messages[0]}}));
    await page.route("**/api/mailbox/S4/template",r=>r.fulfill({json:{template:null}}));
    // Versand nur im Browser bestätigt: keine echte E-Mail
    await page.route("**/api/mailbox/S4/send",r=>{sent.push({id:"s1",subject:"Sandsäcke für die Bachgasse",from:{name:"S4 Versorgung",address:"s4@example.invalid"},to:[{name:"Bauhof Feldkirchen",address:"bauhof@example.invalid"}],snippet:"Bitte 200 Sandsäcke liefern.",date:new Date().toISOString(),seen:true,attachments:[{filename:"Lageplan_Bachgasse.pdf"}]});return r.fulfill({json:{ok:true}})});
    await step("Jede Stabsstelle hat ihr eigenes Postfach, hier S4. Links stehen die Ordner Eingang und Gesendet, in der Mitte die Nachrichten.",async()=>{
      await page.goto("/#/postfach"); await expect(page.getByRole("heading",{name:"Postfach"})).toBeVisible();
      await expect(page.getByText("Materialanforderung Sandsäcke",{exact:true})).toBeVisible();
    });
    await step("Klicken Sie auf eine Nachricht. Rechts stehen Absender, Empfänger, Datum, Text und Anhänge. Antworten und Ins Protokoll übernehmen stehen je nach Rechten zur Verfügung.",async()=>{
      await click(page.getByRole("button",{name:/Materialanforderung Sandsäcke/}));
      await expect(page.getByRole("heading",{name:"Materialanforderung Sandsäcke"})).toBeVisible();
    });
    await step("Für eine neue Nachricht wählen Sie plus Neue E-Mail. Den Absender setzt ESAS automatisch auf das Postfach Ihrer Stabsstelle.",async()=>{
      await click(page.getByRole("button",{name:"+ Neue E-Mail"}));
      await expect(page.getByPlaceholder(/Name oder Adresse tippen/)).toBeVisible();
    });
    await step("Im Feld An tippen Sie den Namen des Empfängers. ESAS schlägt passende Kontakte vor; mit Enter übernehmen Sie den Vorschlag. Die allgemeinen Kontakte pflegt S6.",async()=>{
      const to=page.getByPlaceholder(/Name oder Adresse tippen/);
      await click(to); await to.pressSequentially("Bauhof",{delay:TYPE_DELAY_MS});
      // Nur der Kontaktvorschlag („Name <Adresse>“), nicht die Nachricht des Bauhofs in der Liste.
      await expect(page.getByRole("button",{name:/Bauhof Feldkirchen <bauhof@/})).toBeVisible();
      await wait(700); await to.press("Enter");
      await expect(to).toHaveValue(/bauhof@example\.invalid/);
    });
    await step("Tragen Sie einen eindeutigen Betreff und den Text der Nachricht ein. Der Betreff erscheint beim Empfänger in der Nachrichtenliste. Der Text beschreibt das Anliegen so vollständig, dass keine Rückfrage nötig ist.",async()=>{
      await fill(page.getByLabel("Betreff"),"Sandsäcke für die Bachgasse");
      const editor=page.locator('[contenteditable="true"]').last();
      await click(editor); await editor.pressSequentially("Bitte 200 Sandsäcke bis 15 Uhr zur Bachgasse liefern. Lageplan im Anhang.",{delay:TYPE_DELAY_MS});
    });
    await step("Anhänge fügen Sie unter Anhänge hinzu: Vom PC wählt Dateien vom eigenen Rechner, Aus Dateiablage nimmt Dokumente aus der gemeinsamen Ablage. Erlaubt sind bis zu zehn Dateien mit zusammen fünfzehn Megabyte.",async()=>{
      const chooser=page.waitForEvent("filechooser");
      await click(page.getByText("Vom PC",{exact:true}));
      await (await chooser).setFiles({name:"Lageplan_Bachgasse.pdf",mimeType:"application/pdf",buffer:Buffer.from("%PDF-1.4\n%Lageplan\n")});
      await expect(page.getByText(/Lageplan_Bachgasse\.pdf/)).toBeVisible();
    });
    await step("Ins Protokoll Ausgang legt beim Senden zugleich einen Protokollausgang an. Senden verschickt die Nachricht; sie steht danach im Ordner Gesendet.",async()=>{
      await page.getByText("Ins Protokoll (Ausgang)").hover(); await wait(900);
      await click(page.getByRole("button",{name:"Senden",exact:true}));
      await expect(page.getByText("Gesendet.",{exact:true})).toBeVisible();
    });
  });
});

test("13 – Dateiablage",async({browser},ti)=>{
  await record(browser,ti,"13-dateiablage",async(page,api,step)=>{
    await loginAs(api,"S3");
    const folder="Lagepläne "+new Date().toISOString().slice(11,16).replace(":","");
    await step("Die Dateiablage ist der gemeinsame Arbeitsbereich für Dokumente. Jede Stabsstelle kann hier Ordner anlegen und Dateien ablegen. Links filtern Sie nach Stabsstelle, rechts sehen Sie den Ordnerinhalt.",async()=>{
      await page.goto("/#/dateien"); await expect(page.getByRole("heading",{name:"Dateiablage"})).toBeVisible();
    });
    await step("Für einen neuen Ordner wählen Sie in der Befehlsleiste Neu und dann Ordner.",async()=>{
      await click(page.getByTitle("Neu",{exact:true}));
      await click(page.getByRole("menu").getByRole("button",{name:/Ordner/}));
      await expect(page.getByPlaceholder("Name",{exact:true})).toBeVisible();
    });
    await step("Geben Sie einen aussagekräftigen Namen ein. Darunter legen Sie fest, welche Stabsstellen lesen oder schreiben dürfen. Die eigene Stabsstelle behält immer Lesen und Schreiben. Anlegen erstellt den Ordner.",async()=>{
      await fill(page.getByPlaceholder("Name",{exact:true}),folder);
      await click(page.getByRole("dialog").getByRole("button",{name:"Anlegen",exact:true}));
      await expect(page.locator("tr").filter({hasText:folder}).first()).toBeVisible();
    });
    await step("Ein Klick auf den Ordner öffnet ihn. Der Pfad oben zeigt, wo Sie sich befinden.",async()=>{
      await click(page.locator("tr").filter({hasText:folder}).first());
      await expect(page.getByRole("navigation",{name:"Pfad"})).toContainText(folder);
    });
    await step("Mit Neu und Dateien hochladen wählen Sie eine oder mehrere Dateien von Ihrem Rechner. Ziehen und Ablegen in das Fenster ist ebenfalls möglich. Die Dateien landen im geöffneten Ordner.",async()=>{
      await click(page.getByTitle("Neu",{exact:true}));
      const chooser=page.waitForEvent("filechooser");
      await click(page.getByRole("menu").getByRole("button",{name:/Dateien hochladen/}));
      await (await chooser).setFiles({name:"Lageplan_Bachgasse.pdf",mimeType:"application/pdf",buffer:Buffer.from("%PDF-1.4\n%Lageplan Bachgasse\n")});
      // Dateiname steht in einer Tabellenzeile (Symbol + Name) – Zeile prüfen.
      await expect(page.locator("tr").filter({hasText:"Lageplan_Bachgasse.pdf"}).first()).toBeVisible({timeout:15000});
    });
    await step("Klicken Sie auf die Datei, um sie auszuwählen. Die Befehlsleiste bietet dann Öffnen, Herunterladen, als E-Mail-Anhang versenden, Umbenennen, Freigabe und Löschen. Nicht erlaubte Aktionen sind ausgegraut.",async()=>{
      const row=page.locator("tr").filter({hasText:"Lageplan_Bachgasse.pdf"}).first();
      await click(row); await expect(row).toHaveAttribute("aria-selected","true");
      await page.getByTitle("Als E-Mail-Anhang versenden").hover();
    });
    await step("Mit der Suche finden Sie Dokumente im aktuellen Ordner. Aktualisieren lädt den Inhalt neu.",async()=>{
      await fill(page.getByLabel("Im Ordner suchen"),"Lageplan");
      await click(page.getByRole("button",{name:"Aktualisieren",exact:true}).first());
    });
  });
});

test("14 – Kontakte",async({browser},ti)=>{
  await seedContacts(browser);
  await grantRoleApps(browser,"S6",{kachelkontakt:"edit"});
  const s2 = await asRole(browser,"S2");
  try { await createCard(s2.api,"Abschnitt Süd","section"); } finally { await s2.close(); }
  await record(browser,ti,"14-kontakte",async(page,api,step)=>{
    await loginAs(api,"S6");
    await step("Die allgemeinen Kontakte pflegt S6. Die Übersicht zeigt Name, Funktion, Organisation und Kontaktkanäle, hier zum Beispiel Bauhof, Bezirkshauptmannschaft, Landeswarnzentrale und Rotes Kreuz.",async()=>{
      await page.goto("/#/kontakte"); await expect(page.getByRole("heading",{name:"Kontakte"})).toBeVisible();
      await expect(page.getByText("Bauhof Feldkirchen",{exact:true}).first()).toBeVisible();
    });
    await step("Mit der Suche und den Filtern nach Funktion und Organisation finden Sie Ansprechpartner rasch. Gleichlautende Namen können zu unterschiedlichen Stellen gehören; prüfen Sie daher die Organisation.",async()=>{
      await fill(page.getByPlaceholder("Suche..."),"Feldkirchen");
      await wait(900);
      await fill(page.getByPlaceholder("Suche..."),"");
    });
    await step("Mit Plus Neu legt S6 einen Kontakt an. Erfassen Sie Anzeigename, Funktion und Organisation. Funktion und Organisation wählen Sie aus der Liste oder tragen über Anderen Wert eingeben einen neuen Wert ein.",async()=>{
      await click(page.getByRole("button",{name:"+ Neu",exact:true}));
      await fill(page.getByPlaceholder("Anzeigename"),"Wasserverband Tiebel");
      await comboFill(page,"Funktion","Hochwasserschutz");
      await comboFill(page,"Organisation","Wasserverband");
    });
    await step("Prüfen Sie Sichtbarkeit und Kontaktkanäle sorgfältig, denn alle Stabsstellen verlassen sich auf diese Angaben. Speichern übernimmt den Kontakt in die Liste.",async()=>{
      await click(page.getByRole("button",{name:"Speichern",exact:true}));
      await expect(page.getByText("Wasserverband Tiebel",{exact:true}).first()).toBeVisible();
    });
    await step("Nur aktiv blendet nicht mehr gültige Kontakte aus. Beim Schreiben einer E-Mail schlägt ESAS diese Kontakte als Empfänger vor.",async()=>{
      await page.getByLabel("Nur aktiv").hover();
    });
    await step("Auf allen Kacheln pflegt S6 auch den Verantwortlichen mit Kontakt. Das Telefonsymbol auf der Kachel öffnet nur diesen Block; alles andere an der Kachel bleibt für S6 gesperrt.",async()=>{
      await board(page);
      const k = tile(page,"Abschnitt Süd"); await k.hover();
      await click(k.getByTitle("Verantwortlicher / Kontakt bearbeiten"));
    });
    await step("Suchen Sie den Ansprechpartner in den Kontakten und wählen Sie ihn aus. Name, Funktion und Kontaktmöglichkeit werden übernommen.",async()=>{
      await fill(page.getByLabel("Verantwortlichen in der Kontaktdatenbank suchen"),"Bauhof");
      await click(page.getByRole("option").filter({hasText:"Bauhof Feldkirchen"}).first());
    });
    await step("Speichern übernimmt den Verantwortlichen auf die Kachel, sodass ihn alle Stabsstellen dort sehen.",async()=>{
      await click(page.getByRole("button",{name:/Speichern/}).last());
      await expect(page.getByText(/Bauhof Feldkirchen/).first()).toBeVisible();
    });
  });
});

test("15 – Durchgängige Stabsarbeit",async({browser},ti)=>{
  await record(browser,ti,"15-stabsuebung",async(page,api,step,after)=>{
    const text="Keller in der Bachgasse überflutet. 200 Sandsäcke und eine Tauchpumpe benötigt.";
    const auftrag="Sandsäcke und Tauchpumpe zur Bachgasse";
    await loginAs(api,"MS");
    await formStart(page);
    await step("Die Meldestelle nimmt eine Funkmeldung der Feuerwehr Feldkirchen entgegen. Sie wählt beim Typ Info und erfasst Absender, Kanal, die Richtung Eingang und den Meldungstext. Unter Ergeht an markiert sie den Leiter des Stabes sowie die betroffenen Sachgebiete S2 und S4.",async()=>{
      await check(page.locator('input[name="infoTyp"][value="Information"]'));
      await fill(page.locator('input[name="anvonName"]'),"FF Feldkirchen");
      await fill(page.locator('input[name="kanalNr"]'),"Funk");
      await check(page.locator('input[name="richtung"][value="ein"]'));
      await fill(infoField(page),text);
      for(const role of ["LtStb","S2","S4"])await check(page.locator('input[name="ergehtAn"][value="'+role+'"]'));
    });
    let nr;
    await step("Speichern legt den Eintrag im Geschäftsbuch an. ESAS vergibt die Protokollnummer.",async()=>{
      const post=page.waitForResponse(r=>r.url().endsWith("/api/protocol")&&r.request().method()==="POST");
      await click(page.getByRole("button",{name:"Speichern",exact:true}));
      const r=await post; expect(r.ok()).toBe(true); nr=(await r.json()).nr;
      await expectInOverview(page,text);
      if(!nr) nr=(await listProtocols(api)).find(x=>x.information===text)?.nr;
      expect(nr).toBeTruthy();
    });
    after("digital");
    await logoutRecorded(api); await loginAs(api,"LTSTB");
    await page.goto("/#/protokoll/edit/"+nr); await page.reload();
    await step("Der Leiter des Stabes öffnet die Meldung, kontrolliert Inhalt und Ergeht an und ergänzt S3. Unter Maßnahmen erteilt er S4 den Auftrag. Der Pfeil Aufgabe anlegen überträgt ihn in die Aufgabenübersicht von S4.",async()=>{
      await expect(page.getByRole("button",{name:"Speichern",exact:true})).toBeEnabled();
      await check(page.locator('input[name="ergehtAn"][value="S3"]'));
      await fill(page.locator('input[name="m_massnahme_0"]'),auftrag);
      await fill(page.locator('input[name="m_verantwortlich_0"]'),"S4");
      const [created] = await Promise.all([
        page.waitForResponse(r => r.url().endsWith("/api/aufgaben/ensure") && r.request().method() === "POST"),
        click(page.getByTitle("Aufgabe anlegen").first()),
      ]);
      expect(created.ok(), await created.text()).toBe(true);
    });
    await step("Am Formularende wählt er bestätigt und speichert. ESAS hält Rolle, Benutzer und Zeit der Bestätigung fest.",async()=>{
      const cb=page.getByLabel("bestätigt:"); await expect(cb).toBeEnabled(); await check(cb);
      const put=page.waitForResponse(r=>/\/api\/protocol\/\d+$/.test(r.url())&&r.request().method()==="PUT");
      await click(page.getByRole("button",{name:"Speichern",exact:true}));
      expect((await put).ok()).toBe(true);
      expect((await protocolEntry(api,nr)).otherRecipientConfirmation?.confirmed).toBe(true);
    });
    await logoutRecorded(api); await loginAs(api,"MS");
    await page.goto("/#/protokoll/edit/"+nr); await page.reload();
    await step("Die Meldestelle sieht die Bestätigung und schließt die Meldung mit Erledigt ab. ESAS druckt dabei für jeden Empfänger unter Ergeht an ein Blatt und ein Archivexemplar.",async()=>{
      await click(page.getByRole("button",{name:"Erledigt",exact:true}));
      await expect.poll(async()=>(await protocolEntry(api,nr)).DuMeBest,{timeout:30000}).toBe(true);
      await expect(page).toHaveURL(/#\/protokoll\/?$/,{timeout:30000});
    });
    after("distribute");
    await logoutRecorded(api); await loginAs(api,"S2");
    const card=await createCard(api,"Überflutung Keller Bachgasse","incident",{typ:"Hochwasser",ort:"Bachgasse, Feldkirchen in Kärnten",lat:46.7236,lng:14.0937});
    await assignVehicle(api, card, "TLF Feldkirchen", 6);
    await step("S2 hat die Meldung als Ausdruck erhalten und führt die Einsatzstelle im Lagebild. Die neue Einsatzstelle steht in der Ansicht BAWZ der Einsatzstellenübersicht mit dem zugeordneten Fahrzeug.",async()=>{
      await board(page); await bawz(page);
      await expect(page.getByText("Überflutung Keller Bachgasse",{exact:true})).toBeVisible();
      await tile(page,"Überflutung Keller Bachgasse").hover();
    });
    await logoutRecorded(api); await loginAs(api,"S4");
    await step("S4 findet den Auftrag des Leiters in der eigenen Aufgabenübersicht. Die Karte ist mit der Meldung verbunden. S4 setzt den Status auf In Bearbeitung, sobald die Arbeit beginnt.",async()=>{
      await page.goto("/aufgaben"); await page.reload();
      await expect(page.getByLabel("Rolle auswaehlen")).toHaveValue("S4");
      const k=aufgabenKarte(page,auftrag);
      await expect(k).toBeVisible();
      await k.hover(); await click(k.getByTitle("Status weiter"));
      // Kartentitel: „Von: FF Feldkirchen <Auftrag>“
      await expect(page.locator('section[id="In Bearbeitung"]').getByText(auftrag).first()).toBeVisible();
    });
    await logoutRecorded(api); await loginAs(api,"S3");
    await etbEntry(page, step,
      "S3 führt das Einsatztagebuch. Er öffnet unter Protokolle das ETB, um die Entscheidung des Leiters festzuhalten.",
      "S3 schreibt einen internen Eintrag: Auftrag an S4 für Sandsäcke und Pumpe zur Bachgasse, mit dem Grund unter Anmerkungen.",
      "ETB-Eintrag speichern dokumentiert die Maßnahme. Die Kontrolle der Durchführung und die neue Lagefeststellung schließen den Führungskreislauf.",
      "Auftrag an S4: 200 Sandsäcke und Tauchpumpe zur Bachgasse.",
      "Keller überflutet, Wasserstand steigend; Meldung Nr. "+nr+".");
  });
});
