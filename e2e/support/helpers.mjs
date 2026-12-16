// Gemeinsame Hilfsfunktionen: Login je Stabsstelle, Protokoll per UI/API anlegen, Zeit-/Zufallshelfer.
import { expect } from "@playwright/test";
import { user } from "./credentials.mjs";

/** Basis-URL des Testservers – identisch zur playwright.config.mjs; wird explizit an jeden Kontext gegeben. */
export const IGNORE_HTTPS = process.env.E2E_IGNORE_HTTPS === "1"; // nur für Test-Server mit selbstsigniertem Zertifikat
export const BASE_URL = process.env.E2E_BASE_URL || `http://localhost:${process.env.E2E_PORT || 4141}`;
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const rnd = (min, max) => Math.floor(min + Math.random() * (max - min + 1));
/** Eindeutiger Text (verhindert die „Doppelerfassung"-Rückfrage des Servers). */
export const uniq = (prefix) => `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

const pad = (n) => String(n).padStart(2, "0");
export function nowParts(d = new Date()) {
  return { datum: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, zeit: `${pad(d.getHours())}:${pad(d.getMinutes())}` };
}

/**
 * Meldet eine Stabsstelle an – eigener Browser-Kontext (= eigene Sitzung/eigenes Cookie), wie ein eigener PC.
 * Gibt page (UI) und api (gleiche Sitzung, für Prüfungen) zurück.
 */
export async function asRole(browser, key, { viewport } = {}) {
  const u = user(key);
  const context = await browser.newContext({ baseURL: BASE_URL, ignoreHTTPSErrors: IGNORE_HTTPS, viewport: viewport ?? { width: 1500, height: 900 }, locale: "de-AT", timezoneId: "Europe/Vienna" });
  // EINFO muss offline laufen: externe Hosts (Google Maps, Tiles …) sperren → deterministisch, nie ein Fehler
  const origin = new URL(BASE_URL).origin;
  await context.route((url) => url.origin !== origin, (route) => route.abort());
  const r = await context.request.post("/api/user/login", { data: { username: u.username, password: u.password } });
  if (!r.ok()) throw new Error(`Login ${u.username} fehlgeschlagen: ${r.status()} ${await r.text()}`);
  const page = await context.newPage();
  const problems = [];
  // Jeder unerwartete Dialog (z. B. „Doppelerfassung") oder JS-Fehler wird als Problem gesammelt.
  page.on("dialog", async (d) => {
    if (/sind sie sicher/i.test(d.message()) || /^\d+ ausgewählte Vorschläge wirklich verwerfen\?$/.test(d.message())) { await d.accept().catch(() => {}); return; } // normale Rückfrage beim Erledigen einer Aufgabe
    problems.push(`Dialog: ${d.message()}`); await d.dismiss().catch(() => {});
  });
  page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
  return { key, user: u, context, page, api: context.request, problems, close: async () => { await context.request.post("/api/user/logout").catch(() => {}); await context.close(); } };
}

/** GET mit kurzem Retry bei Verbindungsabbrüchen (ECONNRESET/socket hang up unter Last) – nur für LESENDE Zugriffe. */
export async function getMitRetry(api, url) {
  let r;
  for (let i = 0; i < 4; i += 1) {
    try { r = await api.get(url); break; } catch (e) { if (i === 3 || !/ECONNRESET|socket hang up|ECONNREFUSED/i.test(String(e.message))) throw e; await sleep(500 * (i + 1)); }
  }
  return r;
}

/** Aufgaben einer Rolle per API lesen (mit Retry). */
export async function listAufgaben(api, role) {
  const r = await getMitRetry(api, `/api/aufgaben?role=${encodeURIComponent(role)}`);
  expect(r.ok(), `GET /api/aufgaben?role=${role} → ${r.status()}`).toBeTruthy();
  return (await r.json()).items;
}

export async function listProtocols(api) {
  let r;
  for (let i = 0; i < 4; i += 1) { // kurze Verbindungsabbrüche (ECONNRESET unter Last) beim LESEN nicht als Testfehler werten
    try { r = await api.get("/api/protocol"); break; } catch (e) { if (i === 3 || !/ECONNRESET|socket hang up|ECONNREFUSED/i.test(String(e.message))) throw e; await sleep(500 * (i + 1)); }
  }
  expect(r.ok(), `GET /api/protocol → ${r.status()}`).toBeTruthy();
  const j = await r.json();
  await r.dispose();
  expect(j.ok).toBe(true);
  return j.items;
}

/**
 * Prüft einen neuen Stand der Protokollliste gegen den zuletzt gesehenen (reine Funktion, ohne Server).
 * Erkennt: verschwundene Einträge, zurückspringende Nummernvergabe, doppelte Nummern.
 * vorher: { ids: Map(id → nr), maxNr } · liefert { problems, naechster }.
 */
export function pruefeProtokollVerlauf(vorher, items) {
  const problems = [];
  const nrVon = (x) => Number(x?.nr);
  const jetzt = new Map(items.map((x) => [x.id, nrVon(x)]));
  const verschwunden = [...vorher.ids].filter(([id]) => !jetzt.has(id));
  if (verschwunden.length) {
    const nrn = verschwunden.map(([, nr]) => nr).sort((a, b) => a - b);
    problems.push(`${verschwunden.length} bereits gesehene Protokolleinträge sind verschwunden (Nr. ${nrn.slice(0, 15).join(", ")}${nrn.length > 15 ? " …" : ""}); vorher ${vorher.ids.size}, jetzt ${items.length}`);
  }
  const maxNr = items.reduce((m, x) => Math.max(m, Number.isFinite(nrVon(x)) ? nrVon(x) : 0), 0);
  if (maxNr < vorher.maxNr) problems.push(`Protokollnummern springen zurück: höchste Nr. war ${vorher.maxNr}, jetzt ${maxNr}`);
  const gezaehlt = new Map();
  for (const x of items) gezaehlt.set(nrVon(x), (gezaehlt.get(nrVon(x)) ?? 0) + 1);
  const doppelt = [...gezaehlt].filter(([nr, n]) => Number.isFinite(nr) && n > 1).map(([nr]) => nr);
  if (doppelt.length) problems.push(`Protokollnummern doppelt vergeben: ${doppelt.slice(0, 15).join(", ")}`);
  // gesehene Einträge bleiben gemerkt, damit ein Verlust auch dann gemeldet wird, wenn später wieder Einträge auftauchen
  const ids = new Map([...vorher.ids, ...jetzt]);
  return { problems, naechster: { ids, maxNr: Math.max(vorher.maxNr, maxNr) } };
}

/**
 * Beobachtet GET /api/protocol im Hintergrund und sammelt Integritätsprobleme (siehe pruefeProtokollVerlauf).
 * Echter Übungslauf: protocol.json war mitten im Lauf leer, die Nummern begannen wieder bei 1 – die CSV hatte alles.
 * const w = beobachteProtokollIntegritaet(api); … ; const probleme = await w.stop();
 */
export function beobachteProtokollIntegritaet(api, { intervallMs = 3000 } = {}) {
  let laeuft = true;
  let stand = { ids: new Map(), maxNr: 0 };
  const probleme = [];
  const schleife = (async () => {
    while (laeuft) {
      try {
        const r = await getMitRetry(api, "/api/protocol");
        if (r.ok()) {
          const items = (await r.json()).items ?? [];
          const erg = pruefeProtokollVerlauf(stand, items);
          for (const m of erg.problems) probleme.push(`${new Date().toLocaleTimeString("de-AT")}: ${m}`);
          // Nach einem Fund gilt der aktuelle Stand als neue Basis, damit nicht jede Runde dasselbe meldet
          stand = erg.problems.length ? pruefeProtokollVerlauf({ ids: new Map(), maxNr: 0 }, items).naechster : erg.naechster;
        }
      } catch { /* kurzzeitige Verbindungsfehler sind hier nicht das Thema */ }
      await sleep(intervallMs);
    }
  })();
  return { stop: async () => { laeuft = false; await schleife; return probleme; } };
}

// Test clients explicitly read the current scope and (for edits) the entity
// revision from the same response. Never retry a rejected mutation with a
// newer generation/revision. The temporary JSON regression job still uses its
// old HTTP contract until the last fixture has been ported.
export async function operationalOptions(api, data, readPath="/api/operational/status", select=null, headers={}) {
  if (process.env.E2E_CORE_SQL !== "1" && process.env.E2E_NO_SERVER !== "1") return {data,headers};
  const response=await api.get(readPath);
  expect(response.ok(), await response.text()).toBeTruthy();
  const raw=response.headers()["x-einfo-operational-scope"];
  expect(raw, readPath+" missing operational scope").toBeTruthy();
  const scope=JSON.parse(raw);
  expect(scope.id).toBeTruthy();
  if(select){
    const entity=select(await response.json());
    expect(entity,readPath+" entity missing").toBeTruthy();
    expect(Number.isSafeInteger(entity.revision),readPath+" entity revision missing").toBe(true);
    data={...data,revision:entity.revision};
  }
  await response.dispose();
  return {data,headers:{"X-EINFO-Operational-Scope":raw,...headers}};
}

export const protocolOptions=(api,nr,data)=>operationalOptions(api,data,"/api/protocol/"+nr,x=>x.item);
export const cardOptions=(api,id,data)=>operationalOptions(api,data,"/api/board",
  b=>Object.values(b.columns).flatMap(c=>c.items).find(c=>c.id===id));
export const taskOptions=(api,role,id,data)=>operationalOptions(api,data,"/api/aufgaben?role="+encodeURIComponent(role),
  b=>b.items.find(t=>t.id===id));

/** Protokoll direkt per API (schnell, z. B. zum Befüllen für Übersichts-/Performance-Tests). */
export async function createProtocolApi(api, p = {}) {
  const { datum, zeit } = nowParts();
  const richtung = p.richtung ?? "ein";
  const body = {
    datum: p.datum ?? datum,
    zeit: p.zeit ?? zeit,
    infoTyp: p.infoTyp ?? "Information",
    anvon: p.anvon ?? "Test Absender",
    information: p.information ?? uniq("API-Meldung"),
    uebermittlungsart: { kanalNr: p.kanalNr ?? "bot", ein: richtung === "ein", aus: richtung === "aus" },
    ergehtAn: p.ergehtAn ?? ["S2"],
    ergehtAnText: p.ergehtAnText ?? (richtung === "aus" ? "Externe Stelle" : ""),
    massnahmen: p.massnahmen ?? [],
    prioritaet: !!p.prioritaet,
    ...(p.zu ? { zu: String(p.zu) } : {}),
    ...(p.extra ?? {}),
  };
  const options=p.headers && Object.keys(p.headers).some(h=>h.toLowerCase()==="x-einfo-operational-scope")
    ? {data:body,headers:p.headers} : await operationalOptions(api,body,undefined,null,p.headers);
  const r = await api.post("/api/protocol", options);
  const j = await r.json().catch(() => ({}));
  const status=r.status();
  await r.dispose();
  return { status, ...j, body };
}

/**
 * Protokoll über die Oberfläche anlegen (Route #/protokoll/neu).
 * Funktioniert mit <textarea name=information> und – nach Einführung des WYSIWYG-Editors – mit einem contenteditable-Editor.
 */
export async function createProtocolUI(page, p = {}) {
  await page.goto("/#/protokoll/neu");
  await expect(page.locator('input[name="datum"]')).toBeVisible();
  return fuelleUndSpeichereProtokoll(page, p);
}

/** Füllt das (bereits geöffnete) Meldungsformular – auch im Aufgabenboard-Dialog – und speichert. */
export async function fuelleUndSpeichereProtokoll(page, p = {}) {
  const richtung = p.richtung ?? "ein";
  const info = p.information ?? uniq("UI-Meldung");
  const ta = page.locator('textarea[name="information"]');

  const fuelle = async () => {
    const { datum, zeit } = nowParts();
    await page.locator('input[name="datum"]').fill(p.datum ?? datum);
    await page.locator('input[name="zeit"]').fill(p.zeit ?? zeit);
    await page.locator(`input[name="infoTyp"][value="${p.infoTyp ?? "Information"}"]`).check();
    await page.locator('input[name="anvonName"]').fill(p.anvon ?? "Test Absender");
    await page.locator('input[name="kanalNr"]').fill(p.kanalNr ?? "bot");
    await page.locator(`input[name="richtung"][value="${richtung}"]`).check();
    if (p.zu) await page.getByTitle("Verknüpfte Protokollnummer (nur bereits vergebene)").selectOption(String(p.zu));
    if (await ta.count()) await ta.fill(info);
    else await page.locator('[contenteditable="true"]').first().fill(info); // WYSIWYG
    for (const key of p.ergehtAn ?? (richtung === "ein" ? ["S2"] : [])) {
      await page.locator(`input[name="ergehtAn"][value="${key}"]`).check();
    }
    const extern = p.ergehtAnText ?? (richtung === "aus" ? "Externe Stelle" : "");
    if (extern) await page.locator('input[name="ergehtAnText"]').fill(extern);
    if (p.prioritaet) await page.locator('input[name="prioritaet"]').check();
    for (const [i, m] of (p.massnahmen ?? []).entries()) {
      if (m.massnahme) await page.locator(`input[name="m_massnahme_${i}"]`).fill(m.massnahme);
      if (m.verantwortlich) await page.locator(`[name="m_verantwortlich_${i}"]`).fill(m.verantwortlich).catch(() => {});
    }
  };
  // Unter Last setzt die Seite das Formular nach dem Laden (Nummer, Vorbelegung) evtl. nochmals zurück → prüfen, ob die Eingaben stehen, sonst neu
  const steht = async () => {
    if (!(await ta.count())) return true;
    return (await ta.inputValue()) === info && (await page.locator('input[name="anvonName"]').inputValue()) === (p.anvon ?? "Test Absender");
  };
  // Die Maske ignoriert Eingaben, solange Berechtigung/Sperre noch nicht geladen sind (Speichern ist dann deaktiviert) → erst abwarten
  await expect(page.getByRole("button", { name: "Speichern", exact: true })).toBeEnabled({ timeout: 30_000 });
  for (let versuch = 1; versuch <= 4; versuch += 1) {
    const fertig = await fuelle().then(() => true, (e) => { if (versuch === 4) throw e; return false; });
    await sleep(200);
    if (fertig && (await steht())) break;
  }

  // Speichern: Wird das Formular kurz vorher von der Maske zurückgesetzt, geht kein POST raus (Pflichtfeld leer) → Stand prüfen, ggf. neu füllen, erneut speichern
  let res = null;
  for (let versuch = 1; versuch <= 3 && !res; versuch += 1) {
    if (!(await steht())) await fuelle();
    const post = page.waitForResponse((r) => r.url().endsWith("/api/protocol") && r.request().method() === "POST", { timeout: 45_000 });
    await page.getByRole("button", { name: p.saveNew ? "Speichern/Neu" : "Speichern", exact: true }).click({ timeout: 45_000 });
    res = await post.catch((e) => { if (versuch === 3) throw e; return null; });
  }
  const j = await res.json().catch(() => ({}));
  // Bearbeitungsansicht verlassen → gibt die Sperre frei (sonst kann z. B. der LtStb die Meldung nicht bestätigen)
  if (p.saveNew) {
    await expect(ta).toHaveValue("");
  } else await page.goto("/#/protokoll");
  return { status: res.status(), ...j, information: info };
}

/**
 * Meldung bestätigen (LtStb) – wie im Betrieb: Meldung zum Bearbeiten öffnen, „bestätigt" anhaken, Speichern.
 * Ist die Meldung gerade bei jemand anderem in Bearbeitung (Sperre), wird es nach kurzer Pause erneut versucht.
 */
export async function bestaetigeProtokollUI(page, nr, { versuche = 20 } = {}) {
  for (let i = 0; i < versuche; i += 1) {
    await page.goto("/#/protokoll"); // Maske verlassen → Sperre wird beim nächsten Öffnen neu angefragt
    await page.goto(`/#/protokoll/edit/${nr}`);
    const box = page.getByLabel("bestätigt:");
    const frei = await expect(box).toBeEnabled({ timeout: 4000 }).then(() => true, () => false);
    if (frei) {
      // Die Maske lädt den Datensatz nach (setzt das Formular zurück) → Haken setzen, kurz warten, prüfen ob er hält, sonst nochmals
      let gesetzt = false;
      for (let k = 0; k < 5 && !gesetzt; k += 1) {
        await box.check({ timeout: 4000 }).catch(() => {});
        await sleep(400);
        gesetzt = await box.isChecked().catch(() => false);
      }
      if (!gesetzt) { await sleep(1500); continue; }
      const put = page.waitForResponse((r) => /\/api\/protocol\/\d+$/.test(r.url()) && r.request().method() === "PUT", { timeout: 45_000 });
      await page.getByRole("button", { name: "Speichern", exact: true }).click({ timeout: 45_000 });
      const res = await put.catch(() => null);
      if (!res) continue;
      if (res.ok()) return { ok: true, status: res.status() };
      if (res.status() !== 423) return { ok: false, status: res.status(), text: await res.text().catch(() => "") };
    }
    await sleep(1500);
  }
  return { ok: false, status: 423, text: "Meldung blieb gesperrt/nicht bestätigbar" };
}

