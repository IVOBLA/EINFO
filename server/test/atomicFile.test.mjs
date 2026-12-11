import test from "node:test";
import assert from "node:assert/strict";
import fsp from "fs/promises";
import os from "os";
import path from "path";
import { spawn } from "child_process";
import { fileURLToPath } from "url";
import { runInitialSetup } from "../utils/initialsetup.mjs";
import {
  writeFileAtomic,
  readJsonArrayStrict,
  withFileLock,
  withProtocolLock,
  writeJsonWithBackup,
  readJsonArrayWithBackup,
  JsonReadError,
} from "../utils/atomicFile.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MODULE_URL = new URL("../utils/atomicFile.mjs", import.meta.url).href;

async function tmpDir() {
  return fsp.mkdtemp(path.join(os.tmpdir(), "einfo-atomic-"));
}

const bigArray = (n) =>
  Array.from({ length: 400 }, (_, i) => ({ nr: i + 1, information: `Eintrag ${i + 1} (Version ${n}) ` + "x".repeat(200) }));

test("readJsonArrayStrict: fehlende Datei -> []", async () => {
  const dir = await tmpDir();
  assert.deepEqual(await readJsonArrayStrict(path.join(dir, "fehlt.json")), []);
});

test("readJsonArrayStrict: leere/defekte/kein-Array-Datei -> Fehler statt []", async () => {
  const dir = await tmpDir();
  for (const [name, content] of [["leer.json", ""], ["halb.json", '[{"nr":1},{"nr"'], ["obj.json", "{}"]]) {
    const f = path.join(dir, name);
    await fsp.writeFile(f, content);
    await assert.rejects(() => readJsonArrayStrict(f, { retries: 1, delayMs: 5 }), JsonReadError, name);
  }
});

test("readJsonArrayStrict: übersteht kurzzeitig leere Datei (Retry)", async () => {
  const dir = await tmpDir();
  const f = path.join(dir, "p.json");
  await fsp.writeFile(f, "");
  // Keep the simulated writer and retry test deterministic under parallel CI load.
  const writer = new Promise(resolve=>setTimeout(resolve,30)).then(()=>fsp.writeFile(f, JSON.stringify([{ nr: 1 }])));
  assert.deepEqual(await readJsonArrayStrict(f,{retries:10}), [{ nr: 1 }]);
  await writer;
});

test("Regression: writeFile-Schreibweg liefert Lesern leere/halbe Dateien, writeFileAtomic nie", async () => {
  const dir = await tmpDir();
  const fOld = path.join(dir, "old.json");
  const fNew = path.join(dir, "new.json");
  await fsp.writeFile(fOld, JSON.stringify(bigArray(0)));
  await writeFileAtomic(fNew, JSON.stringify(bigArray(0)));

  async function run(file, write) {
    let stop = false;
    let broken = 0;
    let reads = 0;
    const writer = (async () => {
      for (let i = 1; i <= 150 && !stop; i += 1) {
        await write(file, JSON.stringify(bigArray(i)));
      }
      stop = true;
    })();
    const reader = (async () => {
      while (!stop) {
        reads += 1;
        try {
          const arr = JSON.parse(await fsp.readFile(file, "utf8"));
          if (!Array.isArray(arr) || arr.length !== 400) broken += 1;
        } catch {
          broken += 1; // genau das hat in der Übersicht "0 Protokolle" erzeugt
        }
        await new Promise((r) => setImmediate(r));
      }
    })();
    await Promise.all([writer, reader]);
    return { broken, reads };
  }

  const oldRes = await run(fOld, (f, d) => fsp.writeFile(f, d));
  const newRes = await run(fNew, (f, d) => writeFileAtomic(f, d));
  console.log(`  alt: ${oldRes.broken} defekte von ${oldRes.reads} Lesevorgängen | neu: ${newRes.broken} von ${newRes.reads}`);
  assert.equal(newRes.broken, 0, "atomares Schreiben darf nie defekte Leser erzeugen");
  // Der alte Weg ist nicht deterministisch fehlerhaft, soll aber auf normalen Systemen auftreten.
  // Wir erzwingen das nicht (kein Flaky-Test), geben es nur aus.
});

