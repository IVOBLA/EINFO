import { test, expect } from "@playwright/test";
import fs from "node:fs/promises";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { asRole, operationalOptions, cardOptions, listAufgaben, aufgabenKarte } from "../support/helpers.mjs";
import { user } from "../support/credentials.mjs";
import { BASE_URL, createProtocolApi, expectInOverview, listProtocols } from "../support/helpers.mjs";
// Alle Sprechertexte stehen in sprechertexte.json. step() erhält nur den Schlüssel der Szene.
const TEXTE = JSON.parse(await fs.readFile(new URL("./sprechertexte.json", import.meta.url), "utf8")).filme;
import { VIEWPORT as SIZE, DEVICE_SCALE, SPEECH_WPM, TYPE_DELAY_MS, wait, szeneBeginnt, erklaerungVorab, vorAktion, nachAktion, stepHold, captionCues, estimatedSpeechMs } from "./pacing.mjs";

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
          transition: "left .45s ease-in-out, top .45s ease-in-out",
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
  const szenen = TEXTE[id].szenen, reihenfolge = Object.keys(szenen);
  const step = async (key, fn, hold = 0) => {
    // Jede Szene genau einmal und in der Reihenfolge des Drehbuchs (Text führt, Bild folgt).
    if (reihenfolge[cues.length] !== key) throw new Error(`${id}: Szene „${key}“ statt „${reihenfolge[cues.length]}“`);
    const text = szenen[key];
    const wav = path.join(dir, "cue-" + cues.length + ".wav");
    // espeak-Arbeitskopie (nur Ton der Rohaufnahme, render.py). Die Szene hält nach der Dauer der
    // fertigen Stimme (estimatedSpeechMs); ist espeak langsamer, wird die Arbeitskopie schneller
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
      szeneBeginnt(speechMs);
      await wait(erklaerungVorab(speechMs));
      await fn();
    }
    const actionEnd = performance.now() - started;
    // Haltezeit nach der Dauer der fertigen Stimme (nicht der espeak-Arbeitskopie):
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
    if (cues.length !== reihenfolge.length) throw new Error(`${id}: Szenen fehlen: ${reihenfolge.slice(cues.length).join(", ")}`);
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
  await vorAktion();
  await locator.click();
  await nachAktion();
}
async function check(locator) {
  await locator.scrollIntoViewIfNeeded();
  await locator.hover();
  await vorAktion();
  await locator.check();
  await nachAktion();
}
async function select(locator, value) {
  await locator.scrollIntoViewIfNeeded();
  await locator.hover();
  await vorAktion();
  await locator.selectOption(value);
  await nachAktion();
}
async function fill(locator, value) {
  await click(locator);
  await locator.fill(value);
  await nachAktion();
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
  await source.hover(); await vorAktion();
  const a = await source.boundingBox(), b = await target.boundingBox();
  await page.mouse.move(a.x+a.width/2, a.y+a.height/2); await page.mouse.down();
  await page.mouse.move(a.x+a.width/2+12, a.y+a.height/2, {steps:4});
  await page.mouse.move(b.x+b.width/2, b.y+b.height/2, {steps:25});
  // Kacheln klappen beim Ziehen auf und verschieben das Ziel: Position nachführen, bis sie ruhig ist.
  for (let i=0;i<4;i++) { await wait(250); const c = await target.boundingBox(); await page.mouse.move(c.x+c.width/2, c.y+c.height/2, {steps:4}); }
  await page.mouse.up(); await nachAktion();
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
  await vorAktion();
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
async function etbEntry(page, step, information, notes) {
  await step("etb_oeffnen", async () => {
    await page.goto("/#/protokolle"); await page.reload();
    await click(page.getByRole("button",{name:"ETB öffnen"}));
    await expect(page.getByRole("dialog",{name:"Einsatztagebuch – Einträge"})).toBeVisible();
  });
  const form = page.locator('form[aria-labelledby="etb-entry-title"]');
  await step("etb_eintrag", async () => {
    await form.scrollIntoViewIfNeeded();
    await select(form.getByLabel("Richtung"), "intern");
    await fill(form.locator("#etb-new-information"), information);
    await fill(form.getByLabel("Anmerkungen / Gründe"), notes);
  });
  await step("etb_speichern", async () => {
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
  { display_name:"OBI Max Muster", role_function:"Abschnittsleiter", organization:"FF Musterort", channels:[{type:"phone",value:"+43 660 0000 50",label:"Mobil"}] },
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
    await step("aufruf", async () => {
      await page.goto("/user-login");
      await expect(page.getByRole("heading", { name: "Anmeldung" })).toBeVisible();
    });
    await step("eingabe", async () => {
      await fill(page.locator('input[autocomplete="username"]'), account.username);
      await fill(page.locator('input[autocomplete="current-password"]'), account.password);
    });
    await step("login", async () => {
      await click(page.getByRole("button", { name: "Login", exact: true }));
      await expect(page.getByRole("heading", { name: "Aufgaben" })).toBeVisible();
      await expect(page.getByLabel("Rolle auswaehlen")).toHaveValue("S4");
      setRecordedRole(api, "S4");
    });
    await step("bereiche", async () => {
      await click(page.getByRole("button", { name: "Zur Meldestelle" }));
      await expect(page).toHaveURL(/#\/protokoll/);
      await expect(page.getByRole("button", { name: "+ Eintrag anlegen" })).toBeVisible();
    });
    await step("hilfe", async () => {
      await page.getByRole("link", { name: "Hilfe – Meldestelle/Protokoll" }).hover(); await wait(2600);
      await page.locator('button[title^="Abmelden"]').first().hover();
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
    await step("spalten",async()=>{
      await board(page); await expect(page.getByText("Abschnitt Nord",{exact:true})).toBeVisible();
    });
    await step("zaehler",async()=>{
      for (const h of await page.locator("section h2").all()) { await h.hover(); await wait(1500); }
    });
    await step("ansicht",async()=>{
      await click(mode); await expect(mode).toHaveAttribute("aria-checked","true");
      await expect(page.getByText("Überflutung Bachgasse",{exact:true})).toBeVisible();
    });
    await step("suche",async()=>{
      await fill(page.locator("#boardSearch"),"Bachgasse");
      await expect(page.getByText("Überflutung Bachgasse",{exact:true})).toBeVisible();
    });
    await step("zurueck",async()=>{
      await fill(page.locator("#boardSearch"), ""); await click(mode);
      await expect(mode).toHaveAttribute("aria-checked","false");
    });
  });
});

test("03 – Einsatzstellen und Abschnitte", async ({browser},ti) => {
  await record(browser,ti,"03-abschnitte",async(page,api,step)=>{
    await loginAs(api,"S2");
    await step("anlegen",async()=>{
      await board(page); await click(page.getByRole("button",{name:"Einsatz anlegen"}));
      await select(page.getByLabel("Kachelart"), "section");
    });
    await step("benennen",async()=>{
      await fill(page.getByPlaceholder("z. B. Abschnitt Nord"),"Abschnitt Süd");
      await click(page.getByRole("button",{name:"Anlegen",exact:true}));
      await expect(page.getByText("Abschnitt Süd",{exact:true})).toBeVisible();
    });
    await step("bereich",async()=>{
      await click(page.getByRole("button",{name:"Einsatz anlegen"}));
      await select(page.getByLabel("Kachelart"), "area");
      await select(page.getByLabel("Bereichsart"), "Bereitstellungsraum");
      await fill(page.getByPlaceholder("z. B. Bereitstellungsraum"),"Bereitstellungsraum Feuerwehrhaus");
      const modal=page.locator("form").filter({has:page.getByRole("heading",{name:"Einsatzkachel anlegen"})});
      const sectionSelect=modal.locator("select").filter({has:page.locator('option', {hasText:"— Abschnitt auswählen —"})});
      const sectionOption=sectionSelect.locator("option").filter({hasText:"Abschnitt Süd"});
      await expect(sectionOption).toHaveCount(1);
      await select(sectionSelect, await sectionOption.getAttribute("value"));
    });
    await step("ergebnis",async()=>{
      await click(page.getByRole("button",{name:"Anlegen",exact:true}));
      await expect(page.getByText("Bereitstellungsraum Feuerwehrhaus",{exact:true}).first()).toBeVisible();
    });
    await step("status",async()=>{
      const k=tile(page,"Bereitstellungsraum Feuerwehrhaus").first(); await k.hover();
      await click(k.getByTitle("weiter"));
      await expect(page.getByText("Bereitstellungsraum Feuerwehrhaus",{exact:true}).first()).toBeVisible();
    });
  });
});

test("04 – Fahrzeuge und Mannschaft",async({browser},ti)=>{
  // Rechte nach SKKM-Standard (docs/arbeitsplaetze/Rechte_SKKM_Standard.md): S1 Personal, S3 Einsatzboard.
  await grantRoleApps(browser,"S1",{personal:"edit"});
  await grantRoleApps(browser,"S3",{einsatzboard:"edit"});
  await enableWorkplace(browser,"S1",["forces","sections","tasks","messages"]);
  // Abschnitt und freie Bereiche legt S2 vor der Aufnahme an; S3 teilt zu, S1 führt die Stärke.
  const s2 = await asRole(browser,"S2");
  try {
    const sec=await createCard(s2.api,"Abschnitt West","section");
    const area=await createCard(s2.api,"Pumpenplatz Tiebelbrücke","area");
    const link=await s2.api.patch("/api/cards/"+area.id,await cardOptions(s2.api,area.id,{areaCardId:sec.id}));
    expect(link.ok(),await link.text()).toBe(true);
    await assignVehicle(s2.api, area, "TLF Steuerberg", 6, "FF Steuerberg");
    await createCard(s2.api,"Bereitstellungsraum Bauhof","area");
    for (const [ort,label,mannschaft] of [["FF Musterort","KDO Musterort",2],["FF Musterort","LF Musterort",8],["FF Musterdorf","TLF Musterdorf",6]]) {
      const unit = await s2.api.post("/api/vehicles", await operationalOptions(s2.api, { ort, label, mannschaft }));
      expect(unit.ok(), await unit.text()).toBe(true);
    }
  } finally { await s2.close(); }
  // Eintreffmeldung aus dem Bereitstellungsraum: S1 ordnet erst zu, wenn die Kräfte dort sind (Vorgabe des Anwenders).
  const ms = await asRole(browser,"MS");
  try {
    const m=await createProtocolApi(ms.api,{anvon:"Bereitstellungsraum Bauhof",kanalNr:"Funk",ergehtAn:["LtStb","S1"],
      information:"FF Musterdorf mit 9 Personen im Bereitstellungsraum Bauhof eingetroffen."});
    expect(m.status,JSON.stringify(m)).toBeLessThan(300);
  } finally { await ms.close(); }
  await record(browser,ti,"04-kraefte",async(page,api,step)=>{
    await loginAs(api,"S3");
    const k=tile(page,"Abschnitt West");
    await step("zuteilen",async()=>{
      await board(page); await expect(k).toBeVisible();
      await dragTo(page,page.getByRole("button",{name:"Gesamte Feuerwehr FF Musterort zuordnen"}),k);
      await expect(k.getByTitle(/Fahrzeuge des Abschnitts/)).toContainText("3");
    });
    await step("summe",async()=>{
      await k.getByTitle(/Fahrzeuge des Abschnitts/).hover(); await wait(1800);
      await expect(k.getByTitle(/Mannschaft des Abschnitts/)).toContainText("16");
      await k.getByTitle(/Mannschaft des Abschnitts/).hover();
    });
    await logoutRecorded(api); await loginAs(api,"S1");
    const forces = page.getByRole("region",{name:"Kräfteverwaltung"});
    const details = page.getByRole("region",{name:"Kräfte nach Zuordnung"});
    await step("arbeitsansicht",async()=>{
      await page.goto("/"); await page.reload();
      // S1 kommt über die Navigation in die eigene Arbeitsansicht, sofern sie nicht schon die Startseite ist.
      const weg=page.getByRole("link",{name:/Zum Arbeitsplatz S1/});
      await expect(weg.or(forces).first()).toBeVisible();
      // Die automatische Weiterleitung kann den Navigationslink gleich wieder ausblenden, daher kurz abwarten.
      await wait(1500);
      if(!await forces.isVisible()) await click(weg);
      await expect(forces).toBeVisible(); await expect(details).toBeVisible();
      await wait(2500);
      await fill(forces.getByRole("searchbox",{name:"Kräfte suchen"}),"Musterdorf");
    });
    await step("eingetroffen",async()=>{
      const meldungen=page.getByRole("region",{name:"Meldungen an S1"});
      await meldungen.scrollIntoViewIfNeeded();
      const zeile=meldungen.getByText(/FF Musterdorf mit 9 Personen im Bereitstellungsraum Bauhof eingetroffen/).first();
      await expect(zeile).toBeVisible({timeout:15000}); await zeile.hover(); await wait(2500);
    });
    const crew = forces.getByRole("spinbutton",{name:"Mannschaft FF Musterdorf",exact:true});
    await step("staerke",async()=>{
      await fill(crew,"9"); await crew.press("Enter"); await nachAktion();
      await expect.poll(async()=>{const r=await (await api.get("/api/vehicles")).json();return (Array.isArray(r)?r:r.vehicles).filter(v=>v.ort==="FF Musterdorf").reduce((n,v)=>n+(v.mannschaft||0),0);}).toBe(9);
    });
    await step("ziehen",async()=>{
      await dragTo(page,forces.getByRole("button",{name:"Gesamte Feuerwehr FF Musterdorf zuordnen"}),details.getByText("Bereitstellungsraum Bauhof",{exact:true}).first());
      await expect(forces.getByRole("row").filter({hasText:"FF Musterdorf"}).first()).toContainText("Bereitstellungsraum");
    });
  });
});

test("05 – Neue eingehende Meldung", async ({ browser }, testInfo) => {
  await record(browser, testInfo, "05-meldestelle", async (page, api, step) => {
    await loginAs(api,"MS");
    await step("uebersicht", async () => {
      await page.goto("/#/protokoll");
      await expect(page.getByRole("button", { name: "+ Eintrag anlegen" })).toBeEnabled();
    });
    await step("neu", async () => {
      await click(page.getByRole("button", { name: "+ Eintrag anlegen" }));
      await expect(page.getByRole("button", { name: "Speichern", exact: true })).toBeEnabled();
    });
    await step("kopf", async () => {
      await check(page.locator('input[name="infoTyp"][value="Information"]'));
      await fill(page.locator('input[name="anvonName"]'), "FF Feldkirchen");
      await fill(page.locator('input[name="kanalNr"]'), "Funk");
      await check(page.locator('input[name="richtung"][value="ein"]'));
    });
    const text = "Wasser steigt in der Bachgasse. Sandsäcke werden benötigt.";
    await step("text", async () => {
      const area = infoField(page);
      await fill(await area.count() ? area : page.locator('[contenteditable="true"]').first(), text);
    });
    await step("ergeht", async () => {
      await check(page.locator('input[name="ergehtAn"][value="LtStb"]'));
      await check(page.locator('input[name="ergehtAn"][value="S2"]'));
      await check(page.locator('input[name="ergehtAn"][value="S4"]'));
    });
    await step("speichern", async () => {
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
  + '<rect x="50" y="60" width="740" height="1070" fill="none" stroke="#000" stroke-width="2"/>'
  // Passmarken: dicke schwarze Winkel auf den vier Ecken des Formularrahmens (wie im echten Vordruck).
  + ["M50 110V60H100","M740 60H790V110","M50 1080V1130H100","M740 1130H790V1080"].map(p=>'<path d="'+p+'" fill="none" stroke="#000" stroke-width="16"/>').join("")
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
    await step("eingang",async()=>{
      await page.goto("/#/protokoll/scan");
      await expect(page.getByRole("button",{name:"Dateien hochladen"})).toBeEnabled();
    });
    await step("einlesen",async()=>{
      await page.getByRole("button",{name:"Meldezettel scannen"}).hover(); await wait(900);
      await page.getByRole("button",{name:"Dateien hochladen"}).hover();
    });
    await step("karten",async()=>{
      await expect(page.getByText("Leerformular – neuer Eintrag")).toBeVisible();
      await page.getByText(/Ergänzung zu Meldung NR 12/).hover();
    });
    await step("oeffnen",async()=>{
      await click(page.getByRole("button",{name:"Öffnen",exact:true}).first());
      await expect(page.getByText(/Eingescannter Meldezettel/)).toBeVisible();
    });
    await step("pruefen",async()=>{
      await expect(page.getByText(/Teilvorschlag:/)).toBeVisible();
      await page.getByText(/Teilvorschlag:/).hover();
    });
    await step("uebernehmen",async()=>{
      await click(page.getByRole("button",{name:"Übernehmen",exact:true}));
      await expect(page.getByRole("button",{name:"Übernehmen",exact:true})).toHaveCount(0);
    });
    await step("ergaenzen",async()=>{
      await fill(page.locator('input[name="kanalNr"]'),"Bote");
      await page.locator('input[name="ergehtAn"][value="LtStb"]').hover();
    });
    await step("speichern",async()=>{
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
    await step("ort",async()=>{
      await formStart(page); await expect(page.getByRole("button",{name:"Sprechen",exact:true}).first()).toBeVisible();
    });
    await step("start",async()=>{
      await click(infoField(page)); await click(page.getByRole("button",{name:"Sprechen",exact:true}).first());
    });
    await step("stopp",async()=>{
      const stop=page.getByRole("button",{name:"Stopp",exact:true}).first();
      if(await stop.isVisible()) await click(stop);
      await fill(infoField(page),"Wasserstand an der Tiebel steigt. Pegel wird beobachtet.");
    });
    await step("audio",async()=>{
      await page.getByRole("button",{name:"Speichern",exact:true}).hover();
    });
  });
});

test("08 – Aufgabenübersicht",async({browser},ti)=>{
  await record(browser,ti,"08-aufgaben",async(page,api,step)=>{
    await loginAs(api,"S4");
    const title="Sandsäcke zur Bachgasse bringen";
    await step("board",async()=>{
      await page.goto("/aufgaben"); await page.reload(); await expect(page.getByRole("heading",{name:"Aufgaben"})).toBeVisible();
    });
    await step("neu",async()=>{
      await click(page.getByRole("button",{name:"+ Neu",exact:true}));
      const form=page.locator("form").filter({has:page.getByRole("button",{name:"Anlegen",exact:true})});
      await fill(form.locator("label",{hasText:"Titel"}).locator("input"),title);
      await fill(form.locator("label",{hasText:/^Typ/}).locator("input"),"Material");
      await fill(form.locator("textarea"),"200 Sandsäcke vom Bauhof zur Bachgasse. Rückmeldung bis 16 Uhr.");
    });
    await step("anlegen",async()=>{
      await click(page.getByRole("button",{name:"Anlegen",exact:true}));
      await expect(aufgabenKarte(page,title)).toBeVisible();
      await aufgabenKarte(page,title).hover(); await wait(1500);
    });
    await step("beginnen",async()=>{
      const k=aufgabenKarte(page,title); await k.hover(); await click(k.getByTitle("Status weiter"));
      await expect(page.locator('section[id="In Bearbeitung"]').getByText(title,{exact:true})).toBeVisible();
    });
    await step("erledigen",async()=>{
      page.once("dialog",d=>d.accept()); const k=aufgabenKarte(page,title); await k.hover(); await click(k.getByTitle("Status weiter"));
      await expect(page.locator('section[id="Erledigt"]').getByText(title,{exact:true})).toBeVisible();
      await expect.poll(async () => (await listAufgaben(api,"S4")).find(x=>x.title===title)?.status).toBe("Erledigt");
    });
    await step("rueckmeldung",async()=>{
      await aufgabenKarte(page,title).hover();
      const action=aufgabenKarte(page,title).getByTitle("Meldung aus Aufgabe erstellen");
      if(await action.isVisible()) await action.hover();
    });
  });
});

test("09 – Einsatzposition und Lagekarte",async({browser},ti)=>{
  await record(browser,ti,"09-lagekarte",async(page,api,step)=>{
    await loginAs(api,"S2");
    const card=await createCard(api,"Wasserversorgung St. Lorenzen","incident",{typ:"Wassertransport/Wasserversorgung",ort:"St. Lorenzen, Feldkirchen in Kärnten",lat:46.7236,lng:14.0937});
    await assignVehicle(api, card, "TLF St. Lorenzen", 6); await assignVehicle(api, card, "KLF St. Lorenzen", 6);
    await step("ort",async()=>{
      await board(page); await bawz(page);
      const k=tile(page,"Wasserversorgung St. Lorenzen"); await k.hover(); await click(k.getByTitle("Ort in Karte öffnen").first());
      await expect(page.getByText(/Karte:.*weitere Einsätze/)).toBeVisible();
      await showKachelKarte(page);
      await wait(2500);
    });
    await step("pin",async()=>{
      await expect(page.getByRole("button",{name:"Schließen",exact:true})).toBeVisible();
      const marker = await kachelKartePoint(page, 440, 299);
      await page.mouse.move(marker.x, marker.y, { steps:15 }); await wait(1200);
    });
    await step("wechsel",async()=>{
      await click(page.getByRole("button",{name:"Schließen",exact:true}));
      await expect(page.getByText("Wasserversorgung St. Lorenzen",{exact:true})).toBeVisible();
      await page.getByRole("button",{name:"Lagekarte",exact:true}).hover();
    });
    await step("ebenen",async()=>{
      await openLagekarte(page);
      await lagekarteHover(page, 60, 382); await lagekarteHover(page, 64, 430); await lagekarteHover(page, 70, 453);
    });
    await step("zeichnen",async()=>{
      await lagekarteHover(page, 31, 32); await lagekarteHover(page, 31, 72); await lagekarteHover(page, 31, 112);
      await lagekarteHover(page, 900, 450);
    });
  });
});

test("10 – Wetterinformationen und Pegel",async({browser},ti)=>{
  await record(browser,ti,"10-wetter-pegel",async(page,api,step)=>{
    await loginAs(api,"S2");
    await page.route("**/api/weather/alerts",r=>r.fulfill({json:{enabled:true,sound:false,updatedAt:new Date().toISOString(),attribution:"Beispielwarnung",warnings:[{key:"starkregen",level:1,levelName:"Gelb",typeName:"Starkregen",active:true,start:new Date().toISOString(),end:new Date(Date.now()+6*3600000).toISOString(),gemeinden:["Feldkirchen in Kärnten"],text:"Ergiebiger Regen, bis 40 Liter pro Quadratmeter in 12 Stunden.",recommendations:"Bäche und Durchlässe beobachten; Keller sichern."}]}}));
    await step("symbol",async()=>{
      await board(page); await expect(page.getByRole("button",{name:"Wetterwarnungen"})).toBeVisible();
    });
    await step("lesen",async()=>{
      await click(page.getByRole("button",{name:"Wetterwarnungen"}));
      await expect(page.getByText(/Starkregen/).first()).toBeVisible();
    });
    await step("karte",async()=>{
      await click(page.getByRole("button",{name:"schließen",exact:true}));
      await openLagekarte(page);
      await lagekarteHover(page, 88, 580); await lagekarteHover(page, 120, 602); await lagekarteHover(page, 820, 260);
    });
    await step("pegel",async()=>{
      await lagekarteHover(page, 80, 775); await lagekarteHover(page, 1008, 521); await lagekarteHover(page, 1195, 663);
      await wait(1500);
    });
    await logoutRecorded(api); await loginAs(api,"S3");
    await etbEntry(page, step,
      "Beurteilung S2: Warnstufe Gelb für Starkregen bis zum Abend, Pegel derzeit gleichbleibend. Neue Überflutungen in der Bachgasse möglich.",
      "Folgerung: Abschnitt Süd verstärkt beobachten, Pegel stündlich prüfen.");
  });
});

test("11 – Geschäftsbuch und Einsatztagebuch",async({browser},ti)=>{
  await record(browser,ti,"11-protokolle",async(page,api,step)=>{
    await loginAs(api,"S3");
    await step("journale",async()=>{
      await page.goto("/#/protokolle"); await expect(page.getByRole("heading",{name:"Protokolle",exact:true})).toBeVisible();
      await expect(page.getByRole("heading",{name:"Einsatztagebuch (ETB)"})).toBeVisible();
    });
    await step("download",async()=>{
      await page.getByRole("heading",{name:/Geschäftsbuch/}).first().hover();
    });
    await etbEntry(page, step,
      "Der Einsatzleiter entscheidet: Für die Bachgasse wird der Abschnitt Süd eingerichtet.",
      "Mehrere Einsatzstellen auf engem Raum, einheitliche Führung nötig.");
    await step("liste",async()=>{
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
    await page.route("**/api/mailbox/S4/send",r=>{sent.push({id:"s1",subject:"Rückfrage Abholung Pumpen",from:{name:"S4 Versorgung",address:"s4@example.invalid"},to:[{name:"Bauhof Feldkirchen",address:"bauhof@example.invalid"}],snippet:"Wann können die Pumpen abgeholt werden?",date:new Date().toISOString(),seen:true,attachments:[{filename:"Lieferschein_Pumpen.pdf"}]});return r.fulfill({json:{ok:true,protocol:{ok:true,nr:7}}})});
    await step("aufbau",async()=>{
      await page.goto("/#/postfach"); await expect(page.getByRole("heading",{name:"Postfach"})).toBeVisible();
      await expect(page.getByText("Materialanforderung Sandsäcke",{exact:true})).toBeVisible();
    });
    await step("lesen",async()=>{
      await click(page.getByRole("button",{name:/Materialanforderung Sandsäcke/}));
      await expect(page.getByRole("heading",{name:"Materialanforderung Sandsäcke"})).toBeVisible();
    });
    await step("neu",async()=>{
      await click(page.getByRole("button",{name:"+ Neue E-Mail"}));
      await expect(page.getByPlaceholder(/Name oder Adresse tippen/)).toBeVisible();
    });
    await step("empfaenger",async()=>{
      const to=page.getByPlaceholder(/Name oder Adresse tippen/);
      await click(to); await to.pressSequentially("Bauhof",{delay:TYPE_DELAY_MS});
      // Nur der Kontaktvorschlag („Name <Adresse>“), nicht die Nachricht des Bauhofs in der Liste.
      await expect(page.getByRole("button",{name:/Bauhof Feldkirchen <bauhof@/})).toBeVisible();
      await wait(700); await to.press("Enter");
      await expect(to).toHaveValue(/bauhof@example\.invalid/);
    });
    await step("inhalt",async()=>{
      await fill(page.getByLabel("Betreff"),"Rückfrage: Abholung der Pumpen");
      const editor=page.locator('[contenteditable="true"]').last();
      await click(editor); await editor.pressSequentially("Wann können die Pumpen laut Lieferschein heute abgeholt werden? Bitte um Antwort bis 15 Uhr an S4, Versorgung.",{delay:TYPE_DELAY_MS});
    });
    await step("anhang",async()=>{
      const chooser=page.waitForEvent("filechooser");
      await click(page.getByText("Vom PC",{exact:true}));
      await (await chooser).setFiles({name:"Lieferschein_Pumpen.pdf",mimeType:"application/pdf",buffer:Buffer.from("%PDF-1.4\n%Lieferschein\n")});
      await expect(page.getByText(/Lieferschein_Pumpen\.pdf/)).toBeVisible();
    });
    await step("senden",async()=>{
      await check(page.getByLabel("Ins Protokoll (Ausgang)"));
      await expect(page.getByText(/keine Bestätigung durch den LtStb nötig/)).toBeVisible();
      await click(page.getByRole("button",{name:"Senden",exact:true}));
      await expect(page.getByText("Gesendet und als Protokoll Nr. 7 eingetragen.")).toBeVisible();
    });
  });
});

test("13 – Dateiablage",async({browser},ti)=>{
  await record(browser,ti,"13-dateiablage",async(page,api,step)=>{
    await loginAs(api,"S3");
    const folder="Einsatzplanung "+new Date().toISOString().slice(11,16).replace(":","");
    await step("ueberblick",async()=>{
      await page.goto("/#/dateien"); await expect(page.getByRole("heading",{name:"Dateiablage"})).toBeVisible();
    });
    await step("neuer_ordner",async()=>{
      await click(page.getByTitle("Neu",{exact:true}));
      await click(page.getByRole("menu").getByRole("button",{name:/Ordner/}));
      await expect(page.getByPlaceholder("Name",{exact:true})).toBeVisible();
    });
    await step("freigabe",async()=>{
      await fill(page.getByPlaceholder("Name",{exact:true}),folder);
      await click(page.getByRole("dialog").getByRole("button",{name:"Anlegen",exact:true}));
      await expect(page.locator("tr").filter({hasText:folder}).first()).toBeVisible();
    });
    await step("oeffnen",async()=>{
      await click(page.locator("tr").filter({hasText:folder}).first());
      await expect(page.getByRole("navigation",{name:"Pfad"})).toContainText(folder);
    });
    await step("hochladen",async()=>{
      await click(page.getByTitle("Neu",{exact:true}));
      const chooser=page.waitForEvent("filechooser");
      await click(page.getByRole("menu").getByRole("button",{name:/Dateien hochladen/}));
      await (await chooser).setFiles({name:"Einsatzplan_Abschnitt_Sued.pdf",mimeType:"application/pdf",buffer:Buffer.from("%PDF-1.4\n%Einsatzplan\n")});
      // Dateiname steht in einer Tabellenzeile (Symbol + Name) – Zeile prüfen.
      await expect(page.locator("tr").filter({hasText:"Einsatzplan_Abschnitt_Sued.pdf"}).first()).toBeVisible({timeout:15000});
    });
    await step("befehle",async()=>{
      const row=page.locator("tr").filter({hasText:"Einsatzplan_Abschnitt_Sued.pdf"}).first();
      await click(row); await expect(row).toHaveAttribute("aria-selected","true");
      await page.getByTitle("Als E-Mail-Anhang versenden").hover();
    });
    await step("suchen",async()=>{
      await fill(page.getByLabel("Im Ordner suchen"),"Einsatzplan");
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
    await step("liste",async()=>{
      await page.goto("/#/kontakte"); await expect(page.getByRole("heading",{name:"Kontakte"})).toBeVisible();
      await expect(page.getByText("Bauhof Feldkirchen",{exact:true}).first()).toBeVisible();
    });
    await step("suchen",async()=>{
      await fill(page.getByPlaceholder("Suche..."),"Feldkirchen");
      await wait(900);
      await fill(page.getByPlaceholder("Suche..."),"");
    });
    await step("anlegen",async()=>{
      await click(page.getByRole("button",{name:"+ Neu",exact:true}));
      await fill(page.getByPlaceholder("Anzeigename"),"Wasserverband Tiebel");
      await comboFill(page,"Funktion","Hochwasserschutz");
      await comboFill(page,"Organisation","Wasserverband");
    });
    await step("kanal",async()=>{
      await click(page.getByRole("button",{name:"+ Kanal",exact:true}));
      await fill(page.getByPlaceholder("Wert",{exact:true}).last(),"+43 4276 0000 60");
      await click(page.getByRole("button",{name:"Speichern",exact:true}));
      await expect(page.getByText("Wasserverband Tiebel",{exact:true}).first()).toBeVisible();
    });
    await step("inaktiv",async()=>{
      await page.getByLabel("Nur aktiv").hover();
    });
    await step("kachel",async()=>{
      await board(page);
      const k = tile(page,"Abschnitt Süd"); await k.hover();
      await click(k.getByTitle("Verantwortlicher / Kontakt bearbeiten"));
    });
    await step("auswahl",async()=>{
      await fill(page.getByLabel("Verantwortlichen in der Kontaktdatenbank suchen"),"Muster");
      await click(page.getByRole("option").filter({hasText:"OBI Max Muster"}).first());
    });
    await step("ergebnis",async()=>{
      await click(page.getByRole("button",{name:/Speichern/}).last());
      await expect(page.getByText(/OBI Max Muster/).first()).toBeVisible();
      const fenster=page.getByRole("dialog",{name:"Einsatz-Info"});
      await click(fenster.getByRole("button",{name:/Schließen|Abbrechen/}).first());
      await expect(fenster).toBeHidden();
      await tile(page,"Abschnitt Süd").hover();
    });
  });
});

test("15 – Durchgängige Stabsarbeit",async({browser},ti)=>{
  await record(browser,ti,"15-stabsuebung",async(page,api,step,after)=>{
    const text="Keller in der Bachgasse überflutet. 200 Sandsäcke und eine Tauchpumpe benötigt.";
    const auftrag="Sandsäcke und Tauchpumpe zur Bachgasse";
    await loginAs(api,"MS");
    await formStart(page);
    await step("erfassen",async()=>{
      await check(page.locator('input[name="infoTyp"][value="Information"]'));
      await fill(page.locator('input[name="anvonName"]'),"FF Feldkirchen");
      await fill(page.locator('input[name="kanalNr"]'),"Funk");
      await check(page.locator('input[name="richtung"][value="ein"]'));
      await fill(infoField(page),text);
      for(const role of ["LtStb","S2","S4"])await check(page.locator('input[name="ergehtAn"][value="'+role+'"]'));
    });
    let nr;
    await step("speichern",async()=>{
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
    await step("auszeichnen",async()=>{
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
    await step("bestaetigen",async()=>{
      const cb=page.getByLabel("bestätigt:"); await expect(cb).toBeEnabled(); await check(cb);
      const put=page.waitForResponse(r=>/\/api\/protocol\/\d+$/.test(r.url())&&r.request().method()==="PUT");
      await click(page.getByRole("button",{name:"Speichern",exact:true}));
      expect((await put).ok()).toBe(true);
      expect((await protocolEntry(api,nr)).otherRecipientConfirmation?.confirmed).toBe(true);
    });
    await logoutRecorded(api); await loginAs(api,"MS");
    await page.goto("/#/protokoll/edit/"+nr); await page.reload();
    await step("erledigt",async()=>{
      await click(page.getByRole("button",{name:"Erledigt",exact:true}));
      await expect.poll(async()=>(await protocolEntry(api,nr)).DuMeBest,{timeout:30000}).toBe(true);
      await expect(page).toHaveURL(/#\/protokoll\/?$/,{timeout:30000});
    });
    after("distribute");
    await logoutRecorded(api); await loginAs(api,"S2");
    const card=await createCard(api,"Überflutung Keller Bachgasse","incident",{typ:"Hochwasser",ort:"Bachgasse, Feldkirchen in Kärnten",lat:46.7236,lng:14.0937});
    await assignVehicle(api, card, "TLF Feldkirchen", 6);
    await step("lage",async()=>{
      await board(page); await bawz(page);
      await expect(page.getByText("Überflutung Keller Bachgasse",{exact:true})).toBeVisible();
      await tile(page,"Überflutung Keller Bachgasse").hover();
    });
    await logoutRecorded(api); await loginAs(api,"S4");
    await step("aufgabe",async()=>{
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
      "Auftrag an S4: 200 Sandsäcke und Tauchpumpe zur Bachgasse.",
      "Keller überflutet, Wasserstand steigend; Meldung Nr. "+nr+".");
  });
});

// Dieselbe Kette, wenn der Leiter des Stabes keinen Computer hat: Er entscheidet am Ausdruck, bestätigt also nichts in
// ESAS. Die Meldestelle trägt Maßnahme und Verantwortlichen ein; beim Speichern legt der Server die Aufgabe für S4 an.
test("16 – Durchgängige Stabsarbeit, Leiter ohne Computer",async({browser},ti)=>{
  await record(browser,ti,"16-stabsuebung-ohne-computer",async(page,api,step,after)=>{
    page.on("dialog",d=>d.accept().catch(()=>{}));
    const text="Umgestürzte Bäume versperren die Zufahrt zum Pflegeheim. Stromausfall, Notstromaggregat benötigt.";
    const auftrag="Notstromaggregat zum Pflegeheim";
    const knopf=name=>page.getByRole("button",{name,exact:true});
    const oeffnen=async nr=>{
      await page.goto("/#/protokoll"); await expect(knopf("+ Eintrag anlegen")).toBeVisible();
      await page.goto("/#/protokoll/edit/"+nr); await expect(page.getByText("Protokoll – Bearbeiten",{exact:false})).toBeVisible();
    };
    const speichern=async methode=>{
      const antwort=page.waitForResponse(r=>/\/api\/protocol(\/\d+)?$/.test(r.url())&&r.request().method()===methode);
      await click(knopf("Speichern")); const r=await antwort; expect(r.ok(),await r.text()).toBe(true); return r.json();
    };
    await loginAs(api,"MS");
    await formStart(page);
    await step("erfassen",async()=>{
      await check(page.locator('input[name="infoTyp"][value="Information"]'));
      await fill(page.locator('input[name="anvonName"]'),"Gemeinde Musterort");
      await fill(page.locator('input[name="kanalNr"]'),"Telefon");
      await check(page.locator('input[name="richtung"][value="ein"]'));
      await fill(infoField(page),text);
      for(const role of ["LtStb","S2","S3"])await check(page.locator('input[name="ergehtAn"][value="'+role+'"]'));
    });
    let nr;
    await step("ausdruck",async()=>{
      nr=(await speichern("POST")).nr;
      await expectInOverview(page,text);
      if(!nr) nr=(await listProtocols(api)).find(x=>x.information===text)?.nr;
      expect(nr).toBeTruthy();
      await oeffnen(nr);
      const druck=page.waitForResponse(r=>r.url().endsWith("/print-single")&&r.request().method()==="POST");
      await click(knopf("Drucken (1 Kopie)")); const r=await druck; expect(r.ok(),await r.text()).toBe(true);
    });
    after("handoff"); after("return");
    await oeffnen(nr);
    await step("nachtragen",async()=>{
      await check(page.locator('input[name="ergehtAn"][value="S4"]'));
      await fill(page.locator('input[name="m_massnahme_0"]'),auftrag);
      await fill(page.locator('input[name="m_verantwortlich_0"]'),"S4");
      await wait(1200);
      await speichern("PUT");
      const x=await protocolEntry(api,nr);
      expect(x.ergehtAn).toContain("S4"); expect(x.otherRecipientConfirmation?.confirmed||false).toBe(false);
    });
    await oeffnen(nr);
    await step("abschliessen",async()=>{
      await infoField(page).hover(); await wait(3500);
      await click(knopf("Erledigt"));
      await expect.poll(async()=>(await protocolEntry(api,nr)).DuMeBest,{timeout:30000}).toBe(true);
      await expect(page).toHaveURL(/#\/protokoll\/?$/,{timeout:30000});
    });
    after("distribute");
    await logoutRecorded(api); await loginAs(api,"S2");
    const stelle="Zufahrt Pflegeheim versperrt";
    const card=await createCard(api,stelle,"incident",{typ:"Sturmschaden",ort:"Pflegeheim, Musterort",lat:46.7236,lng:14.0937});
    await assignVehicle(api,card,"RLF Feldkirchen",7);
    await step("lage",async()=>{
      await board(page); await bawz(page);
      await expect(page.getByText(stelle,{exact:true})).toBeVisible();
      await tile(page,stelle).hover();
    });
    await logoutRecorded(api); await loginAs(api,"S4");
    await step("aufgabe",async()=>{
      await page.goto("/aufgaben"); await page.reload();
      await expect(page.getByLabel("Rolle auswaehlen")).toHaveValue("S4");
      // Vom Server aus der Maßnahme angelegt, Titel „Von: Gemeinde Musterort <Auftrag>“; genau eine Karte.
      await expect(aufgabenKarte(page,auftrag)).toHaveCount(1);
      await aufgabenKarte(page,auftrag).hover(); await wait(2500);
      const k=aufgabenKarte(page,auftrag); await k.hover(); await click(k.getByTitle("Status weiter"));
      await expect(page.locator('section[id="In Bearbeitung"]').getByText(auftrag).first()).toBeVisible();
    });
    await logoutRecorded(api); await loginAs(api,"S3");
    await etbEntry(page, step,
      "Auftrag an S4: Notstromaggregat zum Pflegeheim.",
      "Stromausfall im Pflegeheim, Zufahrt durch Bäume versperrt; Meldung Nr. "+nr+".");
  });
});
