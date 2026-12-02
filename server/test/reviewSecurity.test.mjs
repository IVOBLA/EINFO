import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { User_initStore, User_setupMaster, User_lockMaster, User_hasMaster, User_authenticateLoose } from "../User_store.mjs";
import { hasBoardEditPermission } from "../utils/boardPermissions.mjs";

test("Master-Setup ist einmalig, auch bei parallelen Anfragen", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "einfo-master-"));
  await fs.mkdir(path.join(dir, "user"));
  try {
    User_initStore(dir);
    const results = await Promise.allSettled([User_setupMaster("first"), User_setupMaster("second")]);
    assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
    assert.equal(results.find(r => r.status === "rejected").reason.message, "MASTER_EXISTS");
    const names = await fs.readdir(path.join(dir, "user"));
    const before = await Promise.all(names.map(n => fs.readFile(path.join(dir, "user", n))));
    await assert.rejects(User_setupMaster("third"), /MASTER_EXISTS/);
    const after = await Promise.all(names.map(n => fs.readFile(path.join(dir, "user", n))));
    assert.deepEqual(after, before);
  } finally { User_lockMaster(); await fs.rm(dir, { recursive: true, force: true }); }
});

test("Board-Rechte: V2, alte Capabilities, mehrere Rollen und defekte Konfiguration", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "einfo-policy-"));
  const file = path.join(dir, "roles.json");
  try {
    await fs.writeFile(file, JSON.stringify({ roles: [
      { id: "S2", apps: { einsatzboard: "edit" } },
      { id: "S1", apps: { einsatzboard: "view" } },
      { id: "LtStb", capabilities: ["einsatzboard:edit"] },
    ] }));
    assert.equal(await hasBoardEditPermission({ role: "S1" }, file), false);
    assert.equal(await hasBoardEditPermission({ role: "S1", roles: ["s2"] }, file), true);
    assert.equal(await hasBoardEditPermission({ role: { id: "LTSTB" } }, file), true);
    assert.equal(await hasBoardEditPermission({ role: "unknown" }, file), false);
    await fs.writeFile(file, "{");
    await assert.rejects(hasBoardEditPermission({ role: "S2" }, file));
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test("Master-Setup veröffentlicht erst mit vorbereitetem Administrator", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "einfo-master-admin-"));
  await fs.mkdir(path.join(dir, "user"));
  try {
    User_initStore(dir);
    await assert.rejects(User_setupMaster("master", { username: "", password: "pass" }), /MISSING/);
    assert.equal(await User_hasMaster(), false);
    await User_setupMaster("master", { username: "admin", password: "test-password" });
    User_lockMaster();
    assert.equal((await User_authenticateLoose("admin", "test-password")).role, "Admin");
  } finally { User_lockMaster(); await fs.rm(dir, { recursive: true, force: true }); }
});
