import express from "express";
import path from "node:path";
import { appendCsvRow, resolveUserName } from "../auditLog.mjs";
import { DATA_ROOT } from "../utils/pdfPaths.mjs";
import {
  createContact,
  deleteContact,
  getContactById,
  initContactsDb,
  listContactFieldOptions,
  listContacts,
  setContactActive,
  updateContact,
} from "../services/contactsDb.js";

const CONTACTS_AUDIT_FILE = path.join(DATA_ROOT, "contacts_audit.csv");
const CONTACTS_AUDIT_HEADERS = [
  "timestamp",
  "user",
  "roles",
  "action",
  "contact_id",
  "result",
  "detail",
];


function normalizeRoleId(raw) {
  if (!raw) return "";
  if (typeof raw === "string") return raw.trim().toUpperCase();
  if (typeof raw?.id === "string") return raw.id.trim().toUpperCase();
  if (typeof raw?.role === "string") return raw.role.trim().toUpperCase();
  return "";
}

function getRoleIds(req) {
  const roles = new Set();
  const base = normalizeRoleId(req?.user?.role);
  if (base) roles.add(base);
  const list = Array.isArray(req?.user?.roles) ? req.user.roles : [];
  for (const entry of list) {
    const id = normalizeRoleId(entry);
    if (id) roles.add(id);
  }
  return [...roles];
}

function isAdminRole(roleIds = []) {
  return roleIds.includes("ADMIN");
}

async function canManageContact(id, roleIds) {
  if (!id) return false;
  if (isAdminRole(roleIds)) return true;
  const contact = await getContactById(id, { roleIds });
  return contact?.visibility === "full";
}

async function appendContactsAudit(req, payload) {
  const roles = getRoleIds(req);
  await appendCsvRow(
    CONTACTS_AUDIT_FILE,
    CONTACTS_AUDIT_HEADERS,
    {
      user: resolveUserName(req) || req?.user?.username || "",
      roles: roles.join(","),
      action: payload.action,
      contact_id: payload.contact_id ?? "",
      result: payload.result ?? "ok",
      detail: payload.detail ?? "",
    },
    req,
    { autoTimestampField: "timestamp", autoUserField: null }
  );
}

function parseId(raw) {
  const id = Number(raw);
  return Number.isFinite(id) && id > 0 ? id : null;
}

