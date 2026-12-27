import test from "node:test";
import assert from "node:assert/strict";
import { filterProtocols, matchesRole } from "../../client/src/utils/protokollFilter.js";

const list = [
  { nr: 1, ergehtAn: ["S2"] },                         // offen, an S2
  { nr: 2, ergehtAn: ["S2"], DuMeBest: true },         // erledigt, an S2
  { nr: 3, ergehtAn: ["S3"], createdByRole: "s2" },    // offen, von S2 erstellt
  { nr: 4, ergehtAn: ["S3"], DuMeBest: true, createdByRole: "S2" }, // erledigt, von S2
  { nr: 5, ergehtAn: ["S4"] },                         // offen, andere Rolle
];
const nrs = (l) => l.map((x) => x.nr);
const role = (roleId) => ({ scope: "role", roleId });

test("ohne Rollenfilter: Offen blendet erledigte aus, Alle zeigt alles", () => {
  assert.deepEqual(nrs(filterProtocols(list, { showFilter: "open" })), [1, 3, 5]);
  assert.deepEqual(nrs(filterProtocols(list, { showFilter: "all" })), [1, 2, 3, 4, 5]);
});

test("Verworfene Protokolle: nur unter Alle", () => {
  const discarded = [...list, { nr: 6, ergehtAn: ["S2"], discarded: { text: "Verworfen" } }];
  assert.deepEqual(nrs(filterProtocols(discarded, { showFilter: "open" })), [1, 3, 5]);
  assert.equal(filterProtocols(discarded, { showFilter: "all" }).length, 6);
});

test("Rollenfilter + Offen: erledigte Protokolle bleiben ausgeblendet (Fehlerbehebung)", () => {
  assert.deepEqual(nrs(filterProtocols(list, { showFilter: "open", roleFilter: role("S2") })), [1, 3]);
});

test("Rollenfilter + Alle: erledigte der Rolle werden angezeigt", () => {
  assert.deepEqual(nrs(filterProtocols(list, { showFilter: "all", roleFilter: role("S2") })), [1, 2, 3, 4]);
});

test("Rollenfilter: Empfänger ODER Ersteller, Groß-/Kleinschreibung egal; andere Rolle", () => {
  assert.equal(matchesRole({ ergehtAn: ["s2"] }, "S2"), true);
  assert.equal(matchesRole({ meta: { createdByRole: "S2" } }, "s2"), true);
  assert.equal(matchesRole({ ergehtAn: ["S3"] }, "S2"), false);
  assert.deepEqual(nrs(filterProtocols(list, { showFilter: "open", roleFilter: role("S4") })), [5]);
});

test("Rollenfilter nur bei scope=role mit roleId; sonst keine Wirkung", () => {
  for (const rf of [null, undefined, {}, { scope: "all" }, { scope: "role" }, { scope: "role", roleId: "" }]) {
    assert.deepEqual(nrs(filterProtocols(list, { showFilter: "open", roleFilter: rf })), [1, 3, 5]);
  }
});

test("Robust: keine Liste / kaputte Einträge, Original bleibt unverändert", () => {
  assert.deepEqual(filterProtocols(null), []);
  assert.doesNotThrow(() => filterProtocols([null, undefined, {}], { showFilter: "open", roleFilter: role("S2") }));
  const copy = JSON.parse(JSON.stringify(list));
  filterProtocols(list, { showFilter: "open", roleFilter: role("S2") });
  assert.deepEqual(list, copy);
});
