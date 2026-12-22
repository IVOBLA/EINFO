// server/services/scan/scanService.mjs
//
// Meldezettel-Scan: Scanner ansteuern (eSCL), Seiten auswerten, Scan-Eingang der Meldestelle führen,
// nach der Übernahme den Scan in der Dateiablage („Meldezettel-Scans“) ablegen.
// Es wird nie automatisch ein Protokolleintrag angelegt oder geändert – die Meldestelle prüft jeden Vorschlag
// im normalen Protokollformular und speichert dort (alle bestehenden Regeln gelten).
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createEsclClient } from "./escl.mjs";
import { recognizeInWorker, pdfPagesInWorker, previewInWorker, MAX_SCAN_JOBS, scanBusyError } from "./scanWork.mjs";
import { cropName } from "./scanInbox.mjs";
import { isPdf } from "./pdfPages.mjs";
import { buildScanPrefill, TEXT_FIELD_ORDER } from "../../utils/scanPrefill.mjs";
import { BLANK_SHEET_ID } from "../../utils/scanForm.mjs";

export const SCAN_ARCHIVE_FOLDER = "Meldezettel-Scans";
const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const sameScope = (a, b) => !!a && !!b && a.id === b.id && a.generation === b.generation;

export function createScanService({
  configStore, inbox, layoutStore, getScope, readEntry, measureBlank, files = null,
  emit = () => {}, ai = null, clientFactory = createEsclClient, recognize = recognizeInWorker, logger = console,
  pdfPages = pdfPagesInWorker, previewImage = previewInWorker, beginScan = () => () => {},
}) {
  let job = null;          // laufender Scan (nur einer gleichzeitig – ein Scanner)
  let lastJob = null;      // Ergebnis des letzten Scans (Anzeige im Scan-Eingang)
  let blankLayout = null;  // neu vermessenes Leerformular (Zwischenspeicher)

  // The HTTP response can finish before the scanner delivers its last page.
  // Keep the original admission through all child work, including OCR queued
  // by a later page while the gate is draining and the final model unload.
  const admitted = (operation) => async (...args) => {
    const release = beginScan();
    if (!release) throw fail("Wartung aktiv – Scan kann nicht gestartet werden", 503);
    let pending = 1;
    const finish = () => { if (--pending === 0) release(); };
    const track = (promise) => {
      pending++;
      promise.then(finish, finish);
    };
    try { return await operation(track, ...args); }
    finally { finish(); }
  };

  // Reserve a slot for the entire upload/scan, not each PDF page. This avoids
  // rejecting a multi-page job after some pages have already been stored.
  let activeJobs = 0;
  function reserveJob() {
    if (activeJobs >= MAX_SCAN_JOBS) throw scanBusyError();
    activeJobs++;
    return () => { activeJobs--; };
  }

  const changed = () => { try { emit(); } catch { /* Anzeige aktualisiert sich spätestens beim nächsten Abruf */ } };

  // ---- Handschrift mit KI (optional, Aufgabe „scan“) ----------------------------------------------------------
  const aiActive = new Set(); // Scans, deren KI-Auswertung in diesem Prozess wartet oder läuft

  async function runAi(track, id) {
    if (!ai || aiActive.has(id)) return false;
    const item = await inbox.get(id);
    const allKeys = (item?.handwritten || []).filter((k) => TEXT_FIELD_ORDER.includes(k) && item.fields?.[k]?.crop);
    // Ein manueller Wiederanlauf nach Fehlern liest nur fehlende/fehlerhafte Felder;
    // bereits erfolgreiche Vorschläge bleiben bis zur Speicherung erhalten.
    const retained = ["error", "interrupted", "running", "queued"].includes(item?.ai?.status) ? Object.fromEntries(allKeys.filter(k => item.ai?.suggestions?.[k]?.text && !item.ai.suggestions[k].error)
      .map(k => [k, item.ai.suggestions[k]])) : {};
    const keys = allKeys.filter(k => !Object.hasOwn(retained, k));
    const retainedCount = Object.keys(retained).length;
    if (!item || item.status !== "ready" || !keys.length) return false;
    if (aiActive.has(id)) return false;
    aiActive.add(id);
    try {
      await inbox.update(id, (it) => ({ ...it, ai: { status: "queued", queuedAt: Date.now(), total: allKeys.length, done: retainedCount, suggestions: retained } }));
    } catch (error) {
      aiActive.delete(id);
      throw error;
    }
    changed();
    track(Promise.resolve().then(() => ai.enqueue(async () => {
      try {
        if (!(await inbox.get(id))) return; // inzwischen verworfen oder übernommen
        await inbox.update(id, (it) => ({ ...it, ai: { ...it.ai, status: "running", startedAt: Date.now() } }));
        changed();
        const result = await ai.transcribe({
          keys,
          readCrop: (key) => inbox.readImage(id, item.fields[key].crop),
          onProgress: async ({ suggestions, done }) => {
            await inbox.update(id, (it) => ({ ...it, ai: { ...it.ai, status: "running", suggestions: { ...retained, ...suggestions }, done: retainedCount + done } }));
            changed();
          },
        });
        const hasFailures = result.failed > 0;
        await inbox.update(id, (it) => ({ ...it, ai: { ...it.ai, status: hasFailures ? "error" : "done", finishedAt: Date.now(),
          model: result.model, server: result.server, suggestions: { ...retained, ...result.suggestions }, done: retainedCount + Object.keys(result.suggestions).length, error: result.error } }));
      } catch (err) {
        await inbox.update(id, (it) => ({ ...it, ai: { ...it.ai, status: "error", finishedAt: Date.now(), error: err?.message || String(err) } })).catch(() => {});
      } finally {
        aiActive.delete(id);
        changed();
      }
    })).catch(async (err) => {
      await inbox.update(id, (it) => ({ ...it, ai: { ...it.ai, status: "error", error: err?.message || String(err) } })).catch(() => {});
      aiActive.delete(id);
      changed();
    }));
    return true;
  }

  // Nach einem Neustart verlorene Aufträge als „unterbrochen“ anzeigen (nicht gespeichert, nur Anzeige)
  const withAiState = (item) => (item?.ai && ["queued", "running"].includes(item.ai.status) && !aiActive.has(item.id)
    ? { ...item, ai: { ...item.ai, status: "interrupted" } } : item);

  async function aiEnabled() {
    try { return !!ai && (await configStore.load()).ai.enabled; } catch { return false; }
  }

  async function loadLayout(payload) {
    const stored = await layoutStore.load(payload.sheetId);
    if (stored) {
      if (payload.kind === "entry" && stored.fields?.information && !stored.fields.information.empty &&
          !Number.isFinite(stored.fields.information.printedTextBottom)) {
        // Der Kerninhalt ist nach dem Druck gesperrt. Bei älteren Layouts mit
        // Leerzeilen ist ein optischer Absatz keine sichere Handschriftgrenze.
        const entry = await readEntry(payload.nr);
        const information = String(entry?.information ?? "").trim();
        return { ...stored, legacyInformationSingleBlock: !!entry && String(entry.id) === stored.entryId &&
          !!information && !/\n[\t ]*\n/.test(information.replace(/\r/g, "")) };
      }
      return stored;
    }
    // Nur das aktuelle Leerformular (ohne QR-Code, feste Blatt-ID) kann neu vermessen werden – ältere
    // Leerformular-Ausdrucke mit QR-Code haben ein anderes Layout.
    if (payload.kind !== "blank" || payload.sheetId !== BLANK_SHEET_ID || !measureBlank) return null;
    blankLayout ??= await measureBlank();
    return blankLayout;
  }

  /** Eine Seite auswerten und im Scan-Eingang ablegen (auch bei Fehlern, mit Vorschau und Begründung) */
  async function processPage(track, buffer, { actor, origin }) {
    const scope = await getScope();
    if (!scope) throw fail("Arbeitsbereich noch nicht eingerichtet", 503);
    const base = { createdBy: { id: actor.id, label: actor.label }, scope, origin };
    try {
      const rec = await recognize(buffer, { loadLayout });
      let entry = null;
      if (rec.payload.kind === "entry") {
        entry = await readEntry(rec.payload.nr);
        if (!entry) throw Object.assign(new Error(`Meldung NR ${rec.payload.nr} gibt es im aktuellen Arbeitsbereich nicht`), { status: 422, code: "NO_ENTRY" });
        if (!rec.layout.entryId || String(entry.id) !== rec.layout.entryId) {
          throw Object.assign(new Error(`Das Blatt gehört zu einer Meldung NR ${rec.payload.nr} aus einem früheren Arbeitsbereich – nicht zuordenbar`), { status: 422, code: "OTHER_ENTRY" });
        }
      }
      const { prefill, handwritten, warnings } = buildScanPrefill(rec, entry);
      const images = { "page.png": rec.page };
      const fields = {};
      for (const [key, f] of Object.entries(rec.fields)) {
        const showCrop = f.type === "text" && (handwritten.includes(key) || (rec.payload.kind === "blank" && TEXT_FIELD_ORDER.includes(key)));
        if (showCrop) images[cropName(key)] = f.crop;
        fields[key] = { type: f.type, label: f.label, ink: f.ink ?? null, checked: f.checked ?? null,
          printedChecked: f.printedChecked ?? null, empty: f.empty ?? null, crop: showCrop ? cropName(key) : null };
      }
      const item = await inbox.create({
        ...base, status: "ready", kind: rec.payload.kind, nr: rec.payload.nr, sheetId: rec.payload.sheetId,
        entryId: entry ? String(entry.id) : null, recipient: rec.layout.recipient || "", rotation: rec.rotation, prefill, handwritten, warnings, fields,
      }, images);
      if (handwritten.length && await aiEnabled()) await runAi(track, item.id);
      return item;
    } catch (err) {
      if (err?.code === "SCAN_BUSY") throw err;
      if (!err?.status || err.status >= 500) logger.warn?.("[scan] Auswertung fehlgeschlagen:", err?.message || err);
      // Vorschau der Seite für die Meldestelle (welches Blatt war es?)
      let preview = null;
      try {
        preview = await previewImage(buffer);
      } catch { /* kein lesbares Bild */ }
      return inbox.create({ ...base, status: "error", error: err?.message || String(err), code: err?.code || null },
        preview ? { "page.png": preview } : {});
    }
  }

  /**
   * Blatt nur aufbereiten (Seiten → Feld-Ausschnitte wie im Betrieb), ohne Scan-Eingang und ohne KI.
   * Für geprüfte Referenzen des optionalen KI-Benchmarks. Je Seite ein Ergebnis oder ein Fehlerobjekt.
   */
  async function prepareSheet(_track, buffer) {
    const results = [];
    for (const page of isPdf(buffer) ? await pdfPages(buffer) : [buffer]) {
      try { results.push(await recognize(page, { loadLayout })); }
      catch (err) {
        if (!(err?.status < 500)) throw err;
        results.push(err);
      }
    }
    return results;
  }

  async function config() {
    return configStore.load();
  }

  /** Scan am Netzwerkscanner starten – läuft im Hintergrund, Seiten erscheinen nacheinander im Scan-Eingang */
  async function startScan(track, { actor, source }) {
    const cfg = await configStore.load();
    if (!cfg.enabled) throw fail("Meldezettel-Scan ist nicht aktiviert", 409);
    if (!cfg.escl.url) throw fail("Kein Netzwerkscanner eingerichtet – bitte Dateien hochladen", 409);
    if (job) throw fail(`Scanner wird gerade von ${job.by} verwendet`, 409);
    const client = clientFactory({ url: cfg.escl.url, insecureTls: cfg.escl.insecureTls });
    const src = source === "Platen" || source === "Feeder" ? source : cfg.escl.source;
    const current = { by: actor.label, startedAt: Date.now(), source: src, pages: 0, error: null };
    const release = reserveJob();
    job = current;
    changed();
    track((async () => {
      try {
        await client.scan({
          source: src, resolution: cfg.escl.resolution, colorMode: cfg.escl.colorMode, timeoutSeconds: cfg.escl.timeoutSeconds,
          onPage: async (buf) => {
            for (const page of isPdf(buf) ? await pdfPages(buf) : [buf]) {
              current.pages++; await processPage(track, page, { actor, origin: "scanner" }); changed();
            }
          },
        });
      } catch (err) {
        current.error = err?.message || String(err);
        logger.warn?.("[scan] Scan fehlgeschlagen:", current.error);
      } finally {
        current.finishedAt = Date.now();
        lastJob = current;
        job = null;
        release();
        changed();
      }
    })());
    return { ok: true, started: true, source: src };
  }

  /**
   * Bild (JPEG/PNG) oder PDF hochladen statt scannen – z. B. Scan-to-Mail/Ordner oder Scannerstörung.
   * Ein PDF wird Seite für Seite eingelesen (je Seite ein Eintrag im Scan-Eingang).
   * @returns {{item, items}} item = erste Seite (bisherige Antwort), items = alle Seiten
   */
  async function upload(track, buffer, { actor }) {
    const cfg = await configStore.load();
    if (!cfg.enabled) throw fail("Meldezettel-Scan ist nicht aktiviert", 409);
    const release = reserveJob();
    try {
      const pages = isPdf(buffer) ? await pdfPages(buffer) : [buffer];
      if (!pages.length) throw fail("PDF enthält keine Seite", 422);
      const items = [];
      for (const page of pages) items.push(await processPage(track, page, { actor, origin: "upload" }));
      changed();
      return { item: items[0], items };
    } finally { release(); }
  }

  async function list() {
    const scope = await getScope();
    await inbox.prune((item) => sameScope(item.scope, scope));
    const items = await inbox.list();
    return {
      items: items.map(withAiState).map(({ fields: _f, ...summary }) => (summary.ai
        ? { ...summary, ai: { status: summary.ai.status, done: summary.ai.done, total: summary.ai.total, error: summary.ai.error } } : summary)),
      job: job ? { ...job, running: true } : null,
      lastJob,
    };
  }

  async function get(id) {
    const item = await inbox.get(id);
    if (!item || !sameScope(item.scope, await getScope())) throw fail("Scan nicht (mehr) vorhanden", 404);
    return withAiState(item);
  }

  // Ein Scan darf nur die Meldung ergänzen, deren Blatt-ID bereits beim
  // Einlesen geprüft wurde. Auch noch offene Scans aus älteren Versionen prüfen.
  async function entryForEdit(id) {
    const item = await get(id);
    if (item.status !== "ready" || item.kind !== "entry" || item.savedNr) throw fail("Scan ist nicht für Ergänzungen verfügbar", 409);
    const entryId = item.entryId || (await layoutStore.load(item.sheetId))?.entryId;
    if (!entryId) throw fail("Scan kann nicht eindeutig einer Meldung zugeordnet werden", 409);
    return { ...item, entryId };
  }

  /** KI-Auswertung (erneut) starten – z. B. nach Neustart oder wenn der KI-Rechner nicht erreichbar war */
  async function retryAi(track, id) {
    const item = await get(id);
    if (!(await aiEnabled())) throw fail("Handschrift mit KI ist nicht aktiviert", 409);
    if (item.status !== "ready") throw fail("Scan kann nicht ausgewertet werden");
    if (!(await runAi(track, id))) throw fail(aiActive.has(id) ? "KI-Auswertung läuft bereits" : "Keine Handschrift zum Auswerten", 409);
    return { ok: true };
  }

  async function image(id, name) {
    await get(id);
    return inbox.readImage(id, name);
  }

  async function discard(id) {
    await get(id);
    await inbox.remove(id);
    changed();
    return { ok: true };
  }

  /**
   * Nach dem Speichern im Protokoll: Scan in der Dateiablage ablegen und erst DANN aus dem Scan-Eingang entfernen.
   * Schlägt die Ablage fehl, bleibt der Scan mit „gespeichert als NR …“ im Eingang und kann erneut abgelegt werden
   * (der handschriftliche Zettel geht nie verloren; ein erneutes Öffnen als neuer Eintrag ist dann gesperrt).
   * @returns {ok, archived:{path}|null}
   */
  async function complete(id, { nr, user }) {
    const item = await get(id);
    if (item.status !== "ready") throw fail("Scan kann nicht übernommen werden");
    if (!Number.isSafeInteger(nr) || nr < 1) throw fail("Protokollnummer fehlt");
    if (item.kind === "entry" && item.nr !== nr) throw fail(`Scan gehört zu Meldung NR ${item.nr}`, 409);
    if (item.savedNr && item.savedNr !== nr) throw fail(`Scan wurde bereits als Meldung NR ${item.savedNr} gespeichert`, 409);
    let archived = null;
    if (files) {
      const tmp = path.join(os.tmpdir(), `einfo-scan-${id}.png`);
      try {
        await fs.writeFile(tmp, await inbox.readImage(id, "page.png"));
        try { await files.mkdir("", SCAN_ARCHIVE_FOLDER, user); } catch (err) { if (err?.status !== 409) throw err; }
        const stamp = new Date().toISOString().slice(0, 16).replace("T", " ").replace(":", "-");
        archived = await files.addFile(SCAN_ARCHIVE_FOLDER, `Meldung ${nr} Scan ${stamp}.png`, tmp, user, { move: false });
      } catch (err) {
        const message = `Scan konnte nicht in der Dateiablage abgelegt werden: ${err?.message || err}`;
        logger.warn?.("[scan]", message);
        await inbox.update(id, (it) => ({ ...it, savedNr: nr, archiveError: message }));
        changed();
        throw Object.assign(new Error(message + " – im Scan-Eingang „Erneut ablegen“ verwenden."), { status: 503, code: "ARCHIVE_FAILED" });
      } finally {
        await fs.rm(tmp, { force: true }).catch(() => {});
      }
    }
    await inbox.remove(id);
    changed();
    return { ok: true, archived };
  }

  /** Verbindung testen (Adminpanel): Fähigkeiten + Status */
  async function testScanner(escl) {
    const client = clientFactory({ url: escl.url, insecureTls: escl.insecureTls });
    const startedAt = Date.now();
    const capabilities = await client.capabilities();
    const status = await client.status().catch((err) => ({ error: err?.message || String(err) }));
    return { ok: true, durationMs: Date.now() - startedAt, capabilities, status };
  }

  return Object.freeze({
    config, startScan: admitted(startScan), upload: admitted(upload), processPage: admitted(processPage), prepareSheet: admitted(prepareSheet),
    list, get, entryForEdit, image, discard, complete, testScanner, retryAi: admitted(retryAi), inbox,
  });
}
