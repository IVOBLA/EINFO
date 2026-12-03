// server/routes/userRoles.js
import { Router } from "express";
import fs from "fs/promises";
import path from "path";
import { User_requireAuth, User_requireAdmin } from "../User_auth.mjs";
import { roleApps, POLICY_APPS } from "../utils/roleApps.mjs";
import { writeFileAtomic } from "../utils/atomicFile.mjs";

export default function userRolesRouter({ dataDir }) {
  const router = Router();
  const ROLES_FILE = path.join(dataDir,"user", "User_roles.json");

  function toRoleObj(r) {
    if (typeof r === "string") return { id: r, label: r, apps: {} };
    const id = r?.id ?? r?.label ?? "";
    return { id, label: r?.label ?? id, apps: roleApps(r) };
  }
  async function readRolesVAny() {
    try {
      const txt = await fs.readFile(ROLES_FILE, "utf8");
      const raw = JSON.parse(txt);
      const rolesArr = Array.isArray(raw) ? raw : (Array.isArray(raw?.roles) ? raw.roles : []);
      return rolesArr.map(toRoleObj);
    } catch {
      return [];
    }
  }
  async function writeRolesV2(roles) {
    const payload = { v: 2, roles: roles.map(toRoleObj) };
    await fs.mkdir(path.dirname(ROLES_FILE), { recursive: true });
    await writeFileAtomic(ROLES_FILE, JSON.stringify(payload, null, 2), "utf8");
  }

  // GET /api/user/roles
  router.get("/roles", User_requireAuth, async (_req, res) => {
    try {
      const roles = await readRolesVAny();
      res.set("Cache-Control", "no-store");
      res.status(200).json({ roles });
    } catch (e) {
      res.status(500).json({ error: "roles_not_available", detail: String(e?.message || e) });
    }
  });

  // PUT /api/user/roles
  router.put("/roles", User_requireAdmin, async (req, res) => {
    try {
      if (!Array.isArray(req.body?.roles)) return res.status(400).json({ error: "roles_array_required" });
      const incoming = req.body.roles;
      let roles = incoming.map(toRoleObj).filter(r => r.id);

      // Admin darf nicht gelöscht werden. Fehlende Admin-Zeile bewahrt bestehende Rechte.
      if (!roles.some(r => r.id === "Admin")) {
        const existing = (await readRolesVAny()).find(r => r.id === "Admin");
        roles.unshift(existing || {
          id: "Admin",
          label: "Administrator",
          apps: Object.fromEntries(POLICY_APPS.map(a => [a, "edit"]))
        });
      }

      await writeRolesV2(roles);
      res.status(200).json({ v: 2, roles });
    } catch (e) {
      res.status(500).json({ error: "roles_write_failed", detail: String(e?.message || e) });
    }
  });

  return router;
}
