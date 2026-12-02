import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { readVersionedJson } from "../utils/versionedJson.mjs";
import { writeFileAtomic } from "../utils/atomicFile.mjs";
test("Datei-Cache isoliert Änderungen, erkennt atomaren Ersatz und lehnt defekte Daten ab", async () => {
 const dir = await fs.mkdtemp(path.join(os.tmpdir(), "esas-cache-"));
 const file = path.join(dir, "board.json");
 try {
   await writeFileAtomic(file, '{"items":[1]}');
   const first = await readVersionedJson(file); first.items.push(2);
   assert.deepEqual(await readVersionedJson(file), {items:[1]});
   await writeFileAtomic(file, '{"items":[3]}');
   assert.deepEqual(await readVersionedJson(file), {items:[3]});
   await writeFileAtomic(file, '{');
   await assert.rejects(readVersionedJson(file), SyntaxError);
   await fs.unlink(file);
   await assert.rejects(readVersionedJson(file), {code:"ENOENT"});
 } finally { await fs.rm(dir, {recursive:true,force:true}); }
});
