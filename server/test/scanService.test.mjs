// Meldezettel-Scan: eSCL-Ablauf, Scan-Eingang, Vorschläge für das Formular, Einstellungen
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createEsclClient, parseCapabilities, scanSettingsXml } from "../services/scan/escl.mjs";
import { createScanInbox, cropName } from "../services/scan/scanInbox.mjs";
import { createScanLayoutStore } from "../services/scan/scanLayoutStore.mjs";
import { createScanService } from "../services/scan/scanService.mjs";
import { buildScanPrefill } from "../utils/scanPrefill.mjs";
import { validateScanConfig, normalizeScanConfig, normalizeScannerUrl } from "../utils/scanConfig.mjs";
import { isMeldestelle } from "../routes/scanRoutes.mjs";

const CAPS = `<?xml version="1.0"?><scan:ScannerCapabilities xmlns:scan="x" xmlns:pwg="y">
<pwg:Version>2.63</pwg:Version><pwg:MakeAndModel>Muster MFP 4000</pwg:MakeAndModel>
<scan:Platen><scan:PlatenInputCaps><scan:MaxWidth>2550</scan:MaxWidth><scan:MaxHeight>3508</scan:MaxHeight>
<scan:SettingProfiles><scan:SettingProfile><scan:ColorModes><scan:ColorMode>Grayscale8</scan:ColorMode><scan:ColorMode>RGB24</scan:ColorMode></scan:ColorModes>
<scan:DocumentFormats><pwg:DocumentFormat>image/jpeg</pwg:DocumentFormat><pwg:DocumentFormat>application/pdf</pwg:DocumentFormat></scan:DocumentFormats>
<scan:SupportedResolutions><scan:DiscreteResolutions><scan:DiscreteResolution><scan:XResolution>300</scan:XResolution></scan:DiscreteResolution>
<scan:DiscreteResolution><scan:XResolution>600</scan:XResolution></scan:DiscreteResolution></scan:DiscreteResolutions></scan:SupportedResolutions>
</scan:SettingProfile></scan:SettingProfiles></scan:PlatenInputCaps></scan:Platen>
<scan:Adf><scan:AdfSimplexInputCaps><scan:MaxWidth>2550</scan:MaxWidth><scan:MaxHeight>4200</scan:MaxHeight>
<scan:ColorModes><scan:ColorMode>Grayscale8</scan:ColorMode></scan:ColorModes>
<pwg:DocumentFormat>image/jpeg</pwg:DocumentFormat><scan:XResolution>200</scan:XResolution><scan:XResolution>300</scan:XResolution>
</scan:AdfSimplexInputCaps></scan:Adf></scan:ScannerCapabilities>`;

function fakeScanner({ pages = 2, state = "Idle", adf = "ScannerAdfLoaded" } = {}) {
  const calls = [];
  let delivered = 0;
  const requestFn = async (url, opts = {}) => {
    calls.push([opts.method || "GET", url, opts.body || null]);
    if (url.endsWith("/eSCL/ScannerCapabilities")) return { status: 200, headers: {}, body: Buffer.from(CAPS) };
    if (url.endsWith("/eSCL/ScannerStatus")) return { status: 200, headers: {}, body: Buffer.from(`<a><pwg:State>${state}</pwg:State><scan:AdfState>${adf}</scan:AdfState></a>`) };
    if (url.endsWith("/eSCL/ScanJobs") && opts.method === "POST") return { status: 201, headers: { location: "/eSCL/ScanJobs/42" }, body: Buffer.alloc(0) };
    if (url.endsWith("/ScanJobs/42/NextDocument")) {
      if (delivered < pages) return { status: 200, headers: {}, body: Buffer.from(`page-${++delivered}`) };
      return { status: 404, headers: {}, body: Buffer.alloc(0) };
    }
    if (opts.method === "DELETE") return { status: 200, headers: {}, body: Buffer.alloc(0) };
    return { status: 500, headers: {}, body: Buffer.alloc(0) };
  };
  return { requestFn, calls };
}

