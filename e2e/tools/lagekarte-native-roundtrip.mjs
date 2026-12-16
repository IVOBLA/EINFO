// Nativer Export-/Import-Zyklus der Lagekarte (lokal, offline, headless) – Nachweiswerkzeug für AP1/AP5.
//
// Lädt index.html + main.js einer Lagekarte-Version (Standard: Repo-Cache) über einen lokalen
// Server, blockiert alle externen Requests und prüft mit den Original-Dialogen:
//   1. natives Polygon mit Stil, Beschriftung und Zusatzoption esasLink anlegen und exportieren,
//   2. in frischem Browser (leere IndexedDB) importieren → Geometrie/Stil/Beschriftung/Bearbeitbarkeit,
//   3. erneut exportieren → Werte unverändert,
//   4. Datei ohne esasLink importieren → identische Darstellung.
// Ersetzt NICHT den Abnahmetest A11 mit der unveränderten Originalanwendung auf einem fremden Rechner.
//
// Aufruf (aus e2e/):  node tools/lagekarte-native-roundtrip.mjs [bundle-ordner] [ausgabeordner]
//   bundle-ordner  Standard: ../server/data/assetcache/www.lagekarte.info/de
//   CHROME_PATH    optional: Pfad zu Chrome/Chromium (sonst Playwright-Kanal "chrome")
// Exit-Code 0 nur, wenn alle Prüfungen bestanden sind.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const deDir = process.argv[2] || path.resolve(here, "../../server/data/assetcache/www.lagekarte.info/de");
const outDir = process.argv[3] || path.resolve(here, "../test-results/lagekarte-roundtrip");
fs.mkdirSync(outDir, { recursive: true });
const html = fs.readFileSync(path.join(deDir, "index.html"));
const js = fs.readFileSync(path.join(deDir, "main.js"));

const server = http.createServer((req, res) => {
  const u = new URL(req.url, "http://x");
  if (u.pathname === "/api/assetproxy/de/" || u.pathname === "/api/assetproxy/de/index.html") {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" }); return res.end(html);
  }
  if (u.pathname === "/api/assetproxy/de/main.js") {
    res.writeHead(200, { "content-type": "application/javascript" }); return res.end(js);
  }
  res.writeHead(204); res.end();
}).listen(0, "127.0.0.1");
await new Promise(r => server.once("listening", r));
const base = `http://127.0.0.1:${server.address().port}/api/assetproxy/de/?target=x`;

const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" });
const log = [];

async function openApp() {
  const ctx = await browser.newContext({ acceptDownloads: true });
  await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)/, r => r.abort());
  const page = await ctx.newPage();
  page.on("pageerror", e => log.push("pageerror: " + e.message.slice(0, 200)));
  await page.goto(base, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => window.map && window.zeichnungen && window.L, null, { timeout: 30000 });
  await page.waitForTimeout(1500);
  return { ctx, page };
}