// ------------------------------------------------------------------ Aufgabenboard (Oberfläche)
export const aufgabenKarte = (page, text) => page.locator(".sortable-card", { hasText: text }).first();

/** Neue Aufgabe im Aufgabenboard anlegen („+"-Knopf, Dialog, Anlegen). */
export async function neueAufgabeUI(page, { title, type = "", desc = "" }) {
  await page.goto("/aufgaben");
  // Der Knopf bleibt nach dem Laden deaktiviert, bis Rolle und Konfiguration eingetroffen sind (unter Last mehrere Sekunden).
  const anlegen = page.getByTitle("Aufgabe anlegen");
  await expect(anlegen).toBeEnabled({ timeout: 45_000 });
  await anlegen.click();
  const form = page.locator("form").filter({ has: page.getByRole("button", { name: "Anlegen", exact: true }) });
  // Der Dialog setzt sich zurück, wenn die Konfiguration (/api/aufgaben/config) erst nach dem Tippen eintrifft (behoben im Client,
  // aber ältere Stände auf dem Zielsystem tun es noch) → Eingaben prüfen und notfalls erneut eintragen, sonst blockiert „Pflichtfeld" das Anlegen
  const titelFeld = form.locator("label", { hasText: "Titel" }).locator("input");
  const fuelleDialog = async () => {
    await titelFeld.fill(title);
    if (type) await form.locator("label", { hasText: /^Typ/ }).locator("input").fill(type);
    if (desc) await form.locator("textarea").fill(desc);
  };
  for (let versuch = 1; versuch <= 4; versuch += 1) {
    await fuelleDialog();
    await sleep(300);
    if ((await titelFeld.inputValue()) === title) break;
  }
  // Antwort des Servers mitlesen: Der Dialog schließt sofort, scheitert das Anlegen, bleibt nur ein Fehlerbanner und die Karte fehlt.
  // Ohne Status wäre die Fehlermeldung des Tests nur „Karte nicht gefunden" (Ursache unklar).
  const post = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/api/aufgaben", { timeout: 45_000 }).catch(() => null);
  await form.getByRole("button", { name: "Anlegen", exact: true }).click();
  const res = await post;
  if (!res) throw new Error(`Aufgabe „${title}" anlegen: keine Antwort des Servers innerhalb von 45 s (POST /api/aufgaben)`);
  if (!res.ok()) throw new Error(`Aufgabe „${title}" anlegen: Server antwortete HTTP ${res.status()} ${(await res.text().catch(() => "")).slice(0, 200)}`);
  // Angelegt → die Karte muss im Board erscheinen; wie ein Anwender notfalls einmal „Aktualisieren"
  const sichtbar = await expect(aufgabenKarte(page, title)).toBeVisible({ timeout: 20_000 }).then(() => true, () => false);
  if (!sichtbar) {
    await page.getByRole("button", { name: "Aktualisieren", exact: true }).click({ timeout: 5_000 }).catch(() => {});
    await expect(aufgabenKarte(page, title), `Aufgabe „${title}" wurde vom Server angenommen (HTTP ${res.status()}), erscheint aber nicht im Board`).toBeVisible({ timeout: 25_000 });
  }
}