test("eSCL: Fähigkeiten lesen und Einstellungen erzeugen", () => {
  const caps = parseCapabilities(CAPS);
  assert.equal(caps.model, "Muster MFP 4000");
  assert.deepEqual(caps.platen.resolutions, [300, 600]);
  assert.deepEqual(caps.feeder.resolutions, [200, 300]);
  assert.ok(caps.feeder.formats.includes("image/jpeg"));
  const xml = scanSettingsXml({ source: "Feeder", resolution: 300, colorMode: "Grayscale8", maxWidth: 2550, maxHeight: 3000 });
  assert.match(xml, /<pwg:InputSource>Feeder<\/pwg:InputSource>/);
  assert.match(xml, /<pwg:Height>3000<\/pwg:Height>/, "auf das Gerätemaximum begrenzt");
  assert.match(xml, /<scan:XResolution>300<\/scan:XResolution>/);
});

test("eSCL: Einzug liefert alle Seiten, Auftrag wird danach gelöscht", async () => {
  const fake = fakeScanner({ pages: 3 });
  const client = createEsclClient({ url: "http://scanner.local", requestFn: fake.requestFn });
  const got = [];
  const n = await client.scan({ source: "Feeder", resolution: 300, colorMode: "Grayscale8", onPage: async (b) => got.push(b.toString()) });
  assert.equal(n, 3);
  assert.deepEqual(got, ["page-1", "page-2", "page-3"]);
  await new Promise((r) => setImmediate(r));
  assert.ok(fake.calls.some(([m, u]) => m === "DELETE" && u === "http://scanner.local/eSCL/ScanJobs/42"));
  const glass = fakeScanner({ pages: 3 });
  const one = await createEsclClient({ url: "http://scanner.local", requestFn: glass.requestFn })
    .scan({ source: "Platen", resolution: 300, colorMode: "Grayscale8", onPage: async () => {} });
  assert.equal(one, 1, "Glas: genau eine Seite");
});

test("eSCL: beschäftigter Scanner, leerer Einzug, fehlende Adresse", async () => {
  const busy = createEsclClient({ url: "http://s", requestFn: fakeScanner({ state: "Processing" }).requestFn });
  await assert.rejects(busy.scan({ source: "Feeder", resolution: 300, colorMode: "Grayscale8", onPage: async () => {} }), { code: "BUSY" });
  const empty = createEsclClient({ url: "http://s", requestFn: fakeScanner({ adf: "ScannerAdfEmpty" }).requestFn });
  await assert.rejects(empty.scan({ source: "Feeder", resolution: 300, colorMode: "Grayscale8", onPage: async () => {} }), { code: "ADF_EMPTY" });
  assert.throws(() => createEsclClient({ url: "" }), { code: "NOT_CONFIGURED" });
});

test("Einstellungen: Standard aus, strenge Prüfung beim Speichern", () => {
  const d = normalizeScanConfig({});
  assert.equal(d.enabled, false);
  assert.deepEqual(d.print, { blank: false, entries: false }, "Passmarken-Druck ist optional und standardmäßig aus");
  assert.equal(normalizeScannerUrl(" https://10.0.0.5:443/eSCL/ "), "https://10.0.0.5");
  const ok = validateScanConfig({ enabled: true, escl: { url: "http://10.0.0.5", source: "Platen", resolution: 200 }, print: { blank: true } });
  assert.equal(ok.escl.source, "Platen");
  assert.equal(ok.print.blank, true);
  assert.equal(ok.print.entries, false);
  for (const bad of [{ enabled: "ja" }, { escl: { url: "ftp://x" } }, { escl: { url: "http://u:p@x" } }, { escl: { resolution: 600 } },
    { escl: { source: "Fax" } }, { escl: { timeoutSeconds: 5 } }, { print: { blank: 1 } }, null, []])
    assert.throws(() => validateScanConfig(bad), { status: 400 }, JSON.stringify(bad));
});

