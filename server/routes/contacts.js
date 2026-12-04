import express from "express";
import path from "node:path";
import { appendCsvRow, resolveUserName } from "../auditLog.mjs";
import {contactJournal} from "../services/contactJournal.mjs";
import { DATA_ROOT } from "../utils/pdfPaths.mjs";
import {
  createContact,
  deleteContact,
  exportContacts,
  getContactById,
  importContacts,
  listContactFieldOptions,
  listContacts,
  setContactActive,
  updateContact,
} from "../services/contactsDb.js";
import { contactsToCsv, contactsToJson, parseContactsImport } from "../services/contactsTransfer.js";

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

async function writeContactsAudit(auditFile, req, payload) {
  const roles = getRoleIds(req);
  await appendCsvRow(
    auditFile,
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

function contactActor(req) { return String(req?.user?.id || req?.user?.username || resolveUserName(req) || "system"); }

function parseId(raw) {
  const id = Number(raw);
  return Number.isFinite(id) && id > 0 ? id : null;
}

function sendContactFailure(res, error, fallback) {
  if (error?.code === "EINFO_DATABASE_UNAVAILABLE") {
    return res.status(503).json({ error: "contacts_database_unavailable" });
  }
  return res.status(500).json({ error: fallback });
}

export default function createContactsRouter({ dataDir = DATA_ROOT, legacyFixture=false } = {}) {
  const router = express.Router();
  const appendContactsAudit = (req, payload) =>
    legacyFixture?writeContactsAudit(path.join(dataDir, "contacts_audit.csv"), req, payload):contactJournal.append({actor:contactActor(req),user:resolveUserName(req)||req.user?.username||"",roles:getRoleIds(req),...payload});

  router.get("/", async (req, res) => {
    const q = String(req.query?.q ?? "");
    const activeOnly = String(req.query?.activeOnly ?? "false").toLowerCase() === "true";
    const filterFunction = String(req.query?.filterFunction ?? "");
    const filterOrganization = String(req.query?.filterOrganization ?? "");
    const paged = req.query.limit != null;
    const limit = paged ? Number(req.query.limit) : null;
    const offset = Number(req.query.offset ?? 0);
    if ((paged && (!Number.isInteger(limit) || limit < 1 || limit > 200)) || !Number.isSafeInteger(offset) || offset < 0 || offset > 1000000) return res.status(400).json({ error: "invalid_pagination" });
    try {
      const contacts = await listContacts({
        q,
        activeOnly,
        roleIds: getRoleIds(req),
        filterFunction,
        filterOrganization,
        limit: paged ? limit + 1 : null,
        offset,
      });
      await appendContactsAudit(req, {
        action: "read_list",
        detail: `count=${contacts.length};activeOnly=${activeOnly};q=${q ? "set" : "empty"}`,
      });
      res.json(paged ? { items: contacts.slice(0, limit), hasMore: contacts.length > limit, limit, offset } : { items: contacts });
    } catch (error) {
      await appendContactsAudit(req, {
        action: "read_list",
        result: "error",
        detail: String(error?.message || error),
      }).catch(() => {});
      sendContactFailure(res, error, "contacts_list_failed");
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
      sendContactFailure(res, error, "contacts_options_failed");
    }
  });

  // Export: alle für den Benutzer sichtbaren Kontakte (auch inaktive) als CSV oder JSON
  router.get("/export", async (req, res) => {
    const format = String(req.query?.format ?? "csv").toLowerCase() === "json" ? "json" : "csv";
    try {
      const contacts = await exportContacts({ roleIds: getRoleIds(req) });
      const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, "");
      await appendContactsAudit(req, { action: "export", detail: `format=${format};count=${contacts.length}` });
      res.set("Cache-Control", "no-store");
      if (format === "json") {
        res.set("Content-Type", "application/json; charset=utf-8");
        res.set("Content-Disposition", `attachment; filename="einfo_kontakte_${stamp}.json"`);
        res.send(contactsToJson(contacts));
      } else {
        res.set("Content-Type", "text/csv; charset=utf-8");
        res.set("Content-Disposition", `attachment; filename="einfo_kontakte_${stamp}.csv"`);
        res.send(contactsToCsv(contacts));
      }
    } catch (error) {
      await appendContactsAudit(req, { action: "export", result: "error", detail: String(error?.message || error) }).catch(() => {});
      sendContactFailure(res, error, "contacts_export_failed");
    }
  });

  // Import (nur Admin): Body { content: "<Dateiinhalt>", fileName, format?: "csv"|"json", mode?: "upsert"|"skip", dryRun?: true }
  router.post("/import", async (req, res) => {
    const roleIds = getRoleIds(req);
    if (!isAdminRole(roleIds)) {
      res.status(403).json({ error: "forbidden" });
      return;
    }
    const content = typeof req.body?.content === "string" ? req.body.content : "";
    if (!content.trim()) {
      res.status(400).json({ error: "empty_file" });
      return;
    }
    const mode = String(req.body?.mode ?? "upsert") === "skip" ? "skip" : "upsert";
    try {
      const records = parseContactsImport(content, { fileName: req.body?.fileName, format: req.body?.format });
      if (req.body?.dryRun === true) {
        const plan = await importContacts(records, { mode, dryRun: true });
        res.json({ ok: true, dryRun: true, count: records.length, preview: records.slice(0, 5), ...plan });
        return;
      }
      const result = await importContacts(records, { mode, actor:contactActor(req) });
      await appendContactsAudit(req, {
        action: "import",
        detail: `mode=${mode};created=${result.created};updated=${result.updated};skipped=${result.skipped};errors=${result.errors.length}`,
      });
      res.json({ ok: true, count: records.length, ...result });
    } catch (error) {
      await appendContactsAudit(req, { action: "import", result: "error", detail: String(error?.message || error) }).catch(() => {});
      if (error?.code === "EINFO_DATABASE_UNAVAILABLE") return sendContactFailure(res, error, "contacts_import_failed");
      const status = Number(error?.status) || 500;
      res.status(status).json({ error: status === 500 ? "contacts_import_failed" : error.message });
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
      sendContactFailure(res, error, "contacts_detail_failed");
    }
  });

  router.post("/", async (req, res) => {
    try {
      const roleIds = getRoleIds(req);
      const id = await createContact(req.body || {}, { creatorRoleIds: roleIds, actor:contactActor(req) });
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
      sendContactFailure(res, error, "contacts_create_failed");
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
      const updated = await updateContact(id, req.body || {}, { editorRoleIds: roleIds, actor:contactActor(req) });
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
      sendContactFailure(res, error, "contacts_update_failed");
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
      const changed = await setContactActive(id, isActive, {actor:contactActor(req)});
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
      sendContactFailure(res, error, "contacts_set_active_failed");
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
      const deleted = await deleteContact(id, {actor:contactActor(req)});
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
      sendContactFailure(res, error, "contacts_delete_failed");
    }
  });

  return router;
}
