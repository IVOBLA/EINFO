// Dauerhafter Betriebsstatus, unabhängig von KI-Szenario und Benutzeranmeldungen.
import fs from "node:fs/promises";
import path from "node:path";
import { writeFileAtomic } from "./atomicFile.mjs";

export const STAB_STATUS_REL = "conf/stab_status.json";
export async function readStabStatus(dataDir) {
  try {
    const status = JSON.parse(await fs.readFile(path.join(dataDir, STAB_STATUS_REL), "utf8"));
    if (typeof status.active !== "boolean") throw new Error("Ungültiger Stabsstatus");
    return status;
  } catch (e) {
    if (e.code === "ENOENT") {
      // Bei einem Upgrade mitten im Einsatz ist die alte Szenario-Datei kein
      // eindeutiger Aktiv-Nachweis. Vorsorglich kurzes Intervall bis zur Klärung.
      try {
        await fs.access(path.join(dataDir, "scenario_config.json"));
        return { active: null, reason: "Stabsstatus noch nicht erfasst (Altdaten)" };
      } catch (err) {
        if (err.code === "ENOENT") return { active: false };
      }
    }
    return { active: null, reason: e.message };
  }
}

export async function setStabStatus(dataDir, active, { scenarioId = null, generation = null, startedAt = null } = {}) {
  const file = path.join(dataDir, STAB_STATUS_REL);
  await fs.mkdir(path.dirname(file), { recursive: true });
  const previous = await readStabStatus(dataDir);
  const at = new Date().toISOString();
  const status = { active, scenarioId: active ? scenarioId : previous.scenarioId || null,
    generation: active ? generation : previous.generation || null,
    startedAt: active ? startedAt || at : previous.startedAt || null, endedAt: active ? null : at };
  await writeFileAtomic(file, JSON.stringify(status, null, 2));
  return status;
}
