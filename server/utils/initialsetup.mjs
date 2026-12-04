// server/utils/initialsetup.mjs
// Extracted initial-setup logic (delete CSVs + copy from initial/).
// Reused by admin maintenance route and protocol stab/hochfahren endpoint.

import path from "path";
import fs from "fs/promises";
import { writeFileAtomic, withProtocolLock } from "./atomicFile.mjs";
import { runInitialSetupHooks } from "./initialSetupHooks.mjs";
import { withScenarioLifecycleLock } from "./scenarioLifecycle.mjs";
import { setStabStatus } from "./stabStatus.mjs";
import { readPendingStabStart, clearPendingStabStart } from "./stabStartTransition.mjs";

const isDataFile = (f) => /\.(csv|json)$/i.test(f);
const toLowerSet = (arr) => new Set(arr.map((s) => String(s).toLowerCase()));
// files/mailbox/mailbox-files: Nutzerdokumente und Mails – hochgeladene CSV-Dateien dürfen hier nicht gelöscht werden
const SKIP_DIRS = toLowerSet(["archive", "initial", "user", "conf", "files", "mailbox", "mailbox-files", "backups"]);

// Older template directories may still exist, but these modules have no
// JSON authority. Never recreate a second runtime copy during legacy reset.
const DB_CONFIG_FILES=toLowerSet([
  "auto-import.json","auto-print.json","types.json","group_locations.json","User_roles.json",
  "ui_theme.json","weather-categories.json","mail-schedule.json","api-schedule.json",
  "assetproxy.json","postgis-options.json","worker_config.json","ai-analysis.json","filtering_rules.json",
]);

async function ensureDir(dir) {
  await fs.mkdir(dir, { recursive: true }).catch(() => {});
}

async function collectDataFiles(root, skipDirs) {
  const result = [];
  async function walk(current, rel = "") {
    const entries = await fs.readdir(current, { withFileTypes: true }).catch(() => []);
    for (const e of entries) {
      const abs = path.join(current, e.name);
      const relPath = path.join(rel, e.name);
      if (e.isDirectory()) {
        if (skipDirs.has(e.name.toLowerCase())) continue;
        await walk(abs, relPath);
      } else if (e.isFile()) {
        if (isDataFile(e.name)) result.push({ abs, rel: relPath });
      }
    }
  }
  await walk(root, "");
  return result;
}

async function deleteCsvFiles(root, skipDirs = SKIP_DIRS, managedFiles = new Set()) {
  let deleted = 0;
  async function walk(current) {
    const entries = await fs.readdir(current, { withFileTypes: true }).catch(() => []);
    for (const e of entries) {
      const abs = path.join(current, e.name);
      if (e.isDirectory()) {
        if (skipDirs.has(e.name.toLowerCase()) || /^\.(?:stage|restore)-/.test(e.name)) continue;
        await walk(abs);
      } else if (e.isFile()) {
        if (managedFiles.has(path.relative(root, abs).split(path.sep).join("/").toLowerCase())) continue;
        if (e.name.toLowerCase().endsWith(".csv")) {
          try { await fs.unlink(abs); deleted++; } catch {}
        }
      }
    }
  }
  await walk(root);
  return deleted;
}

/**
 * Runs the initial-setup: deletes CSVs in dataDir, copies all files
 * from dataDir/initial back into dataDir, and deletes all incident upload images.
 *
 * @param {{ dataDir: string }} options
 * @returns {Promise<{ deletedCount: number, copiedCount: number, overwrittenCount: number, newCount: number, deletedImagesCount: number }>}
 */