test("Nur die Meldestelle darf scannen", () => {
  assert.equal(isMeldestelle({ id: "u1", role: "MS" }), true);
  assert.equal(isMeldestelle({ id: "u1", roles: [{ id: "Meldestelle" }] }), true);
  assert.equal(isMeldestelle({ id: "u1", role: "S2" }), false);
  assert.equal(isMeldestelle(null), false);
});

const fields = (over) => ({
  "typ.Information": { type: "box", checked: false }, "typ.Auftrag": { type: "box", checked: true }, "typ.Lagemeldung": { type: "box", checked: false },
  "richtung.ein": { type: "box", checked: true }, "richtung.aus": { type: "box", checked: false },
  "ergehtAn.S2": { type: "box", checked: false, printedChecked: false }, "ergehtAn.S3": { type: "box", checked: true, printedChecked: false },
  "m0.done": { type: "box", checked: true, printedChecked: false }, "m1.done": { type: "box", checked: false, printedChecked: false },
  datum: { type: "text", label: "Datum", ink: true, empty: true }, information: { type: "text", label: "Information/Auftrag", ink: true, empty: true },
  rueckmeldung1: { type: "text", label: "Rückmeldung 1", ink: false, empty: true },
  ...over,
});

test("Neue Meldungen: Protokollnummer wird nicht als Handschrift-Feld ausgewertet, ZU schon", () => {
  const recognition = { payload:{kind:"blank"}, fields:fields({
    nr:{type:"text",label:"Protokoll-Nr",ink:true,empty:true},
    zu:{type:"text",label:"ZU",ink:true,empty:true},
  }) };
  assert.deepEqual(buildScanPrefill(recognition).handwritten,["datum","zu","information"]);
});

test("Vorschlag Fall A: Ankreuzfelder werden übernommen, Unklares als Hinweis", () => {
  const r = buildScanPrefill({ payload: { kind: "blank" }, fields: fields({}) });
  assert.deepEqual(r.prefill, { kind: "blank", infoTyp: "Auftrag", richtung: "ein", ergehtAn: ["S3"], doneRows: [0] });
  assert.deepEqual(r.handwritten, ["datum", "information"]);
  assert.deepEqual(r.warnings, []);
  const unclear = buildScanPrefill({ payload: { kind: "blank" }, fields: fields({ "typ.Information": { type: "box", checked: true }, "richtung.ein": { type: "box", checked: false } }) });
  assert.equal(unclear.prefill.infoTyp, "");
  assert.equal(unclear.prefill.richtung, "");
  assert.equal(unclear.warnings.length, 2);
});

test("Vorschlag Fall B: nur Ergänzungen, nichts wird überschrieben", () => {
  const rec = {
    payload: { kind: "entry", nr: 17 }, layout: { revision: 3 },
    fields: fields({
      "ergehtAn.S2": { type: "box", checked: true, printedChecked: true },
      rueckmeldung1: { type: "text", label: "Rückmeldung 1", ink: true, empty: true },
      information: { type: "text", label: "Information/Auftrag", ink: true, empty: false },
      datum: { type: "text", label: "Datum", ink: true, empty: false },
    }),
  };
  const entry = { revision: 3, ergehtAn: ["S2"], massnahmen: [{ done: false }], rueckmeldung1: "" };
  const r = buildScanPrefill(rec, entry);
  assert.deepEqual(r.prefill, { kind: "entry", nr: 17, ergehtAnAdd: ["S3"], doneRows: [0] });
  assert.deepEqual(r.handwritten, ["rueckmeldung1"], "gedruckte Felder zählen nicht als Ergänzung");
  assert.ok(r.warnings.some((w) => /Typ\/Richtung/.test(w)));
  const changed = buildScanPrefill(rec, { ...entry, revision: 5, rueckmeldung1: "schon da", ergehtAn: ["S2", "S3"], massnahmen: [{ done: true }] });
  assert.deepEqual(changed.prefill.ergehtAnAdd, []);
  assert.deepEqual(changed.prefill.doneRows, []);
  assert.ok(changed.warnings.some((w) => /inzwischen bereits ausgefüllt/.test(w)));
  assert.ok(changed.warnings.some((w) => /nach dem Druck geändert/.test(w)));
});