async function exportNative(page, file) {
  await page.evaluate(() => {
    const tab = document.querySelector("#save-tab");
    if (tab && window.jQuery) window.jQuery(tab).triggerHandler("click");
    else if (tab) tab.click();
  });
  await page.waitForSelector("#save #btn-export-data", { state: "attached", timeout: 10000 });
  await page.evaluate(() => document.querySelector("#save #btn-export-data").click());
  await page.waitForSelector("#customBody #export-format-select", { state: "attached", timeout: 10000 });
  await page.waitForTimeout(400);
  const dl = page.waitForEvent("download", { timeout: 10000 });
  await page.evaluate(() => {
    const f = document.querySelector("#export-format-select"); f.value = "Lagekarte";
    const t = document.querySelector("#export-type-select"); t.value = "Download";
    document.querySelector("#btn-custom").click();
  });
  const d = await dl;
  await d.saveAs(file);
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

async function importNative(page, text) {
  await page.evaluate(() => {
    const tab = document.querySelector("#save-tab");
    if (tab && window.jQuery) window.jQuery(tab).triggerHandler("click");
  });
  await page.waitForSelector("#save #btn-import-data", { state: "attached", timeout: 10000 });
  await page.evaluate(() => document.querySelector("#save #btn-import-data").click());
  await page.waitForSelector("#customBody #import-type-select", { state: "attached", timeout: 10000 });
  await page.waitForTimeout(400);
  await page.evaluate(t => {
    const s = document.querySelector("#import-type-select"); s.value = "Text";
    s.dispatchEvent(new Event("change", { bubbles: true }));
    if (window.jQuery) window.jQuery(s).trigger("change");
    document.querySelector("#import-text").value = t;
    document.querySelector("#btn-custom").click();
  }, text);
  await page.waitForTimeout(1500);
}

const inspect = page => page.evaluate(() => {
  const out = [];
  window.zeichnungen.eachLayer(l => out.push({
    cls: l instanceof L.Polygon ? "Polygon" : l instanceof L.Polyline ? "Polyline" : l instanceof L.Marker ? "Marker" : "?",
    latlngs: l.getLatLngs ? JSON.stringify(l.getLatLngs()).slice(0, 120) : null,
    color: l.options.color, weight: l.options.weight, fillOpacity: l.options.fillOpacity, dashArray: l.options.dashArray,
    esasLink: l.options.esasLink ?? null, infoData: l.infoData ?? null,
    hasContextMenu: !!l.options.contextmenu, pmEnabled: !!l.pm,
  }));
  return out;
});

try {
  // 1) Zeichnung anlegen wie ein Adapter es tun würde (natives L.Polygon in "zeichnungen")
  const a = await openApp();
  await a.page.evaluate(() => {
    const p = L.polygon([[46.72, 14.08], [46.73, 14.10], [46.715, 14.11]], {
      color: "#c62828", weight: 4, fillColor: "#ef9a9a", fillOpacity: 0.25, dashArray: "8,6",
      esasLink: { v: 1, lid: "0b6c3d0e-1111-4222-8333-944455556666" },
    });
    p.infoData = { label: "EA Nord", bezeichnung: "Einsatzabschnitt Nord", textColor: "#000", bgColor: "#fff" };
    p.addTo(window.zeichnungen);
    window.map.fitBounds(p.getBounds());
  });
  const exp1 = await exportNative(a.page, path.join(outDir, "export1_lagekarte.json"));
  log.push("export1 ok, top-level keys: " + Object.keys(exp1).join(","));
  await a.ctx.close();

  // 2) Frischer Browser (leere IndexedDB) – nativer Import
  const b = await openApp();
  await importNative(b.page, fs.readFileSync(path.join(outDir, "export1_lagekarte.json"), "utf8"));
  const afterImport = await inspect(b.page);
  fs.writeFileSync(path.join(outDir, "after_import.json"), JSON.stringify(afterImport, null, 2));
  // 3) Erneuter Export aus der importierten Karte
  const exp2 = await exportNative(b.page, path.join(outDir, "export2_lagekarte.json"));
  await b.ctx.close();

  // 4) Import einer Datei OHNE esasLink (Original-Inhalt ohne ESAS-Metadaten)
  const stripped = JSON.parse(JSON.stringify(exp1));
  for (const fc of stripped.features) for (const f of fc.features) delete f.properties?.options?.esasLink;
  const c = await openApp();
  await importNative(c.page, JSON.stringify(stripped));
  fs.writeFileSync(path.join(outDir, "after_import_stripped.json"), JSON.stringify(await inspect(c.page), null, 2));
  await c.ctx.close();

  const f1 = exp1.features.flatMap(fc => fc.features.map(f => ({ layer: fc.name, ...f })));
  const f2 = exp2.features.flatMap(fc => fc.features.map(f => ({ layer: fc.name, ...f })));
  const strippedImport = JSON.parse(fs.readFileSync(path.join(outDir, "after_import_stripped.json"), "utf8"));
  const checks = {
    importEinObjekt: afterImport.length === 1 && afterImport[0].cls === "Polygon",
    stilErhalten: afterImport[0]?.color === "#c62828" && afterImport[0]?.weight === 4 && afterImport[0]?.dashArray === "8,6",
    beschriftungErhalten: afterImport[0]?.infoData?.label === "EA Nord",
    bearbeitbar: afterImport[0]?.hasContextMenu === true && afterImport[0]?.pmEnabled === true,
    esasLinkToleriert: afterImport[0]?.esasLink?.lid === "0b6c3d0e-1111-4222-8333-944455556666",
    reexportUnveraendert: JSON.stringify(f2[0]?.geometry) === JSON.stringify(f1[0]?.geometry)
      && f2[0]?.properties?.options?.esasLink?.lid === f1[0]?.properties?.options?.esasLink?.lid,
    ohneEsasLinkGleich: strippedImport.length === 1 && strippedImport[0].esasLink === null && strippedImport[0].color === "#c62828",
  };
  fs.writeFileSync(path.join(outDir, "summary.json"), JSON.stringify({ log, checks, export1Features: f1, export2Features: f2 }, null, 2));
  console.log(JSON.stringify({ log, checks }, null, 2));
  process.exitCode = Object.values(checks).every(Boolean) ? 0 : 1;
} catch (e) {
  console.log("FEHLER:", e.message, "\n", log.join("\n"));
  process.exitCode = 1;
} finally {
  await browser.close(); server.close();
}