export async function runInitialSetup({ dataDir, preserveStabStatus = false, lifecycleLocked = false, pendingStartId = null }) {
  if (!lifecycleLocked) {
    await ensureDir(dataDir);
    return withScenarioLifecycleLock(dataDir,()=>runInitialSetup({dataDir,preserveStabStatus,lifecycleLocked:true,pendingStartId}));
  }
  const baseDir = path.resolve(dataDir);
  const initialDir = path.join(baseDir, "initial");
  const einsatzDir = path.join(baseDir, "Einsatz");

  await ensureDir(baseDir);
  await ensureDir(initialDir);

  const pending = await readPendingStabStart(baseDir);
  if (pendingStartId && pending?.config.scenarioId !== pendingStartId)
    throw new Error("Stabsstart stimmt nicht mit dem geplanten Initialsetup überein.");

  // Kritische Archivierung vor Löschung von Log, Protokoll und Einsatzbildern.
  const managedFiles = new Set();
  await runInitialSetupHooks({ dataDir: baseDir, managedFiles }, "before");
  const deletedCount = await deleteCsvFiles(baseDir, SKIP_DIRS, managedFiles);

  // Delete all incident upload images
  let deletedImagesCount = 0;
  try {
    const entries = await fs.readdir(einsatzDir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      const fullPath = path.join(einsatzDir, entry.name);
      if (entry.isDirectory()) {
        await fs.rm(fullPath, { recursive: true, force: true });
        deletedImagesCount++;
      } else if (entry.isFile()) {
        await fs.unlink(fullPath).catch(() => {});
        deletedImagesCount++;
      }
    }
  } catch (err) {
    if (err?.code !== "ENOENT") {
      console.warn("[initialsetup] Fehler beim Löschen des Einsatz-Verzeichnisses:", err?.message);
    }
  }

  // Copy operational templates only; never import users, credentials, or protected configuration.
  const files = (await collectDataFiles(initialDir, toLowerSet(["archive", "backups"]))).filter(f => {
    const rel = f.rel.split(path.sep).join("/").toLowerCase();
    return !managedFiles.has(rel) && !DB_CONFIG_FILES.has(rel.split("/").at(-1)) && !["archive", "backups","user","conf"].includes(rel.split("/")[0])
      && !/(?:^|\/)user_|(?:^|\/)ff-credentials|\.enc\.json$/.test(rel);
  });
  let overwrittenCount = 0;
  let newCount = 0;
  for (const f of files) {
    const dest = path.join(baseDir, f.rel);
    await fs.mkdir(path.dirname(dest), { recursive: true });
    const exists = await fs.access(dest).then(() => true).catch(() => false);
    if (exists) overwrittenCount++;
    else newCount++;
    if (f.rel.toLowerCase() === "protocol.json") {
      // protocol.json wird parallel von Server/Chatbot-Worker geschrieben: Ersetzen UNTER der
      // Protokoll-Sperre und atomar. Die Backup-Kopie (protocol.json.bak) gehört zum alten
      // Einsatz und wird im selben Schritt entfernt, damit sie nach dem Zurücksetzen keine
      // alten Protokolle zurückbringt und kein Writer sie dazwischen neu anlegen kann.
      await withProtocolLock(dest, async () => {
        const content = await fs.readFile(f.abs);
        await fs.unlink(`${dest}.bak`).catch(() => {});
        await writeFileAtomic(dest, content);
      });
    } else {
      await fs.copyFile(f.abs, dest);
    }
  }

  // Simulationsreste entfernen (betrifft BEIDE Einstiege: Admin-Initialsetup UND
  // /api/protocol/stab/hochfahren, der runInitialSetup ebenfalls aufruft).
  // Die Situationsanalyse laeuft fuer echte Einsaetze weiter, nur ohne alte
  // Szenario-Rahmung. scenario_config.json wird von hochfahren danach neu geschrieben.
  // vehicles-overrides.json: manuell (oder von der Simulation) gesetzte Fahrzeugpositionen
  // des vorigen Einsatzes. Ohne Datei gelten wieder GPS bzw. Feuerwehrhaus-Standort
  // (Server, MapModal und WMS lesen fehlend als {}).
  const simResidue = [
    path.join(baseDir, "scenario_config.json"),
    path.join(baseDir, "pending_initial_ops.json"),
    path.join(baseDir, "vehicles-overrides.json"),
    path.join(baseDir, "..", "..", "chatbot", "data", "memory_store.jsonl"),
  ];
  for (const f of simResidue) {
    await fs.unlink(f).catch((e) => {
      if (e?.code !== "ENOENT") console.warn("[initialsetup] Rest nicht loeschbar:", f, e?.message);
    });
  }
  // In-RAM-Memory des laufenden Chatbots leeren (Datei-Loeschen allein reicht nicht:
  // der Prozess haelt memoryItems im Speicher). Best-effort; Chatbot evtl. gestoppt.
  try {
    const chatbotBase = process.env.CHATBOT_BASE_URL || "http://127.0.0.1:3100";
    await fetch(`${chatbotBase}/api/memory/reset`, { method: "POST" });
  } catch { /* Chatbot nicht erreichbar - Datei ist bereits geloescht */ }

  // Angemeldete Dienste (z. B. E-Mail-Postfächer: Protokoll-Verknüpfungen lösen)
  await runInitialSetupHooks({ dataDir: baseDir });
  if (!preserveStabStatus) {
    await setStabStatus(baseDir, false);
    // A deliberate administrative reset cancels an incomplete start, but
    // the automatic start's own reset must retain its recovery marker.
    if (pending && !pendingStartId) await clearPendingStabStart(baseDir);
  }

  return { deletedCount, copiedCount: files.length, overwrittenCount, newCount, deletedImagesCount };
}
