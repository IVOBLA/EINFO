#!/usr/bin/env node
// script/build_wordlist.mjs
//
// Erzeugt die österreichische Wortliste für die Wortvorschläge in EINFO
// (server/data/conf/wordlist_de-AT.txt) aus einem Korpus der Leipzig Corpora Collection.
//
// Quelle: Leipzig Corpora Collection / Deutscher Wortschatz, Universität Leipzig – Lizenz CC BY 4.0
//         https://wortschatz.uni-leipzig.de/de/download/German  (Korpora "deu-at_…" = Österreich)
//
// Aufruf (im Projektverzeichnis, OHNE sudo):
//   node script/build_wordlist.mjs                                  # lädt das Standard-Korpus herunter
//   node script/build_wordlist.mjs --corpus deu-at_news_2023_300K   # anderes Korpus herunterladen
//   node script/build_wordlist.mjs --file ~/Downloads/deu-at_news_2023_300K.tar.gz   # schon geladene Datei
//   node script/build_wordlist.mjs --file deu-at_news_2023_300K-words.txt            # entpackte Wortliste
//   node script/build_wordlist.mjs --file a.tar.gz --file b.tar.gz                   # mehrere Korpora zusammenführen
//     (Häufigkeiten werden addiert – z. B. deu-at_newscrawl_2012 + deu-at_web_2019 + deu-at_web-public_2019)
// Optionen: --max 40000 (Anzahl Wörter)  --min-freq 3  --out <Pfad>
//
// Danach ist kein Neustart nötig: der Server erkennt die neue Datei, die Browser laden sie beim
// nächsten Seitenaufruf einmal neu.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// Hinweis: Welche Korpora es gibt, steht auf https://wortschatz.uni-leipzig.de/de/download/German
const DEFAULT_CORPUS = "deu-at_newscrawl_2012_300K";
const DOWNLOAD_BASE = "https://downloads.wortschatz-leipzig.de/corpora";

function arg(name, dflt) {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : dflt;
}
function args(name) {
  const out = [];
  process.argv.forEach((a, i) => { if (a === `--${name}` && process.argv[i + 1]) out.push(process.argv[i + 1]); });
  return out;
}

// Nur echte Wörter: Buchstaben (inkl. Umlaute/ß), Bindestrich nur innen; 4–40 Zeichen.
const WORD_RE = /^[A-Za-zÄÖÜäöüß](?:[A-Za-zÄÖÜäöüß-]*[A-Za-zÄÖÜäöüß])?$/u;

/** Leipzig-Format "ID<TAB>Wort<TAB>Häufigkeit" -> Häufigkeiten addieren (auch über mehrere Korpora) */
export function addCounts(text, counts = new Map()) {
  for (const line of text.split("\n")) {
    const cols = line.split("\t");
    if (cols.length < 3) continue;
    const word = cols[1].trim();
    const freq = Number(cols[2]);
    if (!word || !Number.isFinite(freq)) continue;
    counts.set(word, (counts.get(word) || 0) + freq);
  }
  return counts;
}

/** Häufigkeiten -> bereinigte Wörter in Häufigkeitsreihenfolge */
export function filterCounts(counts, { max = 40000, minFreq = 3 } = {}) {
  const rows = [];
  for (const [word, freq] of counts) {
    if (freq < minFreq) continue;
    if (word.length < 4 || word.length > 40 || !WORD_RE.test(word) || word.includes("--")) continue;
    // GROSSBUCHSTABEN-Wörter ab 6 Zeichen sind meist Überschriften/Schreien, keine Begriffe
    if (word.length >= 6 && word === word.toUpperCase()) continue;
    // Zusammengeklebte Wörter aus Webtexten ("KärntenDamit"): Großbuchstabe direkt nach Kleinbuchstabe
    if (/[a-zäöüß][A-ZÄÖÜ]/u.test(word)) continue;
    rows.push({ word, freq });
  }
  rows.sort((a, b) => b.freq - a.freq || (a.word < b.word ? -1 : 1));
  return rows.slice(0, max).map((r) => r.word);
}

/** Ein Korpus (Text der *-words.txt) -> bereinigte Wörter */
export function filterWords(text, opts) {
  return filterCounts(addCounts(text), opts);
}

async function readWordsFile(file) {
  if (/\.txt$/i.test(file)) return fs.readFileSync(file, "utf8");
  // tar.gz: nur die *-words.txt herausholen
  const list = execFileSync("tar", ["-tzf", file], { encoding: "utf8", maxBuffer: 64 << 20 }).split("\n");
  const entry = list.find((n) => /-words\.txt$/.test(n));
  if (!entry) throw new Error(`Keine *-words.txt im Archiv ${file}`);
  return execFileSync("tar", ["-xzf", file, "-O", entry], { encoding: "utf8", maxBuffer: 512 << 20 });
}

async function download(corpus) {
  const url = `${DOWNLOAD_BASE}/${corpus}.tar.gz`;
  const dest = path.join(os.tmpdir(), `${corpus}.tar.gz`);
  console.log(`Lade ${url} …`);
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Download fehlgeschlagen (HTTP ${res.status}). Korpusname prüfen auf `
      + `https://wortschatz.uni-leipzig.de/de/download/German (z. B. deu-at_news_2022_300K) `
      + `oder Datei manuell laden und mit --file angeben.`);
  }
  fs.writeFileSync(dest, Buffer.from(await res.arrayBuffer()));
  return { dest, url };
}

async function main() {
  const max = Number(arg("max", 40000));
  const minFreq = Number(arg("min-freq", 3));
  const out = path.resolve(arg("out", path.join(ROOT, "server", "data", "conf", "wordlist_de-AT.txt")));
  let files = args("file").map((f) => f.replace(/^~(?=\/)/, os.homedir()));
  let corpora;
  let tmp = null;
  if (files.length) {
    // auch "…_tar.gz" (so benennen manche Browser die Downloads)
    corpora = files.map((f) => path.basename(f).replace(/(-words)?(?:[._]tar\.gz|\.tgz|\.txt)$/i, ""));
  } else {
    const corpus = arg("corpus", DEFAULT_CORPUS);
    const d = await download(corpus);
    files = [tmp = d.dest];
    corpora = [corpus];
  }

  const counts = new Map();
  for (const f of files) { console.log(`Lese ${f} …`); addCounts(await readWordsFile(f), counts); }
  const words = filterCounts(counts, { max, minFreq });
  if (words.length < 1000) throw new Error(`Nur ${words.length} Wörter – Datei/Korpus prüfen.`);

  const header = [
    `# EINFO Wortliste Österreich (${words.length} Wörter, nach Häufigkeit sortiert)`,
    `# Quelle: Leipzig Corpora Collection, Korpus ${corpora.join(" + ")}, Universität Leipzig – Lizenz CC BY 4.0`,
    `# https://wortschatz.uni-leipzig.de – erzeugt ${new Date().toISOString().slice(0, 10)} mit script/build_wordlist.mjs`,
  ];
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const tmpOut = `${out}.tmp-${process.pid}`;
  fs.writeFileSync(tmpOut, `${header.join("\n")}\n${words.join("\n")}\n`, "utf8");
  fs.renameSync(tmpOut, out);
  if (tmp) fs.rmSync(tmp, { force: true });
  console.log(`Fertig: ${out} (${words.length} Wörter, ${(fs.statSync(out).size / 1024).toFixed(0)} KB)`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(`Fehler: ${e.message}`); process.exit(1); });
}
