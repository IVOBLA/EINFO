// docs/docsManifest.mjs
//
// Nachweis, dass generierte Dokumente (DOCX/PDF) aus dem aktuellen Stand ihrer Quelle erzeugt wurden (AP9).
// Die Generatoren tragen nach jedem erfolgreichen Lauf die SHA-256 der Quelle und des Generators in
// docs/generated-docs.json ein; docs/checkDocsBuild.mjs (CI) vergleicht sie mit dem Repository-Stand.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const REPO = path.resolve(__dirname, "..");
export const MANIFEST = path.join(__dirname, "generated-docs.json");
// Änderungen an diesen Generatoren erfordern ebenfalls eine Neuerzeugung
export const GENERATORS = ["docs/build_handbuch.mjs", "docs/build_versionsuebersicht.mjs"];

export const sha256 = (rel) => crypto.createHash("sha256").update(fs.readFileSync(path.join(REPO, rel))).digest("hex");
const norm = (p) => p.split(path.sep).join("/");

export function generatorHash(rel) {
  const gen = rel.includes("versionsuebersicht") ? "docs/build_versionsuebersicht.mjs" : "docs/build_handbuch.mjs";
  return { generator: gen, generatorSha256: fs.existsSync(path.join(REPO, gen)) ? sha256(gen) : null };
}

export function readManifest() {
  try { return JSON.parse(fs.readFileSync(MANIFEST, "utf8")); } catch { return {}; }
}

export function writeManifestEntry(source, outputs) {
  const src = norm(source);
  const m = readManifest();
  m[src] = { sourceSha256: sha256(src), ...generatorHash(src), outputs: outputs.map(norm) };
  const sorted = Object.fromEntries(Object.keys(m).sort().map((k) => [k, m[k]]));
  fs.writeFileSync(MANIFEST, JSON.stringify(sorted, null, 2) + "\n");
}
