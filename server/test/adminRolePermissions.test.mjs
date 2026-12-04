import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { roleApps, POLICY_APPS } from "../utils/roleApps.mjs";
import { hasBoardEditPermission } from "../utils/boardPermissions.mjs";

test("legacy Admin wildcard preserves initial edit permissions", () => {
  assert.deepEqual(roleApps({ id: "Admin", capabilities: ["*"] }),
    Object.fromEntries(POLICY_APPS.map(app => [app, "edit"])));
});

test("explicit Admin permissions take precedence over stale wildcard or capabilities", () => {
  const apps = { einsatzboard: "none", aufgabenboard: "view", protokoll: "edit" };
  assert.deepEqual(roleApps({ id: "Admin", apps, capabilities: ["*", "einsatzboard:edit"] }), apps);
  assert.deepEqual(roleApps({ id: "Admin", apps: {}, capabilities: ["*"] }), {});
});

test("existing explicit and legacy roles still work, without wildcard expansion for other roles", () => {
  assert.deepEqual(roleApps({ id: "S1", capabilities: ["*", "aufgabenboard.view", "protokoll:edit"] }),
    { aufgabenboard: "view", protokoll: "edit" });
  assert.deepEqual(roleApps({ id: "S2", apps: { protokoll: "edit", bad: "invalid" } }), { protokoll: "edit" });
});

test("board authorization respects changed Admin rights and combines assigned roles", async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "einfo-admin-roles-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, "roles.json");
  const user = { roles: ["Admin"] };
  async function save(level) {
    await fs.writeFile(file, JSON.stringify({ roles: [
      { id: "Admin", apps: { einsatzboard: level }, capabilities: ["*"] },
      { id: "S1", apps: { einsatzboard: "edit" } },
    ] }));
  }
  for (const level of ["edit", "view", "none"]) {
    await save(level);
    assert.equal(await hasBoardEditPermission(user, ()=>fs.readFile(file,"utf8").then(JSON.parse)), level === "edit");
  }
  assert.equal(await hasBoardEditPermission({ roles: ["Admin", "S1"] }, ()=>fs.readFile(file,"utf8").then(JSON.parse)), true);
  assert.equal(await hasBoardEditPermission({ roles: ["unknown"] }, ()=>fs.readFile(file,"utf8").then(JSON.parse)), false);
});