test("Meldungsergänzung: nur der separate Ausschnitt wird zur KI weitergereicht", () => {
  const recognition = { payload: { kind: "entry", nr: 1 }, fields: {
    information: { type: "text", empty: false, ink: true },
    informationAddition: { type: "text", empty: true, ink: true, label: "Ergänzung" },
  } };
  const entry = { information: "Gedruckter Text", rueckmeldung1: "Vorhandene Rückmeldung" };
  const result = buildScanPrefill(recognition, entry);
  assert.deepEqual(result.handwritten, ["informationAddition"]);
  assert.ok(result.warnings.some(w => w.includes("im Feld Information/Auftrag ergänzen")));
  assert.equal(result.prefill.information, undefined);
  assert.equal(entry.information, "Gedruckter Text");
  assert.equal(entry.rueckmeldung1, "Vorhandene Rückmeldung");
});

test("Ein beim Druck und in der aktuellen Meldung leerer Kanal erhält einen eigenen Vorschlag",()=>{
  const rec={payload:{kind:"entry",nr:1},fields:{kanal:{type:"text",label:"Kanal",empty:true,ink:true}}};
  assert.deepEqual(buildScanPrefill(rec,{uebermittlungsart:{kanalNr:""}}).handwritten,["kanal"]);
  assert.deepEqual(buildScanPrefill(rec,{uebermittlungsart:{kanalNr:"Funk"}}).handwritten,[]);
});
test("Drucktext und Handschrift: gemessene Grenze und ältere Ausdrucke", async () => {
  const { informationAddition, CROP_SCALE } = await import("../services/scan/recognize.mjs");
  const { decodeImage } = await import("../services/scan/imageOps.mjs");
  const w = 500, h = 500, data = new Uint8Array(w*h).fill(230);
  const stroke = (top, left, width, height, gray) => {
    for (let y = top; y < top + height; y++) for (let x = left; x < left + width; x += 5) data[y*w+x] = gray;
  };
  // Vier kurze Druckzeilen oben, mit normalem Zeilenabstand.
  for (let i=0; i<4; i++) stroke(4+i*31, 10, 250, 22, 30);
  const field = { rect: [0, 100, w/CROP_SCALE+10, h/CROP_SCALE+10], empty: false };
  const measured = { ...field, printedTextBottom: 100+5+119/CROP_SCALE };
  assert.equal(informationAddition({w,h,data}, field), null);
  assert.equal(informationAddition({w,h,data}, measured), null);
  // Drei neue, hellere Zeilen mit Abstand vom Drucktext.
  for (let i=0; i<3; i++) stroke(180+i*80, 20, 200, 30, 165);
  for (const f of [field, measured]) {
    const addition = informationAddition({w,h,data}, f);
    assert.ok(addition?.ink);
    const crop = decodeImage(addition.crop);
    assert.ok(crop.data.some(v => v === 165));
    assert.ok(!crop.data.some(v => v === 30), "Drucktext wird nie an Scan-KI übergeben");
  }
  assert.equal(informationAddition({w,h,data}, field, false), null, "mehrdeutiger alter Druckblock");
});

