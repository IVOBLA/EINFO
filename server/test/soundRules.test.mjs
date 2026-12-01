// Prüft die Hinweiston-Regel des Clients (reines ESM, ohne Browser)
import test from "node:test";
import assert from "node:assert/strict";
import { userIdentifiers, isCreatedByUser, newForeignIds } from "../../client/src/utils/soundRules.js";

const ids = userIdentifiers({ displayName: "Max S2", username: "max", id: 7 });

test("eigene Einträge unabhängig von Groß-/Kleinschreibung", () => {
  assert.equal(isCreatedByUser("MAX", ids), true);
  assert.equal(isCreatedByUser("anna", ids), false);
  assert.equal(isCreatedByUser(null, ids), false);
});

test("erstes Laden löst nie einen Ton aus", () => {
  assert.deepEqual(newForeignIds(null, [{ id: 1 }], (x) => x.id, () => false), []);
});

test("nur neue, fremde Einträge", () => {
  const items = [{ id: 1 }, { id: 2, by: "max" }, { id: 3 }];
  const res = newForeignIds(new Set(["1"]), items, (x) => x.id, (x) => isCreatedByUser(x.by, ids));
  assert.deepEqual(res, ["3"]);
});