test("writeFileAtomic: hinterlässt keine .tmp-Dateien", async () => {
  const dir = await tmpDir();
  const f = path.join(dir, "p.json");
  await Promise.all(Array.from({ length: 20 }, (_, i) => writeFileAtomic(f, JSON.stringify([i]))));
  const left = (await fsp.readdir(dir)).filter((n) => n.endsWith(".tmp"));
  assert.deepEqual(left, []);
});

test("withProtocolLock: serialisiert Read-Modify-Write im Prozess (keine Lost Updates)", async () => {
  const dir = await tmpDir();
  const f = path.join(dir, "protocol.json");
  await writeFileAtomic(f, "[]");
  await Promise.all(
    Array.from({ length: 40 }, () =>
      withProtocolLock(f, async () => {
        const arr = await readJsonArrayStrict(f);
        arr.push({ nr: arr.length + 1 });
        await writeFileAtomic(f, JSON.stringify(arr));
      })
    )
  );
  assert.equal((await readJsonArrayStrict(f)).length, 40);
});

test("withFileLock: übernimmt veraltete Sperre", async () => {
  const dir = await tmpDir();
  const lock = path.join(dir, "x.lock");
  await fsp.writeFile(lock, "tot");
  const old = new Date(Date.now() - 120_000);
  await fsp.utimes(lock, old, old);
  let ran = false;
  await withFileLock(lock, async () => { ran = true; }, { staleMs: 30_000, timeoutMs: 2000 });
  assert.equal(ran, true);
});

test("withFileLock: Timeout verhindert ungeschützten Schreibzugriff", async () => {
  const dir = await tmpDir();
  const lock = path.join(dir, "x.lock");
  await fsp.writeFile(lock, "aktiv");
  let ran = false;
  const t0 = Date.now();
  await assert.rejects(withFileLock(lock, async () => { ran = true; }, { timeoutMs: 150, staleMs: 60_000, pollMs: 10 }), { code: "LOCK_TIMEOUT" });
  assert.equal(ran, false);
  assert.ok(Date.now() - t0 < 2000);
  // fremde Sperre darf dabei nicht gelöscht werden
  assert.equal((await fsp.readFile(lock, "utf8")), "aktiv");
});

test("withFileLock: Sperre nicht anlegbar (Verzeichnis fehlt)", async () => {
  const dir = await tmpDir();
  let ran = false;
  await assert.rejects(withFileLock(path.join(dir, "gibt-es-nicht", "x.lock"), async () => { ran = true; }), { code: "LOCK_UNAVAILABLE" });
  assert.equal(ran, false);
});

test("withFileLock: alter Notschalter kann Sperre nicht mehr umgehen", async () => {
  const dir = await tmpDir();
  const lock = path.join(dir, "x.lock");
  process.env.PROTOCOL_FILE_LOCK = "off";
  try {
    await withFileLock(lock, async () => {
      await fsp.access(lock);
    });
  } finally {
    delete process.env.PROTOCOL_FILE_LOCK;
  }
});

test("writeJsonWithBackup + readJsonArrayWithBackup: defekte Hauptdatei -> Backup, Wiederherstellung", async () => {
  const dir = await tmpDir();
  const f = path.join(dir, "protocol.json");
  await writeJsonWithBackup(f, JSON.stringify([{ nr: 1 }, { nr: 2 }]));
  assert.deepEqual(JSON.parse(await fsp.readFile(`${f}.bak`, "utf8")), [{ nr: 1 }, { nr: 2 }]);

  await fsp.writeFile(f, ""); // Hauptdatei kaputt
  // ohne restore: Daten aus Backup, Datei bleibt unangetastet
  const a = await readJsonArrayWithBackup(f, { retries: 1, delayMs: 5 });
  assert.equal(a.length, 2);
  assert.equal(await fsp.readFile(f, "utf8"), "");
  // mit restore: Hauptdatei wird repariert
  const b = await readJsonArrayWithBackup(f, { restore: true, retries: 1, delayMs: 5 });
  assert.equal(b.length, 2);
  assert.deepEqual(JSON.parse(await fsp.readFile(f, "utf8")), [{ nr: 1 }, { nr: 2 }]);
});