test("Scan-Eingang: Ablage, Bildnamen, Bereinigung nach Arbeitsbereich", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "einfo-scan-inbox-"));
  try {
    const inbox = createScanInbox({ dir });
    const a = await inbox.create({ scope: { id: "s1", generation: 1 }, status: "ready" }, { "page.png": Buffer.from("p"), [cropName("m0.massnahme")]: Buffer.from("c") });
    assert.equal(cropName("m0.massnahme"), "crops/m0_massnahme.png");
    assert.equal((await inbox.readImage(a.id, "crops/m0_massnahme.png")).toString(), "c");
    await assert.rejects(inbox.readImage(a.id, "../item.json"), { status: 400 });
    await assert.rejects(inbox.get("../../etc"), { status: 400 });
    await inbox.create({ scope: { id: "s2", generation: 1 }, status: "ready" });
    assert.equal((await inbox.list()).length, 2);
    await inbox.prune((item) => item.scope.id === "s2");
    const rest = await inbox.list();
    assert.equal(rest.length, 1);
    assert.equal(rest[0].scope.id, "s2");
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test("Scan-Dienst: unlesbare Seite landet mit Begründung im Eingang; Übernahme legt Scan in der Dateiablage ab", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "einfo-scan-svc-"));
  try {
    const scope = { id: "s1", generation: 2 };
    const added = [];
    const files = {
      mkdir: async () => { throw Object.assign(new Error("Name bereits vorhanden"), { status: 409 }); },
      addFile: async (rel, name, tmp, user) => { added.push({ rel, name, user: user.id, bytes: (await fs.readFile(tmp)).length }); return { path: `${rel}/${name}` }; },
    };
    let emitted = 0;
    const service = createScanService({
      configStore: { load: async () => normalizeScanConfig({ enabled: true }) },
      inbox: createScanInbox({ dir }), layoutStore: { load: async () => null }, getScope: async () => scope, readEntry: async () => null,
      files, emit: () => { emitted++; }, logger: { warn() {} },
    });
    const actor = { id: "u1", label: "Meldestelle 1" };
    assert.equal((await service.config()).escl.url, "", "kein Netzwerkscanner eingerichtet");
    await assert.rejects(service.startScan({ actor }), { status: 409 });
    const { item: failed } = await service.upload(Buffer.from("kein bild"), { actor });
    assert.equal(failed.origin, "upload");
    assert.equal(failed.status, "error");
    assert.match(failed.error, /JPEG- oder PNG/);
    assert.ok(emitted > 0);
    const { items } = await service.list();
    assert.equal(items.length, 1);
    assert.equal(items[0].fields, undefined, "Liste ohne Felddetails");
    await assert.rejects(service.complete(failed.id, { nr: 5, user: { id: "u1" } }), { status: 400 });

    // Ein erkannter Scan (direkt angelegt) wird nach dem Speichern abgelegt und entfernt
    const ready = await service.inbox.create({ scope, status: "ready", kind: "blank", createdBy: actor }, { "page.png": Buffer.from("PNGDATA") });
    await assert.rejects(service.complete(ready.id, { nr: 0, user: { id: "u1" } }), { status: 400 });
    const done = await service.complete(ready.id, { nr: 12, user: { id: "u1" } });
    assert.equal(done.ok, true);
    assert.equal(added.length, 1);
    assert.equal(added[0].rel, "Meldezettel-Scans");
    assert.match(added[0].name, /^Meldung 12 Scan \d{4}-\d{2}-\d{2} \d{2}-\d{2}\.png$/);
    assert.equal(added[0].bytes, 7);
    await assert.rejects(service.get(ready.id), { status: 404 });

    // Ablage schlägt fehl: Scan bleibt erhalten (mit gespeicherter NR) und kann erneut abgelegt werden
    const kept = await service.inbox.create({ scope, status: "ready", kind: "blank" }, { "page.png": Buffer.from("KEEP") });
    let denied = true;
    files.addFile = async (rel, name, tmp, user) => {
      if (denied) throw Object.assign(new Error("Keine Schreibberechtigung"), { status: 403 });
      added.push({ rel, name, user: user.id, bytes: (await fs.readFile(tmp)).length });
      return { path: `${rel}/${name}` };
    };
    await assert.rejects(service.complete(kept.id, { nr: 13, user: { id: "u1" } }), { status: 503, code: "ARCHIVE_FAILED" });
    const stillThere = await service.get(kept.id);
    assert.equal(stillThere.savedNr, 13);
    assert.match(stillThere.archiveError, /Keine Schreibberechtigung/);
    assert.equal((await service.inbox.readImage(kept.id, "page.png")).toString(), "KEEP", "Seite geht nicht verloren");
    await assert.rejects(service.complete(kept.id, { nr: 14, user: { id: "u1" } }), { status: 409 }, "nicht unter anderer NR");
    denied = false;
    assert.equal((await service.complete(kept.id, { nr: 13, user: { id: "u1" } })).ok, true);
    await assert.rejects(service.get(kept.id), { status: 404 });

    // Scan einer anderen Meldung (Fall B) darf nicht unter falscher Nummer übernommen werden
    const entryScan = await service.inbox.create({ scope, status: "ready", kind: "entry", nr: 17 }, { "page.png": Buffer.from("x") });
    await assert.rejects(service.complete(entryScan.id, { nr: 18, user: { id: "u1" } }), { status: 409 });
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test("Scan-Dienst: nur ein Scan gleichzeitig, deaktiviert = kein Scan", async () => {
  let release;
  const blocking = new Promise((r) => { release = r; });
  const service = createScanService({
    configStore: { load: async () => normalizeScanConfig({ enabled: true, escl: { url: "http://s" } }) },
    inbox: { prune: async () => 0, list: async () => [] }, layoutStore: { load: async () => null }, getScope: async () => ({ id: "s", generation: 1 }),
    readEntry: async () => null, logger: { warn() {} },
    clientFactory: () => ({ scan: async () => { await blocking; return 0; } }),
  });
  const actor = { id: "u1", label: "MS 1" };
  assert.equal((await service.startScan({ actor })).started, true);
  await assert.rejects(service.startScan({ actor: { id: "u2", label: "MS 2" } }), { status: 409 });
  assert.equal((await service.list()).job.running, true);
  release();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal((await service.list()).job, null);
  const off = createScanService({ configStore: { load: async () => normalizeScanConfig({}) }, inbox: {}, layoutStore: {}, getScope: async () => null, readEntry: async () => null });
  await assert.rejects(off.startScan({ actor }), { status: 409 });
});

test("Scan-Dienst: teilweise fehlgeschlagene KI kann nach Modellfehler erneut starten", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "einfo-scan-ai-retry-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const scope = { id: "s1", generation: 1 };
  const inbox = createScanInbox({ dir });
  let job, attempts = 0, transcribedKeys;
  const service = createScanService({
    configStore: { load: async () => ({ ai: { enabled: true } }) },
    inbox, layoutStore: { load: async () => null }, getScope: async () => scope, readEntry: async () => null,
    ai: {
      enqueue: (fn) => { job = fn; return Promise.resolve(); },
      transcribe: async ({ keys }) => {
        transcribedKeys = keys;
        return ++attempts === 1
          ? { model: "vision", suggestions: { datum: "08.12." }, failed: 1, error: "Modell nicht erreichbar" }
          : { model: "vision", suggestions: { datum: "08.12.", information: "Test" }, failed: 0, error: null };
      },
    },
  });
  const item = await inbox.create({ scope, status: "ready", kind: "blank", handwritten: ["datum", "nr", "information"],
    fields: { datum: { crop: "crops/datum.png" }, nr: { crop: "crops/nr.png" }, information: { crop: "crops/information.png" } } });
  assert.equal((await service.retryAi(item.id)).ok, true);
  await job();
  assert.deepEqual(transcribedKeys, ["datum","information"], "auch alte Scan-Eingänge schicken NR nicht an die KI");
  const partial = await service.get(item.id);
  assert.equal(partial.ai.status, "error");
  assert.equal(partial.ai.done, 1);
  assert.equal(partial.ai.suggestions.datum, "08.12.");
  assert.match(partial.ai.error, /nicht erreichbar/);
  assert.equal((await service.retryAi(item.id)).ok, true);
  await job();
  assert.equal((await service.get(item.id)).ai.status, "done");
  assert.equal((await service.get(item.id)).ai.done, 2);
});

