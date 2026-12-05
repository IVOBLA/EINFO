import test from "node:test";
import assert from "node:assert/strict";
import {projectOperationalTaskBoards} from "../services/operationalTaskProjection.mjs";
import { normalizeTaskBoard } from "../utils/taskBoardFormat.mjs";

test("SQL-Normalbetrieb stellt leere Aufgabenboards sämtlicher Stabsrollen bereit",()=>{
  const roles=["S1","S2","S3","S4","S5","S6","LTSTB","LTSTBSTV"];
  assert.deepEqual(projectOperationalTaskBoards([],roles,"normal-ci"),Object.fromEntries(roles.map(role=>[role,{items:[]}])));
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
