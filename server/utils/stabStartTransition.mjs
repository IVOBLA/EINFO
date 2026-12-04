import fs from "node:fs/promises";
import path from "node:path";
import { writeFileAtomic } from "./atomicFile.mjs";

const markerFile = dataDir => path.join(dataDir, "conf", "stab_start_pending.json");

export async function readPendingStabStart(dataDir) {
  let raw;
  try { raw = await fs.readFile(markerFile(dataDir), "utf8"); }
  catch (err) { if (err.code === "ENOENT") return null; throw err; }
  const pending = JSON.parse(raw);
  if (!pending?.config?.scenarioId || !pending?.payload?.id || !pending.actor?.id ||
      !["resetting", "prepared", "configured", "logged"].includes(pending.phase)) {
    throw new Error("Ungültiger gespeicherter Stabsstart; administrative Prüfung erforderlich.");
  }
  return pending;
}

export async function clearPendingStabStart(dataDir) {
  await fs.unlink(markerFile(dataDir)).catch(err => { if (err.code !== "ENOENT") throw err; });
}

// Caller holds the scenario lifecycle lock across every step. The marker is
// outside the reset's data files, records the original actor/config/CSV ID,
// and survives both request errors and process restarts.
export async function resumeStabStart({ dataDir, create, preflight, reset, configure, verify, log, activate }) {
  const file = markerFile(dataDir);
  let pending = await readPendingStabStart(dataDir);
  const save = async phase => {
    const next = { ...pending, phase };
    await fs.mkdir(path.dirname(file), { recursive: true });
    await writeFileAtomic(file, JSON.stringify(next));
    pending = next;
  };
  try {
    if (pending?.phase === "resetting") {
      // A crash or partial error during the destructive operation is ambiguous.
      // Never run it a second time automatically.
      throw new Error("Initialsetup wurde unterbrochen; administrative Prüfung bzw. bewusstes Initialsetup erforderlich.");
    }
    await preflight();
    if (!pending) {
      pending = create();
      await save("resetting");
      await reset(pending.config.scenarioId);
      pending.startedAt = new Date().toISOString();
      await save("prepared");
    }
    if (pending.phase === "prepared") {
      await configure(pending.config);
      await save("configured");
    }
    await verify(pending.config.scenarioId);
    await log(pending.payload); // ensureCreateRowInCsv: fixed ID, exactly once
    if (pending.phase === "configured") await save("logged");
    await activate(pending.actor, pending.startedAt);
    await clearPendingStabStart(dataDir);
    return pending.config.scenarioId;
  } catch (err) {
    if (!pending) throw err;
    const scenarioId = pending.config.scenarioId;
    throw Object.assign(new Error(
      `Stabsstart ${scenarioId} noch nicht abgeschlossen. ${err.message} ` +
      (pending.phase === "resetting" ? "Kein automatisches erneutes Initialsetup." : "Erneut hochfahren setzt diesen Stabsstart fort."),
      { cause: err }), { pendingStart: true, scenarioId, code: err.code, status: err.status });
  }
}