test("Gedruckter Meldezettel ist an Meldungs-ID gebunden, nicht nur an NR", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "einfo-scan-entry-id-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const scope = { id: "new", generation: "new-generation" };
  const inbox = createScanInbox({ dir });
  let layoutEntryId = "old-entry";
  const service = createScanService({
    configStore: { load: async () => ({ ai: { enabled: false } }) },
    inbox, layoutStore: {}, getScope: async () => scope,
    readEntry: async (nr) => { assert.equal(nr, 17); return { id: "new-entry", revision: 1, ergehtAn: [], massnahmen: [] }; },
    recognize: async () => ({ payload: { kind: "entry", nr: 17, sheetId: "sheet" },
      layout: { entryId: layoutEntryId, revision: 1 }, fields: {}, page: Buffer.from("PAGE"), rotation: 0 }),
    logger: { warn() {} },
  });
  const scan = () => service.processPage(Buffer.from("PAGE"), { actor: { id: "u", label: "MS" }, origin: "upload" });
  for (const id of ["old-entry", undefined]) {
    layoutEntryId = id;
    const rejected = await scan();
    assert.equal(rejected.status, "error");
    assert.equal(rejected.code, "OTHER_ENTRY");
    assert.equal(rejected.prefill, undefined);
  }
  layoutEntryId = "new-entry";
  const accepted = await scan();
  assert.equal(accepted.status, "ready");
  assert.equal(accepted.prefill.nr, 17);
  assert.equal((await service.entryForEdit(accepted.id)).entryId, "new-entry");
  await inbox.update(accepted.id, item=>({...item,savedNr:17}));
  await assert.rejects(service.entryForEdit(accepted.id),{status:409});
});