test("readJsonArrayWithBackup: Hauptdatei UND Backup defekt -> Fehler (nie [])", async () => {
  const dir = await tmpDir();
  const f = path.join(dir, "protocol.json");
  await fsp.writeFile(f, "{kaputt");
  await assert.rejects(() => readJsonArrayWithBackup(f, { retries: 1, delayMs: 5 }), JsonReadError);
  await fsp.writeFile(`${f}.bak`, "[[");
  await assert.rejects(() => readJsonArrayWithBackup(f, { retries: 1, delayMs: 5 }), JsonReadError);
});

test("Codex-Review: Hauptdatei fehlt, Backup vorhanden -> Backup (nicht [])", async () => {
  const dir = await tmpDir();
  const f = path.join(dir, "protocol.json");
  await writeJsonWithBackup(f, JSON.stringify([{ nr: 7 }, { nr: 8 }]));
  await fsp.unlink(f); // Hauptdatei weg, .bak bleibt
  const a = await readJsonArrayWithBackup(f);
  assert.deepEqual(a, [{ nr: 7 }, { nr: 8 }]);
  await assert.rejects(() => fsp.access(f), "ohne restore bleibt die Hauptdatei unangetastet");
  const b = await readJsonArrayWithBackup(f, { restore: true });
  assert.equal(b.length, 2);
  assert.deepEqual(JSON.parse(await fsp.readFile(f, "utf8")), [{ nr: 7 }, { nr: 8 }]);
});

test("Hauptdatei fehlt, Backup defekt -> Fehler (kein stilles [])", async () => {
  const dir = await tmpDir();
  const f = path.join(dir, "protocol.json");
  await fsp.writeFile(`${f}.bak`, "[[");
  await assert.rejects(() => readJsonArrayWithBackup(f, { retries: 1, delayMs: 5 }), JsonReadError);
});

test("readJsonArrayWithBackup: Hauptdatei fehlt, Backup fehlt -> [] (Neuinstallation)", async () => {
  const dir = await tmpDir();
  assert.deepEqual(await readJsonArrayWithBackup(path.join(dir, "protocol.json")), []);
});

test("withProtocolLock: zwei Prozesse (Server/Worker) zählen ohne Lost Updates", async () => {
  const dir = await tmpDir();
  const f = path.join(dir, "protocol.json");
  await writeFileAtomic(f, "[]");
  const script = `
    import { withProtocolLock, readJsonArrayStrict, writeFileAtomic } from ${JSON.stringify(MODULE_URL)};
    const f = process.argv[1];
    for (let i = 0; i < 30; i++) {
      await withProtocolLock(f, async () => {
        const a = await readJsonArrayStrict(f);
        a.push({ nr: a.length + 1, by: process.pid });
        await writeFileAtomic(f, JSON.stringify(a));
      });
    }
  `;
  const run = () =>
    new Promise((resolve, reject) => {
      const p = spawn(process.execPath, ["--input-type=module", "-e", script, f], { stdio: "inherit" });
      p.on("exit", (code) => (code === 0 ? resolve() : reject(new Error("Kindprozess Fehler " + code))));
    });
  await Promise.all([run(), run()]);
  const arr = await readJsonArrayStrict(f);
  assert.equal(arr.length, 60);
  assert.equal(new Set(arr.map((x) => x.nr)).size, 60, "Nummern müssen eindeutig sein");
  assert.ok(HERE);
});

test("Initialsetup: alte protocol.json.bak bringt keine alten Protokolle zurück", async () => {
  const base = await tmpDir();
  const dataDir = path.join(base, "data");
  await fsp.mkdir(path.join(dataDir, "initial"), { recursive: true });
  await fsp.writeFile(path.join(dataDir, "initial", "protocol.json"), "[\n]");
  await writeJsonWithBackup(path.join(dataDir, "protocol.json"), JSON.stringify([{ nr: 1 }, { nr: 2 }]));
  await runInitialSetup({ dataDir });
  assert.deepEqual(await readJsonArrayWithBackup(path.join(dataDir, "protocol.json")), []);
  await assert.rejects(() => fsp.access(path.join(dataDir, "protocol.json.bak")), "alte .bak muss weg sein");
});

test("Codex-Review P1: nur die EIGENE Sperre wird freigegeben (Token)", async () => {
  const dir = await tmpDir();
  const lock = path.join(dir, "x.lock");
  await withFileLock(lock, async () => {
    // Sperre wurde (z. B. als veraltet) von einem anderen übernommen: fremdes Token
    await fsp.unlink(lock);
    await fsp.writeFile(lock, "fremdes-token 2026-01-01T00:00:00Z\n");
  });
  assert.equal(await fsp.readFile(lock, "utf8"), "fremdes-token 2026-01-01T00:00:00Z\n", "fremde Sperre muss bestehen bleiben");
});

