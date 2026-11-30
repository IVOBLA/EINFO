import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { buildPrintSheetList, createPrintCopiesStore, sanitizePrintCopiesConfig } from "../utils/printCopiesConfig.mjs";

const opts = { archiveLabel: "Archiv", extraCopies: 1 };

test("automatisch: je Empfänger ein Blatt + Archiv (wie bisher)", () => {
  assert.deepEqual(buildPrintSheetList(["S1", "S3"], { mode: "auto" }, opts), ["S1", "S3", "Archiv"]);
});

test("fix: auffüllen mit leeren Exemplaren, Archiv zuletzt", () => {
  assert.deepEqual(buildPrintSheetList(["S1"], { mode: "fixed", fixedCopies: 4 }, opts), ["S1", "", "", "Archiv"]);
});

test("fix: mehr Empfänger als Exemplare -> kürzen, Archiv bleibt", () => {
  assert.deepEqual(buildPrintSheetList(["S1", "S2", "S3"], { mode: "fixed", fixedCopies: 2 }, opts), ["S1", "Archiv"]);
  assert.deepEqual(buildPrintSheetList(["S1", "S2"], { mode: "fixed", fixedCopies: 1 }, opts), ["S1"]);
});

test("sanitize: Grenzen und Standard", () => {
  assert.deepEqual(sanitizePrintCopiesConfig({}), { mode: "auto", fixedCopies: 3 });
  assert.deepEqual(sanitizePrintCopiesConfig({ mode: "fixed", fixedCopies: 99 }), { mode: "fixed", fixedCopies: 20 });
  assert.deepEqual(sanitizePrintCopiesConfig({ mode: "fixed", fixedCopies: 0 }), { mode: "fixed", fixedCopies: 1 });
});

test("Store: speichern und laden", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "printcopies-"));
  const store = createPrintCopiesStore({ confDir: dir });
  assert.deepEqual(await store.load(), { mode: "auto", fixedCopies: 3 });
  await store.save({ mode: "fixed", fixedCopies: "5" });
  assert.deepEqual(await store.load(), { mode: "fixed", fixedCopies: 5 });
  await fs.rm(dir, { recursive: true, force: true });
});
