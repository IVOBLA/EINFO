import fsp from "node:fs/promises";
import path from "node:path";
const DEFAULT_PROCESSED_STATE_LIMIT=2000;
export async function createProcessedMailTracker({
  stateFile,
  maxEntries = DEFAULT_PROCESSED_STATE_LIMIT,
} = {}) {
  const resolvedFile = stateFile;
  let rawEntries = [];
  try {
    const raw = await fsp.readFile(resolvedFile, "utf8");
    const parsed = JSON.parse(raw);
    rawEntries = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.entries) ? parsed.entries : [];
  } catch (err) {
    if (err?.code === "ENOENT") {
      rawEntries = [];
    } else if (err instanceof SyntaxError) {
      console.warn(
        `[mail-eval] Verarbeitete-Mails-Datei beschädigt (${resolvedFile}): ${err?.message || err}`
      );
      rawEntries = [];
    } else {
      throw err;
    }
  }

  const entries = new Map();
  const now = Date.now();
  for (const item of rawEntries) {
    if (!item || typeof item.id !== "string") continue;
    const ts = Number(item.processedAt);
    entries.set(item.id, Number.isFinite(ts) ? ts : now);
  }

  let dirty = false;
  const limit = Math.max(1, Number(maxEntries) || DEFAULT_PROCESSED_STATE_LIMIT);

  return {
    has(id) {
      if (!id) return false;
      return entries.has(String(id));
    },
    mark(id) {
      if (!id) return;
      entries.set(String(id), Date.now());
      dirty = true;
    },
    async save() {
      if (!dirty) return;
      const sorted = [...entries.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, limit)
        .map(([id, processedAt]) => ({ id, processedAt }));
      await fsp.mkdir(path.dirname(resolvedFile), { recursive: true });
      await fsp.writeFile(resolvedFile, JSON.stringify(sorted, null, 2), "utf8");
      dirty = false;
    },
    file: resolvedFile,
  };
}