test("Layout-Ablage: gleichzeitiges Speichern des Leerformular-Layouts kollidiert nicht", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "einfo-layouts-"));
  try {
    const store = createScanLayoutStore({ dir });
    const layouts = Array.from({ length: 12 }, (_, i) => ({ sheetId: "leerformular", kind: "blank", run: i }));
    await Promise.all(layouts.map((l) => store.save(l)));
    const saved = await store.load("leerformular");
    assert.equal(saved.sheetId, "leerformular");
    assert.ok(saved.run >= 0 && saved.run < 12, "eine vollständige Fassung gewinnt");
    assert.deepEqual((await fs.readdir(dir)).filter((n) => n.endsWith(".tmp")), [], "keine Zwischendateien übrig");
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});


test("Scan-Dienst: volle Warteschlange weist kompletten Upload vor dem Einlesen ab", async () => {
  let release;
  const blocking = new Promise(resolve => { release = resolve; });
  let started = 0;
  const service = createScanService({
    configStore: { load: async () => ({ enabled: true }) },
    inbox: { create: async item => item }, layoutStore: {}, getScope: async () => ({ id: "s", generation: 1 }),
    readEntry: async () => null, logger: { warn() {} },
    recognize: async () => { started++; await blocking; throw Object.assign(new Error("Bildfehler"), {status:422}); },
    previewImage: async () => null,
  });
  const actor = { id: "u1", label: "MS" };
  const upload = () => service.upload(Buffer.from("page"), {actor});
  const jobs = Array.from({length:8}, upload);
  try {
    await assert.rejects(upload(), {status:503, code:"SCAN_BUSY"});
    assert.equal(started, 8);
  } finally { release(); await Promise.all(jobs); }
  assert.equal((await upload()).item.status, "error", "Platz wird nach Abschluss wieder freigegeben");
});

