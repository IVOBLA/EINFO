import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { normalizeTaskBoard } from "../utils/taskBoardFormat.mjs";

test("Initialboards sämtlicher Stabsrollen bleiben lesbar", async () => {
  for (const role of ["S1", "S2", "S3", "S4", "S5", "S6", "LTSTB", "LTSTBSTV"]) {
    const raw = JSON.parse(await readFile(new URL(`../data/initial/Aufg_board_${role}.json`, import.meta.url), "utf8"));
    assert.ok(Array.isArray(normalizeTaskBoard(raw).items), role);
  }
});
test("Leere Altformate und vorhandene Metadaten akzeptieren", () => {
  assert.deepEqual(normalizeTaskBoard({}), { items: [] });
  assert.deepEqual(normalizeTaskBoard({ label: "S1" }), { label: "S1", items: [] });
  const board = { items: [{ id: "1" }], label: "S2" };
  assert.deepEqual(normalizeTaskBoard(board), board);
});
test("Ungültige Boards niemals als leeres Board behandeln", () => {
  for (const board of [null, [], 42, "{}", { items: null }, { items: {} }]) {
    assert.throws(() => normalizeTaskBoard(board), /Ungültiges Aufgabenboard/);
  }
  assert.throws(() => normalizeTaskBoard(JSON.parse("{")), SyntaxError);
});
