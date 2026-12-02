import path from "path";
import { appendHistoryEntriesToCsv } from "../utils/protocolCsv.mjs";
import { DATA_ROOT } from "../utils/pdfPaths.mjs";
import { writeJsonWithBackup, readJsonArrayWithBackup, withProtocolLock } from "../utils/atomicFile.mjs";

const DATA_DIR   = DATA_ROOT;
const JSON_FILE  = path.join(DATA_DIR, "protocol.json");
const CSV_FILE   = path.join(DATA_DIR, "protocol.csv");

function canonicalRoleId(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return "";
  const match = raw.match(/\b(LTSTBSTV|LTSTB|EL|S[1-6])\b/i);
  if (match) return match[1].toUpperCase();
  const collapsed = raw.replace(/\s+/g, "").toUpperCase();
  if (/^S[1-6]$/.test(collapsed)) return collapsed;
  if (collapsed === "EL" || collapsed === "LTSTB" || collapsed === "LTSTBSTV") return collapsed;
  return raw.toUpperCase();
}

function snapshotForHistory(src) {
  const seen = new WeakSet();
  const clone = (v) => {
    if (v && typeof v === "object") {
      if (seen.has(v)) return undefined;
      seen.add(v);
      if (Array.isArray(v)) return v.map(clone);
      const o = {};
      for (const [k, val] of Object.entries(v)) {
        if (k === "history") continue;
        o[k] = clone(val);
      }
      return o;
    }
    return v;
  };
  return clone(src);
}

export async function markResponsibleDone(nr, roleId, actorName = "Automatisch") {
  try {
    // Read-Modify-Write unter Sperre (Server-Prozess + Chatbot-Worker) und
    // mit striktem Lesen: eine defekte Datei wird nicht durch [] ersetzt.
    await withProtocolLock(JSON_FILE, async () => {
      const arr = await readJsonArrayWithBackup(JSON_FILE, { restore: true });
      const i = arr.findIndex((x) => Number(x?.nr) === Number(nr));
      if (i < 0) return;
      const it = arr[i];
      let changed = false;

      if (Array.isArray(it.massnahmen)) {
        for (const m of it.massnahmen) {
          if (canonicalRoleId(m?.verantwortlich) === canonicalRoleId(roleId) && !m.done) {
            m.done = true;
            changed = true;
          }
        }
      }

      if (!changed) return;

      const now = Date.now();
      const after = snapshotForHistory(it);
      const changes = [{ path: "massnahmen[].done", before: false, after: true }];

      const entry = {
        ts: now,
        action: "update",
        by: actorName,
        changes,
        after,
      };

      it.history = Array.isArray(it.history) ? [...it.history, entry] : [entry];
      it.lastBy = actorName;

      arr[i] = it;
      await writeJsonWithBackup(JSON_FILE, JSON.stringify(arr, null, 2));

      await appendHistoryEntriesToCsv(it, [entry], CSV_FILE);
    });
  } catch (err) {
    console.warn("[markResponsibleDone]", err);
  }
}