test("Codex-Review P1: lange laufende Operation wird nicht als veraltet übernommen (Heartbeat)", async () => {
  const dir = await tmpDir();
  const lock = path.join(dir, "x.lock");
  let active = 0;
  let overlap = false;
  const section = async () => {
    active += 1;
    if (active > 1) overlap = true;
    await new Promise((r) => setTimeout(r, 700)); // deutlich länger als staleMs
    active -= 1;
  };
  const opts = { staleMs: 300, timeoutMs: 5000, pollMs: 20 };
  await Promise.all([withFileLock(lock, section, opts), withFileLock(lock, section, opts)]);
  assert.equal(overlap, false, "kein gleichzeitiger Zugriff trotz staleMs < Laufzeit");
});

test("Codex-Review P2: Initialsetup ersetzt protocol.json atomar unter Protokoll-Sperre und entfernt .bak", async () => {
  const base = await tmpDir();
  const dataDir = path.join(base, "data");
  await fsp.mkdir(path.join(dataDir, "initial"), { recursive: true });
  await fsp.writeFile(path.join(dataDir, "initial", "protocol.json"), "[\n]");
  await writeJsonWithBackup(path.join(dataDir, "protocol.json"), JSON.stringify([{ nr: 1 }]));
  // konkurrierender Writer (wie Chatbot-Worker) während des Initialsetups
  const writer = (async () => {
    for (let i = 0; i < 20; i += 1) {
      await withProtocolLock(path.join(dataDir, "protocol.json"), async () => {
        const arr = await readJsonArrayWithBackup(path.join(dataDir, "protocol.json"));
        void arr;
      });
    }
  })();
  await Promise.all([runInitialSetup({ dataDir }), writer]);
  assert.deepEqual(await readJsonArrayWithBackup(path.join(dataDir, "protocol.json")), []);
  const left = (await fsp.readdir(dataDir)).filter((n) => n.endsWith(".lock") || n.endsWith(".tmp"));
  assert.deepEqual(left, [], "keine Lock-/Tmp-Reste");
});

test("Codex-Review P1: viele Prozesse/Tasks übernehmen dieselbe veraltete Sperre ohne Überlappung", async () => {
  const dir = await tmpDir();
  const lock = path.join(dir, "x.lock");
  let active = 0;
  let overlap = 0;
  let runs = 0;
  const section = async () => {
    active += 1;
    if (active > 1) overlap += 1;
    runs += 1;
    await new Promise((r) => setTimeout(r, 15));
    active -= 1;
  };
  for (let round = 0; round < 8; round += 1) {
    // jede Runde beginnt mit einer (toten) veralteten Sperre
    await fsp.writeFile(lock, `tot-${round} alt\n`);
    const old = new Date(Date.now() - 120_000);
    await fsp.utimes(lock, old, old);
    await Promise.all(
      Array.from({ length: 10 }, () => withFileLock(lock, section, { staleMs: 5_000, timeoutMs: 10_000, pollMs: 5 }))
    );
  }
  assert.equal(runs, 80);
  assert.equal(overlap, 0, "kein gleichzeitiger Zugriff bei Übernahme veralteter Sperren");
  const left = (await fsp.readdir(dir)).filter((n) => n.endsWith(".lock") || n.endsWith(".steal"));
  assert.deepEqual(left, [], "keine Lock-/Steal-Reste");
});

test("Initialsetup löscht manuell gesetzte Fahrzeugpositionen (vehicles-overrides.json)", async () => {
  const dataDir = await tmpDir();
  await fsp.mkdir(path.join(dataDir, "initial"), { recursive: true });
  await fsp.writeFile(path.join(dataDir, "vehicles-overrides.json"),
    JSON.stringify({ "TLFA-1": { lat: 46.7, lng: 14.1, source: "manual", ts: 1 } }));
  await runInitialSetup({ dataDir });
  await assert.rejects(() => fsp.access(path.join(dataDir, "vehicles-overrides.json")), "Overrides müssen weg sein");
});