test("Wartung wartet nach HTTP-Ende auf Scanner, späte KI-Aufträge und Modellfreigabe", { timeout: 5000 }, async () => {
  const { createRestoreGate } = await import("../utils/restoreGate.mjs");
  const gate = createRestoreGate();
  const deferred = () => {
    let resolve;
    const promise = new Promise(done => { resolve = done; });
    return { promise, resolve };
  };
  const page = deferred(), queued = deferred(), read = deferred(), recognized = deferred(), unload = deferred();
  const scope = { id: "s1", generation: 1 }, actor = { id: "u", label: "MS" };
  let item, entered = false, calls = 0;
  const service = createScanService({
    beginScan: () => gate.begin("scan"),
    configStore: { load: async () => ({ enabled: true, escl: { url: "http://scanner" }, ai: { enabled: true } }) },
    getScope: async () => scope,
    inbox: {
      create: async data => item = { ...data, id: "page" },
      get: async () => item,
      update: async (_, change) => item = change(item),
    },
    clientFactory: () => ({ scan: async ({ onPage }) => {
      calls++;
      await page.promise;
      await onPage(Buffer.from("PAGE"));
    } }),
    recognize: async () => ({ payload: { kind: "blank" }, layout: {}, fields: fields({}) }),
    ai: {
      enqueue: async work => {
        queued.resolve();
        await read.promise;
        await work();
        recognized.resolve();
        await unload.promise;
      },
      transcribe: async () => ({ model: "fixture", suggestions: {}, failed: 0 }),
    },
  });
  assert.equal((await service.startScan({ actor })).started, true);
  assert.equal(gate.inflight, 1);
  const entering = gate.enter(3000).then(() => { entered = true; });
  await assert.rejects(service.startScan({ actor }), { status: 503 });
  await assert.rejects(service.upload(Buffer.from("PAGE"), { actor }), { status: 503 });
  await assert.rejects(service.processPage(Buffer.from("PAGE"), { actor }), { status: 503 });
  await assert.rejects(service.retryAi("page"), { status: 503 });
  assert.equal(calls, 1);
  page.resolve();
  await queued.promise;
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(item.ai.status, "queued");
  assert.equal(entered, false);
  read.resolve();
  await recognized.promise;
  assert.equal(item.ai.status, "done");
  assert.equal(entered, false);
  assert.equal(gate.inflight, 1);
  unload.resolve();
  await entering;
  assert.equal(gate.inflight, 0);
  assert.equal(gate.active, true);
  gate.leave();
});

test("Scan-Wiederholung gibt Wartung erst nach gespeichertem Warteschlangenfehler frei", async () => {
  const { createRestoreGate } = await import("../utils/restoreGate.mjs");
  const gate = createRestoreGate();
  const scope = { id: "s1", generation: 1 };
  let item = { id: "p", scope, status: "ready", handwritten: ["datum"], fields: { datum: { crop: "date" } } };
  let failWrite = true, save;
  const writing = new Promise(resolve => { save = resolve; });
  const service = createScanService({
    beginScan: () => gate.begin("scan"),
    getScope: async () => scope,
    configStore: { load: async () => ({ ai: { enabled: true } }) },
    inbox: {
      get: async () => item,
      update: async (_, change) => {
        if (failWrite) throw Error("Schreibfehler");
        const next = change(item);
        if (next.ai.status === "error") await writing;
        item = next;
      },
    },
    ai: { enqueue: () => Promise.reject(Error("Warteschlange voll")) },
  });
  await assert.rejects(service.retryAi("p"), /Schreibfehler/);
  assert.equal(gate.inflight, 0);
  failWrite = false;
  await service.retryAi("p");
  await assert.rejects(gate.enter(15), /scan: 1/);
  assert.equal(gate.inflight, 1);
  save();
  await gate.enter(1000);
  assert.equal(item.ai.error, "Warteschlange voll");
  assert.equal(gate.inflight, 0);
  gate.leave();
});