/**
 * Aufgabenkacheln sind standardmäßig kompakt: dann ist nur der Titel im DOM, die Beschreibung
 * (z. B. die Lauf-Markierung „[RUN#n]" bei automatisch erzeugten Aufgaben) erst nach dem Ausklappen.
 * Klappt alle eingeklappten Kacheln einzeln auf, damit Text in der Beschreibung auffindbar ist.
 */
export async function klappeAufgabenAuf(page) {
  const knopf = page.getByTitle("Aufgabenkachel ausklappen", { exact: true });
  for (let guard = 0; guard < 300 && (await knopf.count()) > 0; guard += 1) {
    await knopf.first().click({ timeout: 10_000 }).catch(() => {});
  }
}

/** Status einer Aufgabe mit „Status weiter" bis zum Zielstatus schalten (Neu → In Bearbeitung → Erledigt). */
export async function aufgabeWeiterschaltenUI(page, text, bisStatus, { pause = () => sleep(150), taskId = null } = {}) {
  const reihe = ["Neu", "In Bearbeitung", "Erledigt"];
  // Mit taskId wird die Karte über das Attribut data-task-id gefunden (unabhängig vom Text, auch bei kompakter Kachel).
  const kartenBasis = taskId ? page.locator(`.sortable-card[data-task-id="${taskId}"]`) : page.locator(".sortable-card", { hasText: text });
  const karte = () => kartenBasis.first();
  const bezeichnung = taskId ? `Aufgabe ${taskId}` : `Aufgabenkarte „${text}"`;
  const spalte = () => page.locator("section.droppable-column", { has: kartenBasis }).first().getAttribute("id", { timeout: 2_000 }).catch(() => null);
  const boardZustand = () => page.locator("section.droppable-column").evaluateAll((els) => els.map((el) => `${el.id}: ${[...el.querySelectorAll(".sortable-card h3")].map((h) => h.textContent.trim().slice(0, 40)).join(" | ")}`)).catch(() => []);
  // Die Karte muss vorhanden sein (Board lädt asynchron). Steht der Text nur in der eingeklappten
  // Beschreibung, werden alle Kacheln aufgeklappt. Fehlt sie danach, ist das ein Fehler und kein stilles Überspringen.
  const gefunden = await expect(karte()).toBeVisible({ timeout: 10_000 }).then(() => true, () => false);
  if (!gefunden) {
    await klappeAufgabenAuf(page);
    await expect(karte(), `${bezeichnung} nicht im Board; Board: ${(await boardZustand()).join(" || ")}`).toBeVisible({ timeout: 20_000 });
  }
  const antworten = [];
  // Wird ein Klick vom Server abgelehnt (z. B. parallele Änderung, veraltete Revision), setzt die Oberfläche zurück.
  // Dann klickt – wie eine Person – der Test erneut; erst nach mehreren Fehlversuchen schlägt er mit Diagnose fehl.
  for (let versuch = 1; versuch <= 8; versuch += 1) {
    const aktuell = await spalte();
    if (!aktuell || reihe.indexOf(aktuell) >= reihe.indexOf(bisStatus)) return aktuell;
    await pause();
    // Die Oberfläche zeigt die neue Spalte sofort (optimistisch). Ein sofortiger weiterer Klick liefe mit veralteter
    // Revision gegen den Server. Daher auf Status-POST und das anschließende Neuladen warten.
    let postGesehen = false;
    const neuGeladen = new Promise((resolve) => {
      const h = (r) => {
        const m = r.request().method(), u = r.url();
        if (m === "POST" && /\/api\/aufgaben\/[^/?]+\/status/.test(u)) { postGesehen = true; antworten.push(r.status()); }
        else if (postGesehen && m === "GET" && /\/api\/aufgaben(\?|$)/.test(u)) { page.off("response", h); resolve(true); }
      };
      page.on("response", h);
      setTimeout(() => { page.off("response", h); resolve(false); }, 20_000);
    });
    await karte().getByTitle("Status weiter").click({ timeout: 45_000 });
    await neuGeladen;
    const gewechselt = await expect.poll(spalte, { timeout: 8_000 }).not.toBe(aktuell).then(() => true, () => false);
    if (!gewechselt && versuch === 8) {
      // Aussagekräftige Diagnose: Spalten und Kartentitel zum Zeitpunkt des Fehlers sowie die Server-Antworten
      const spalten = await boardZustand();
      throw new Error(`${bezeichnung} blieb in „${aktuell}" nach ${versuch} Klicks auf „Status weiter" (HTTP ${antworten.join(", ") || "keine Antwort"}); Board: ${spalten.join(" || ")}`);
    }
  }
  return bisStatus;
}