export default function createContactsRouter({ dataDir }) {
  initContactsDb(dataDir);
  const router = express.Router();

  router.get("/", async (req, res) => {
    const q = String(req.query?.q ?? "");
    const activeOnly = String(req.query?.activeOnly ?? "false").toLowerCase() === "true";
    const filterFunction = String(req.query?.filterFunction ?? "");
    const filterOrganization = String(req.query?.filterOrganization ?? "");
    try {
      const contacts = await listContacts({
        q,
        activeOnly,
        roleIds: getRoleIds(req),
        filterFunction,
        filterOrganization,
      });
      await appendContactsAudit(req, {
        action: "read_list",
        detail: `count=${contacts.length};activeOnly=${activeOnly};q=${q ? "set" : "empty"}`,
      });
      res.json({ items: contacts });
    } catch (error) {
      await appendContactsAudit(req, {
        action: "read_list",
        result: "error",
        detail: String(error?.message || error),
      }).catch(() => {});
      res.status(500).json({ error: "contacts_list_failed" });
    }
  });

  router.get("/meta/options", async (req, res) => {
    try {
      const options = await listContactFieldOptions();
      await appendContactsAudit(req, {
        action: "read_options",
        detail: `role_function=${options.role_function.length};organization=${options.organization.length}`,
      });
      res.json({ item: options });
    } catch (error) {
      await appendContactsAudit(req, {
        action: "read_options",
        result: "error",
        detail: String(error?.message || error),
      }).catch(() => {});
      res.status(500).json({ error: "contacts_options_failed" });
    }
  });

  router.get("/:id", async (req, res) => {
    const id = parseId(req.params.id);
    if (!id) {
      res.status(400).json({ error: "invalid_id" });
      return;
    }
    try {
      const contact = await getContactById(id, { roleIds: getRoleIds(req) });
      if (!contact) {
        await appendContactsAudit(req, {
          action: "read_detail",
          contact_id: id,
          result: "forbidden_or_not_found",
        });
        res.status(404).json({ error: "not_found" });
        return;
      }
      await appendContactsAudit(req, {
        action: "read_detail",
        contact_id: id,
        detail: `visibility=${contact.visibility}`,
      });
      res.json({ item: contact });
    } catch (error) {
      await appendContactsAudit(req, {
        action: "read_detail",
        contact_id: id,
        result: "error",
        detail: String(error?.message || error),
      }).catch(() => {});
      res.status(500).json({ error: "contacts_detail_failed" });
    }
  });

  router.post("/", async (req, res) => {
    try {
      const roleIds = getRoleIds(req);
      const id = await createContact(req.body || {}, { creatorRoleIds: roleIds });
      await appendContactsAudit(req, {
        action: "create",
        contact_id: id,
      });
      res.status(201).json({ ok: true, id });
    } catch (error) {
      await appendContactsAudit(req, {
        action: "create",
        result: "error",
        detail: String(error?.message || error),
      }).catch(() => {});
      if (String(error?.message || "") === "display_name_required") {
        res.status(400).json({ error: "display_name_required" });
        return;
      }
      res.status(500).json({ error: "contacts_create_failed" });
    }
  });

  router.post("/:id", async (req, res) => {
    const id = parseId(req.params.id);
    if (!id) {
      res.status(400).json({ error: "invalid_id" });
      return;
    }
    try {
      const roleIds = getRoleIds(req);
      if (!(await canManageContact(id, roleIds))) {
        res.status(403).json({ error: "forbidden" });
        return;
      }
      const updated = await updateContact(id, req.body || {});
      if (!updated) {
        res.status(404).json({ error: "not_found" });
        return;
      }
      await appendContactsAudit(req, {
        action: "update",
        contact_id: id,
      });
      res.json({ ok: true });
    } catch (error) {
      await appendContactsAudit(req, {
        action: "update",
        contact_id: id,
        result: "error",
        detail: String(error?.message || error),
      }).catch(() => {});
      if (String(error?.message || "") === "display_name_required") {
        res.status(400).json({ error: "display_name_required" });
        return;
      }
      res.status(500).json({ error: "contacts_update_failed" });
    }
  });

  router.post("/:id/active", async (req, res) => {
    const id = parseId(req.params.id);
    if (!id) {
      res.status(400).json({ error: "invalid_id" });
      return;
    }
    const isActive = req.body?.is_active !== false;
    try {
      const roleIds = getRoleIds(req);
      if (!(await canManageContact(id, roleIds))) {
        res.status(403).json({ error: "forbidden" });
        return;
      }
      const changed = await setContactActive(id, isActive);
      if (!changed) {
        res.status(404).json({ error: "not_found" });
        return;
      }
      await appendContactsAudit(req, {
        action: "set_active",
        contact_id: id,
        detail: `is_active=${isActive}`,
      });
      res.json({ ok: true });
    } catch (error) {
      await appendContactsAudit(req, {
        action: "set_active",
        contact_id: id,
        result: "error",
        detail: String(error?.message || error),
      }).catch(() => {});
      res.status(500).json({ error: "contacts_set_active_failed" });
    }
  });

  router.delete("/:id", async (req, res) => {
    const id = parseId(req.params.id);
    if (!id) {
      res.status(400).json({ error: "invalid_id" });
      return;
    }
    try {
      const roleIds = getRoleIds(req);
      if (!isAdminRole(roleIds)) {
        res.status(403).json({ error: "forbidden" });
        return;
      }
      const deleted = await deleteContact(id);
      if (!deleted) {
        res.status(404).json({ error: "not_found" });
        return;
      }
      await appendContactsAudit(req, {
        action: "delete",
        contact_id: id,
      });
      res.json({ ok: true });
    } catch (error) {
      await appendContactsAudit(req, {
        action: "delete",
        contact_id: id,
        result: "error",
        detail: String(error?.message || error),
      }).catch(() => {});
      res.status(500).json({ error: "contacts_delete_failed" });
    }
  });

  return router;
}
