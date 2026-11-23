// Erzeugt e2e/fixtures/testlauf-v14.json aus den Rohdaten eines echten Übungslaufs (ESAS v1.4, 17.–20.11.2026).
// Aufruf:  node tools/build-testlauf-fixture.mjs <Ordner mit protocol.json und Aufg_board_*.json/Aufg_log_*.csv>
// Es werden NUR Ablauf-Daten übernommen (Zeitverlauf, Absender/Empfänger, Typ, Kanal, Verweise, gekürzter Text,
// Aufgaben). Keine Benutzer-/Login-Dateien, Telefonnummern werden maskiert, Texte auf 220 Zeichen gekürzt.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const src = process.argv[2];
if (!src) { console.error("Aufruf: node tools/build-testlauf-fixture.mjs <Datenordner>"); process.exit(1); }
const rd = (f) => JSON.parse(fs.readFileSync(path.join(src, f), "utf8"));

const clean = (s, n = 220) => {
  const t = String(s ?? "").replace(/\s+/g, " ").trim().replace(/\+?\d[\d /-]{7,}\d/g, "###"); // Telefonnummern maskieren
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};
const anvonClean = (s) => String(s ?? "").replace(/^((Von|An):\s*)+/i, "").trim();

const protocol = rd("protocol.json");
const createdTs = (e) => (e.history?.find((h) => h.action === "create")?.ts) ?? 0;

// 1) Doppelterfassungen des Testlaufs (gleicher Inhalt innerhalb 60 s) zusammenfassen – dafür gibt es eigene Tests
const keep = [];
const dupOf = new Map(); // nr → nr des behaltenen Eintrags
for (const e of protocol) {
  const sig = [e.infoTyp, e.uebermittlungsart?.ein ? "ein" : "aus", anvonClean(e.anvon), clean(e.information, 400)].join("|");
  const prev = keep.findLast?.((k) => k._sig === sig && Math.abs(createdTs(e) - k._ts) < 60_000);
  if (prev) { dupOf.set(e.nr, prev.nr); continue; }
  keep.push({ ...e, _sig: sig, _ts: createdTs(e) });
}

// 2) Zeitachse: echte Erfassungszeit; Pausen > 45 min (Nacht, Mittag) auf 10 min kürzen
const events = [];
const tasksRaw = [];
const parseDe = (s) => { const m = /^(\d\d)\.(\d\d)\.(\d{4})\s+(\d\d):(\d\d):(\d\d)/.exec(s); return m ? Date.UTC(+m[3], +m[2] - 1, +m[1], +m[4], +m[5], +m[6]) : null; };

for (const role of ["S1", "S2", "S3", "S4", "S5", "S6", "MS", "LTSTB"]) {
  const logFile = path.join(src, `Aufg_log_${role}.csv`);
  const boardFile = path.join(src, `Aufg_board_${role}.json`);
  if (!fs.existsSync(logFile) || !fs.existsSync(boardFile)) continue;
  const board = JSON.parse(fs.readFileSync(boardFile, "utf8"));
  const items = Array.isArray(board) ? board : board.items ?? [];
  const created = new Map();
  for (const line of fs.readFileSync(logFile, "utf8").split(/\r?\n/)) {
    const c = line.split(";");
    const ts = parseDe(c[0] ?? "");
    if (ts && c[3] === "Angelegt") created.set(c[4], ts);
  }
  for (const it of items) {
    if (it.meta?.source === "protokoll") continue; // entsteht automatisch aus Protokoll
    if (it.title === "Meldung" && it.type === "me") continue;
    const ts = created.get(it.title);
    if (!ts) continue;
    tasksRaw.push({ role, title: clean(it.title, 80), type: String(it.type ?? ""), endStatus: it.status, _ts: ts });
  }
}

const all = [
  ...keep.map((e) => ({ kind: "p", ts: e._ts, e })),
  ...tasksRaw.map((task) => ({ kind: "t", ts: task._ts, task })),
].sort((a, b) => a.ts - b.ts);
let tMin = 0, last = all[0].ts;
for (const x of all) {
  const gap = (x.ts - last) / 60000;
  tMin += gap > 45 ? 10 : gap;
  last = x.ts; x.min = Math.round(tMin * 10) / 10;
}

const nrToIdx = new Map(keep.map((e, i) => [e.nr, i + 1]));
const resolveZu = (z) => { const n = Number(z); if (!n) return null; return nrToIdx.get(dupOf.get(n) ?? n) ?? null; };

const out = {
  _hinweis: "Abgeleitet aus dem Übungslauf ESAS v1.4 (17.–20.11.2026). Erzeugt mit tools/build-testlauf-fixture.mjs – nicht von Hand ändern.",
  protokolle: all.filter((x) => x.kind === "p").map((x) => {
    const e = x.e;
    return {
      n: nrToIdx.get(e.nr), nrOriginal: e.nr, t: x.min,
      von: e.meta?.createdByRole ?? "MS",                 // wer erfasst (MS = Meldestelle, sonst die Stabsstelle selbst)
      richtung: e.uebermittlungsart?.ein ? "ein" : "aus",
      infoTyp: e.infoTyp, anvon: anvonClean(e.anvon),
      ergehtAn: e.ergehtAn ?? [], ergehtAnText: clean(e.ergehtAnText, 60),
      kanalNr: String(e.uebermittlungsart?.kanalNr ?? ""),
      zu: resolveZu(e.zu), prioritaet: !!e.prioritaet,
      massnahmen: (e.massnahmen ?? []).filter((m) => /^(S[1-6]|LtStb)$/i.test(m.verantwortlich ?? "")).map((m) => ({ massnahme: clean(m.massnahme, 80), verantwortlich: m.verantwortlich })),
      bestaetigt: !!e.otherRecipientConfirmation?.confirmed,
      information: clean(e.information),
    };
  }),
  aufgaben: all.filter((x) => x.kind === "t").map((x) => ({ t: x.min, rolle: x.task.role, titel: x.task.title, typ: x.task.type, endStatus: x.task.endStatus })),
};

const dest = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "fixtures", "testlauf-v14.json");
fs.mkdirSync(path.dirname(dest), { recursive: true });
fs.writeFileSync(dest, JSON.stringify(out, null, 1), "utf8");
console.log(`${out.protokolle.length} Protokolle (${dupOf.size} Doppelerfassungen entfernt), ${out.aufgaben.length} Aufgaben, Dauer ${Math.round(all.at(-1).min)} min → ${dest}`);
