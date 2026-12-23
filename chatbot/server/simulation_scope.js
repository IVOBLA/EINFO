// Sitzungsspeicher und KI-Gedächtnis gehören zu genau einem Arbeitsbereich (Einsatz oder Übung). Vor dem ersten Eintrag
// der Simulation in einem neuen Arbeitsbereich werden beide geleert, damit nichts aus dem vorigen Einsatz übrig bleibt.
// Die Kennung liegt neben dem Gedächtnis, weil dieses einen Neustart des Chatbots überdauert.
import fsPromises from "fs/promises";
import path from "path";
import { fileURLToPath } from "url";
import { clearMemory } from "./memory_manager.js";
import { startNewSession } from "./rag/session_rag.js";
import { logInfo } from "./logger.js";

const SCOPE_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), "../data/memory_scope.json");

/** @param {{id:string,generation:string|null}} scope Arbeitsbereich aus Core. Liefert true, wenn geleert wurde. */
export async function resetForWorkspace(scope, { file = SCOPE_FILE, clear = clearMemory } = {}) {
  const key = JSON.stringify([scope?.id ?? null, scope?.generation ?? null]);
  const known = await fsPromises.readFile(file, "utf8").catch(() => null);
  if (known === key) return false;
  await clear();
  startNewSession(scope?.id ?? null);
  await fsPromises.mkdir(path.dirname(file), { recursive: true });
  await fsPromises.writeFile(file, key, "utf8");
  logInfo("Neuer Arbeitsbereich: Sitzungsspeicher und KI-Gedächtnis geleert");
  return true;
}