/**
 * Meldestelle schließt eine Meldung ab – wie im Betrieb der Knopf „Erledigt" (speichern + abschließen + drucken, setzt DuMeBest).
 * Verlangt der Server die Bestätigung „durch LtStb manuell abgezeichnet" (ausgehend an Externe), wird sie mit „Ok" bestätigt.
 * Ist die Meldung gerade gesperrt (z. B. LtStb bestätigt sie), wird nach kurzer Pause erneut versucht.
 */
export async function erledigeProtokollUI(page, nr, { versuche = 10 } = {}) {
  const api = page.context().request;
  const erledigt = async () => (await listProtocols(api)).find((x) => x.nr === nr)?.DuMeBest === true;
  for (let i = 0; i < versuche; i += 1) {
    if (await erledigt()) return { ok: true };
    await page.goto("/#/protokoll"); // Maske verlassen → Sperre freigeben
    await page.goto(`/#/protokoll/edit/${nr}`);
    const knopf = page.getByRole("button", { name: "Erledigt", exact: true });
    const frei = await expect(knopf).toBeEnabled({ timeout: 8_000 }).then(() => true, () => false);
    if (frei) {
      await knopf.click({ timeout: 15_000 }).catch(() => {});
      // Der Bestätigungsdialog (Meldung vom Leiter des Stabes manuell abgezeichnet) erscheint erst nach Speichern und
      // Finalisieren. isVisible() wartet nicht. Daher bis zu 10 s abwechselnd prüfen, ob der Dialog da ist oder die Meldung
      // schon ohne Dialog abgeschlossen wurde (dann nicht unnötig weiter warten).
      const ok = page.getByRole("button", { name: "Ok", exact: true });
      for (let t = 0; t < 40; t += 1) {
        if (await ok.isVisible().catch(() => false)) { await ok.click().catch(() => {}); break; }
        if (t % 4 === 3 && (await erledigt().catch(() => false))) break;
        await sleep(250);
      }
      const fertig = await expect.poll(erledigt, { timeout: 20_000 }).toBe(true).then(() => true, () => false);
      if (fertig) {
        // Nach dem Abschließen druckt die Maske und wechselt DANACH selbst zur Übersicht → abwarten, sonst reißt sie die nächste Maske weg
        await expect(page).toHaveURL(/#\/protokoll\/?$/, { timeout: 30_000 }).catch(() => {});
        await page.goto("/#/protokoll");
        return { ok: true };
      }
    }
    await sleep(1500);
  }
  return { ok: false, text: `Meldung ${nr} blieb offen (gesperrt/nicht abschließbar)` };
}

/** Meldung „aus Aufgabe erstellen" (Weg für Rollen ohne Protokoll-Schreibrecht, wie im Übungslauf S4/S5). */
export async function protokollAusAufgabeUI(page, aufgabe, p = {}) {
  await neueAufgabeUI(page, aufgabe);
  await aufgabenKarte(page, aufgabe.title).getByTitle("Meldung aus Aufgabe erstellen").click();
  await expect(page.locator('input[name="datum"]')).toBeVisible({ timeout: 15_000 });
  return fuelleUndSpeichereProtokoll(page, p);
}

/** Wartet, bis die Übersicht eine Zeile mit dem Text enthält. */
export async function expectInOverview(page, text) {
  await page.goto("/#/protokoll");
  await expect(page.locator("table tbody tr", { hasText: text }).first()).toBeVisible({ timeout: 15_000 });
}

/** Prüft die im Projekt festgelegten Pflichtfelder eines Protokolleintrags (vgl. Projektbeschreibung). */
export function assertProtocolShape(e, { richtung, nachErledigt = false } = {}) {
  const errs = [];
  for (const f of ["datum", "zeit", "anvon", "infoTyp", "information"]) if (!String(e?.[f] ?? "").trim()) errs.push(`${f} fehlt`);
  if (!Number.isFinite(Number(e?.nr))) errs.push("nr fehlt");
  // Frisch angelegt: printCount 0. Nach „Erledigt" der Meldestelle wurde gedruckt → ganze Zahl >= 0
  if (nachErledigt ? !(Number.isInteger(Number(e?.printCount)) && Number(e.printCount) >= 0) : Number(e?.printCount) !== 0) errs.push(`printCount=${e?.printCount} (erwartet ${nachErledigt ? "Zahl >= 0" : "0"})`);
  const u = e?.uebermittlungsart;
  if (!u || typeof u !== "object") errs.push("uebermittlungsart fehlt");
  else {
    if (!("kanalNr" in u)) errs.push("kanalNr fehlt");
    if (!u.ein && !u.aus) errs.push("weder ein noch aus");
    if (richtung === "ein" && !u.ein) errs.push("ein erwartet");
    if (richtung === "aus" && !u.aus) errs.push("aus erwartet");
  }
  return errs;
}

/** Viele Protokolle mit begrenzter Parallelität anlegen (für Übersichts-/Performance-Tests). */
export async function seedProtocols(api, count, { concurrency = 6, make } = {}) {
  const results = [];
  let next = 0;
  const worker = async () => {
    while (next < count) {
      const i = next++;
      const p = make ? make(i) : { information: uniq(`Seed-${i}`), richtung: i % 3 === 0 ? "aus" : "ein", infoTyp: ["Information", "Auftrag", "Lagemeldung"][i % 3], anvon: `Quelle ${i % 7}` };
      results[i] = await createProtocolApi(api, p);
    }
  };
  await Promise.all(Array.from({ length: concurrency }, worker));
  return results;
}

/** Sammelt alle API-Antworten >= 500 und fehlgeschlagene Requests einer Seite. */
export function watchServerErrors(page, bucket) {
  page.on("response", (r) => { if (r.status() >= 500) bucket.push(`${r.status()} ${r.request().method()} ${r.url()}`); });
  page.on("requestfailed", (r) => { if (new URL(r.url()).origin === new URL(page.url() || "http://x").origin && !/socket\.io/i.test(r.url()) && r.failure()?.errorText !== "net::ERR_ABORTED") bucket.push(`FAILED ${r.method()} ${r.url()} (${r.failure()?.errorText})`); });
}

export const percentile = (arr, p) => {
  const s = [...arr].sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)] : 0;
};
