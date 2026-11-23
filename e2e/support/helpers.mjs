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
  page.on("dialog", async (d) => { problems.push(`Dialog: ${d.message()}`); await d.dismiss().catch(() => {}); });
  page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
  return { key, user: u, context, page, api: context.request, problems, close: async () => { await context.request.post("/api/user/logout").catch(() => {}); await context.close(); } };
}

export async function listProtocols(api) {
  const r = await api.get("/api/protocol");
  expect(r.ok(), `GET /api/protocol → ${r.status()}`).toBeTruthy();
  const j = await r.json();
  expect(j.ok).toBe(true);
  return j.items;
}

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
  const r = await api.post("/api/protocol", { data: body, ...(p.headers ? { headers: p.headers } : {}) });
  const j = await r.json().catch(() => ({}));
  return { status: r.status(), ...j, body };
}

/**
 * Protokoll über die Oberfläche anlegen (Route #/protokoll/neu).
 * Funktioniert mit <textarea name=information> und – nach Einführung des WYSIWYG-Editors – mit einem contenteditable-Editor.
 */
export async function createProtocolUI(page, p = {}) {
  const { datum, zeit } = nowParts();
  const richtung = p.richtung ?? "ein";
  await page.goto("/#/protokoll/neu");
  await expect(page.locator('input[name="datum"]')).toBeVisible();

  await page.locator('input[name="datum"]').fill(p.datum ?? datum);
  await page.locator('input[name="zeit"]').fill(p.zeit ?? zeit);
  await page.locator(`input[name="infoTyp"][value="${p.infoTyp ?? "Information"}"]`).check();
  await page.locator('input[name="anvonName"]').fill(p.anvon ?? "Test Absender");
  await page.locator('input[name="kanalNr"]').fill(p.kanalNr ?? "bot");
  await page.locator(`input[name="richtung"][value="${richtung}"]`).check();

  const info = p.information ?? uniq("UI-Meldung");
  const ta = page.locator('textarea[name="information"]');
  if (await ta.count()) await ta.fill(info);
  else await page.locator('[contenteditable="true"]').first().fill(info); // WYSIWYG

  for (const key of p.ergehtAn ?? (richtung === "ein" ? ["S2"] : [])) {
    await page.locator(`input[name="ergehtAn"][value="${key}"]`).check();
  }
  const extern = p.ergehtAnText ?? (richtung === "aus" ? "Externe Stelle" : "");
  if (extern) await page.locator('input[name="ergehtAnText"]').fill(extern);

  if (p.prioritaet) await page.locator('input[name="prioritaet"]').check();
  for (const [i, m] of (p.massnahmen ?? []).entries()) {
    await page.locator(`input[name="m_massnahme_${i}"]`).fill(m.massnahme ?? "");
    if (m.verantwortlich) await page.locator(`[name="m_verantwortlich_${i}"]`).fill(m.verantwortlich).catch(() => {});
  }

  const post = page.waitForResponse((r) => r.url().endsWith("/api/protocol") && r.request().method() === "POST", { timeout: 15_000 });
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  const res = await post;
  const j = await res.json().catch(() => ({}));
  return { status: res.status(), ...j, information: info };
}

/** Wartet, bis die Übersicht eine Zeile mit dem Text enthält. */
export async function expectInOverview(page, text) {
  await page.goto("/#/protokoll");
  await expect(page.locator("table tbody tr", { hasText: text }).first()).toBeVisible({ timeout: 15_000 });
}

/** Prüft die im Projekt festgelegten Pflichtfelder eines Protokolleintrags (vgl. Projektbeschreibung). */
export function assertProtocolShape(e, { richtung } = {}) {
  const errs = [];
  for (const f of ["datum", "zeit", "anvon", "infoTyp", "information"]) if (!String(e?.[f] ?? "").trim()) errs.push(`${f} fehlt`);
  if (!Number.isFinite(Number(e?.nr))) errs.push("nr fehlt");
  if (Number(e?.printCount) !== 0) errs.push(`printCount=${e?.printCount} (erwartet 0)`);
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
