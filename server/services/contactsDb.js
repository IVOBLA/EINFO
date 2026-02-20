import pg from "pg";
import { initConfigStore, loadConfig } from "./postgisConfigStore.js";

const { Pool } = pg;

let pool = null;
let poolKey = "";
let ensurePromise = null;

function configToPoolKey(config) {
  return JSON.stringify({
    host: config.host || "",
    port: Number(config.port) || 5432,
    database: config.database || "",
    user: config.user || "",
    password: config.password || "",
    sslMode: config.sslMode || "disabled",
    statementTimeoutMs: Number(config.statementTimeoutMs) || 5000,
  });
}

function sslForMode(mode) {
  if (mode === "require") return { rejectUnauthorized: false };
  if (mode === "verify-full") return { rejectUnauthorized: true };
  return false;
}

function normalizeRoleList(values) {
  if (!Array.isArray(values)) return [];
  const out = [];
  const seen = new Set();
  for (const value of values) {
    const role = String(value ?? "").trim().toUpperCase();
    if (!role || seen.has(role)) continue;
    seen.add(role);
    out.push(role);
  }
  return out;
}

function normalizeChannelType(value) {
  const raw = String(value ?? "").trim().toLowerCase();
  if (raw === "phone" || raw === "telefon") return "phone";
  if (raw === "email" || raw === "mail" || raw === "e-mail") return "email";
  return raw;
}

function normalizeChannelInput(channels) {
  if (!Array.isArray(channels)) return [];
  const out = [];
  let priority = 1;
  for (const channel of channels) {
    if (!channel || typeof channel !== "object") continue;
    const type = normalizeChannelType(channel.type);
    const value = String(channel.value ?? "").trim();
    if (!type || !value) continue;
    const label = String(channel.label ?? "").trim();
    const channelPriority = Number(channel.priority);
    const isPrimary = channel.is_primary === true || channel.isPrimary === true;
    out.push({
      type,
      value,
      label: label || null,
      priority: Number.isFinite(channelPriority) ? channelPriority : priority,
      is_primary: isPrimary,
    });
    priority += 1;
  }
  return out;
}

function mapContactRow(row) {
  return {
    id: row.id,
    display_name: row.display_name,
    role_function: row.role_function,
    organization: row.organization,
    notes: row.notes,
    is_active: row.is_active,
    unmasked_roles: Array.isArray(row.unmasked_roles) ? row.unmasked_roles : [],
    masked_roles: Array.isArray(row.masked_roles) ? row.masked_roles : [],
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

async function getPool() {
  const config = await loadConfig();
  const key = configToPoolKey(config);
  if (pool && key === poolKey) {
    return pool;
  }
  if (pool) {
    pool.end().catch(() => {});
  }
  pool = new Pool({
    host: config.host || "127.0.0.1",
    port: Number(config.port) || 5432,
    database: config.database || undefined,
    user: config.user || undefined,
    password: config.password || undefined,
    ssl: sslForMode(config.sslMode),
    max: 4,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 5000,
    statement_timeout: Number(config.statementTimeoutMs) || 5000,
  });
  poolKey = key;
  return pool;
}

async function ensureSchema() {
  const targetPool = await getPool();
  await targetPool.query(`
    CREATE TABLE IF NOT EXISTS contacts (
      id BIGSERIAL PRIMARY KEY,
      display_name TEXT NOT NULL,
      role_function TEXT,
      organization TEXT,
      notes TEXT,
      is_active BOOLEAN NOT NULL DEFAULT TRUE,
      unmasked_roles JSONB NOT NULL DEFAULT '[]'::jsonb,
      masked_roles JSONB NOT NULL DEFAULT '[]'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
  await targetPool.query(`
    CREATE TABLE IF NOT EXISTS contact_channels (
      id BIGSERIAL PRIMARY KEY,
      contact_id BIGINT NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
      type TEXT NOT NULL,
      value TEXT NOT NULL,
      label TEXT,
      priority INTEGER NOT NULL DEFAULT 1,
      is_primary BOOLEAN NOT NULL DEFAULT FALSE
    );
  `);
  await targetPool.query(`
    CREATE TABLE IF NOT EXISTS contact_field_options (
      id BIGSERIAL PRIMARY KEY,
      field_name TEXT NOT NULL,
      value TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (field_name, value)
    );
  `);
  await targetPool.query(`
    INSERT INTO contact_field_options (field_name, value)
    SELECT 'role_function', TRIM(role_function)
    FROM contacts
    WHERE COALESCE(TRIM(role_function), '') <> ''
    ON CONFLICT (field_name, value) DO NOTHING;
  `);
  await targetPool.query(`
    INSERT INTO contact_field_options (field_name, value)
    SELECT 'organization', TRIM(organization)
    FROM contacts
    WHERE COALESCE(TRIM(organization), '') <> ''
    ON CONFLICT (field_name, value) DO NOTHING;
  `);
  await targetPool.query(`
    CREATE INDEX IF NOT EXISTS idx_contacts_active ON contacts(is_active);
  `);
  await targetPool.query(`
    CREATE INDEX IF NOT EXISTS idx_contact_channels_contact_id ON contact_channels(contact_id);
  `);
  await targetPool.query(`
    CREATE INDEX IF NOT EXISTS idx_contact_field_options_field_name ON contact_field_options(field_name);
  `);
  await targetPool.query(`
    CREATE OR REPLACE FUNCTION set_contacts_updated_at()
    RETURNS TRIGGER AS $$
    BEGIN
      NEW.updated_at = NOW();
      RETURN NEW;
    END;
    $$ LANGUAGE plpgsql;
  `);
  await targetPool.query(`
    DROP TRIGGER IF EXISTS trg_contacts_updated_at ON contacts;
  `);
  await targetPool.query(`
    CREATE TRIGGER trg_contacts_updated_at
    BEFORE UPDATE ON contacts
    FOR EACH ROW
    EXECUTE FUNCTION set_contacts_updated_at();
  `);
}

function normalizeOptionValue(value) {
  return String(value ?? "").trim();
}

async function upsertContactFieldOption(client, fieldName, value) {
  const normalizedFieldName = String(fieldName ?? "").trim().toLowerCase();
  const normalizedValue = normalizeOptionValue(value);
  if (!normalizedFieldName || !normalizedValue) return;
  await client.query(
    `INSERT INTO contact_field_options (field_name, value)
     VALUES ($1, $2)
     ON CONFLICT (field_name, value) DO NOTHING`,
    [normalizedFieldName, normalizedValue]
  );
}

async function persistOptionsForPayload(client, payload) {
  await upsertContactFieldOption(client, "role_function", payload.role_function);
  await upsertContactFieldOption(client, "organization", payload.organization);
}

async function ensureInitialized() {
  if (!ensurePromise) {
    ensurePromise = ensureSchema().catch((err) => {
      ensurePromise = null;
      throw err;
    });
  }
  return ensurePromise;
}

export function initContactsDb(dataDir) {
  initConfigStore(dataDir);
}

export function resolveVisibilityForRoles(contact, roleIds) {
  const roles = new Set(normalizeRoleList(roleIds));
  if (roles.has("ADMIN")) return "full";
  const unmasked = normalizeRoleList(contact?.unmasked_roles);
  const masked = normalizeRoleList(contact?.masked_roles);
  for (const role of unmasked) {
    if (roles.has(role)) return "full";
  }
  for (const role of masked) {
    if (roles.has(role)) return "masked";
  }
  return "none";
}

export function maskChannelValue(type, value) {
  const input = String(value ?? "").trim();
  if (!input) return "";
  const normalizedType = normalizeChannelType(type);
  if (normalizedType === "email") {
    const [localRaw, domainRaw] = input.split("@");
    if (!localRaw || !domainRaw) return "***";
    const local = localRaw.trim();
    const domain = domainRaw.trim();
    const localMasked = local.length <= 2
      ? `${local.charAt(0)}***`
      : `${local.slice(0, 2)}***`;
    return `${localMasked}@${domain}`;
  }
  if (normalizedType === "phone") {
    const digits = input.replace(/\D/g, "");
    if (!digits) return "***";
    const suffix = digits.slice(-2);
    return `***${suffix}`;
  }
  return "***";
}

function applyVisibility(contact, roleIds) {
  const visibility = resolveVisibilityForRoles(contact, roleIds);
  if (visibility === "none") return null;
  const channels = Array.isArray(contact.channels) ? contact.channels : [];
  const visibleChannels = channels.map((channel) => {
    if (visibility === "full") return channel;
    return {
      ...channel,
      value: maskChannelValue(channel.type, channel.value),
      masked: true,
    };
  });
  return {
    ...contact,
    channels: visibleChannels,
    visibility,
  };
}

async function fetchChannelsByContactIds(client, contactIds) {
  if (!contactIds.length) return new Map();
  const { rows } = await client.query(
    `SELECT id, contact_id, type, value, label, priority, is_primary
     FROM contact_channels
     WHERE contact_id = ANY($1::bigint[])
     ORDER BY contact_id ASC, is_primary DESC, priority ASC, id ASC`,
    [contactIds]
  );
  const grouped = new Map();
  for (const row of rows) {
    const current = grouped.get(row.contact_id) || [];
    current.push({
      id: row.id,
      contact_id: row.contact_id,
      type: row.type,
      value: row.value,
      label: row.label,
      priority: row.priority,
      is_primary: row.is_primary,
    });
    grouped.set(row.contact_id, current);
  }
  return grouped;
}

export async function listContacts({ q = "", activeOnly = false, roleIds = [], filterFunction = "", filterOrganization = "" } = {}) {
  await ensureInitialized();
  const targetPool = await getPool();
  const query = `%${String(q ?? "").trim().toLowerCase()}%`;
  const funcFilter = String(filterFunction ?? "").trim().toLowerCase();
  const orgFilter = String(filterOrganization ?? "").trim().toLowerCase();
  const params = [query, activeOnly === true, funcFilter || null, orgFilter || null];
  const { rows } = await targetPool.query(
    `SELECT id, display_name, role_function, organization, notes, is_active,
            unmasked_roles, masked_roles, created_at, updated_at
     FROM contacts
     WHERE ($2::boolean = false OR is_active = true)
       AND (
         $1 = '%%'
         OR LOWER(display_name) LIKE $1
         OR LOWER(COALESCE(role_function, '')) LIKE $1
         OR LOWER(COALESCE(organization, '')) LIKE $1
         OR LOWER(COALESCE(notes, '')) LIKE $1
       )
       AND ($3::text IS NULL OR LOWER(COALESCE(role_function, '')) = $3)
       AND ($4::text IS NULL OR LOWER(COALESCE(organization, '')) = $4)
     ORDER BY display_name ASC, id ASC`,
    params
  );
  const contactIds = rows.map((row) => row.id);
  const channelsByContactId = await fetchChannelsByContactIds(targetPool, contactIds);
  const visibleContacts = [];
  for (const row of rows) {
    const mapped = mapContactRow(row);
    mapped.channels = channelsByContactId.get(mapped.id) || [];
    const visible = applyVisibility(mapped, roleIds);
    if (!visible) continue;
    visibleContacts.push(visible);
  }
  return visibleContacts;
}

export async function getContactById(id, { roleIds = [] } = {}) {
  await ensureInitialized();
  const targetPool = await getPool();
  const { rows } = await targetPool.query(
    `SELECT id, display_name, role_function, organization, notes, is_active,
            unmasked_roles, masked_roles, created_at, updated_at
     FROM contacts
     WHERE id = $1`,
    [id]
  );
  if (!rows.length) return null;
  const mapped = mapContactRow(rows[0]);
  const channelsByContactId = await fetchChannelsByContactIds(targetPool, [mapped.id]);
  mapped.channels = channelsByContactId.get(mapped.id) || [];
  return applyVisibility(mapped, roleIds);
}

async function replaceChannels(client, contactId, channels) {
  await client.query("DELETE FROM contact_channels WHERE contact_id = $1", [contactId]);
  for (const channel of channels) {
    await client.query(
      `INSERT INTO contact_channels (contact_id, type, value, label, priority, is_primary)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [contactId, channel.type, channel.value, channel.label, channel.priority, channel.is_primary]
    );
  }
}

export async function createContact(input, { creatorRoleIds = [] } = {}) {
  await ensureInitialized();
  const targetPool = await getPool();
  const displayName = String(input?.display_name ?? "").trim();
  if (!displayName) throw new Error("display_name_required");

  const creatorRoles = normalizeRoleList(creatorRoleIds);
  const requestedUnmaskedRoles = Array.isArray(input?.unmasked_roles) ? input.unmasked_roles : [];
  const payload = {
    display_name: displayName,
    role_function: String(input?.role_function ?? "").trim() || null,
    organization: String(input?.organization ?? "").trim() || null,
    notes: String(input?.notes ?? "").trim() || null,
    is_active: input?.is_active !== false,
    unmasked_roles: normalizeRoleList([...requestedUnmaskedRoles, ...creatorRoles]),
    masked_roles: normalizeRoleList(input?.masked_roles),
    channels: normalizeChannelInput(input?.channels),
  };

  const client = await targetPool.connect();
  try {
    await client.query("BEGIN");
    const inserted = await client.query(
      `INSERT INTO contacts
       (display_name, role_function, organization, notes, is_active, unmasked_roles, masked_roles)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb)
       RETURNING id`,
      [
        payload.display_name,
        payload.role_function,
        payload.organization,
        payload.notes,
        payload.is_active,
        JSON.stringify(payload.unmasked_roles),
        JSON.stringify(payload.masked_roles),
      ]
    );
    const id = inserted.rows[0].id;
    await persistOptionsForPayload(client, payload);
    await replaceChannels(client, id, payload.channels);
    await client.query("COMMIT");
    return id;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function updateContact(id, input) {
  await ensureInitialized();
  const targetPool = await getPool();
  const displayName = String(input?.display_name ?? "").trim();
  if (!displayName) throw new Error("display_name_required");

  const payload = {
    display_name: displayName,
    role_function: String(input?.role_function ?? "").trim() || null,
    organization: String(input?.organization ?? "").trim() || null,
    notes: String(input?.notes ?? "").trim() || null,
    is_active: input?.is_active !== false,
    unmasked_roles: normalizeRoleList(input?.unmasked_roles),
    masked_roles: normalizeRoleList(input?.masked_roles),
    channels: normalizeChannelInput(input?.channels),
  };

  const client = await targetPool.connect();
  try {
    await client.query("BEGIN");
    const updated = await client.query(
      `UPDATE contacts
       SET display_name = $2,
           role_function = $3,
           organization = $4,
           notes = $5,
           is_active = $6,
           unmasked_roles = $7::jsonb,
           masked_roles = $8::jsonb
       WHERE id = $1
       RETURNING id`,
      [
        id,
        payload.display_name,
        payload.role_function,
        payload.organization,
        payload.notes,
        payload.is_active,
        JSON.stringify(payload.unmasked_roles),
        JSON.stringify(payload.masked_roles),
      ]
    );
    if (!updated.rows.length) {
      await client.query("ROLLBACK");
      return false;
    }
    await persistOptionsForPayload(client, payload);
    await replaceChannels(client, id, payload.channels);
    await client.query("COMMIT");
    return true;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function setContactActive(id, isActive) {
  await ensureInitialized();
  const targetPool = await getPool();
  const result = await targetPool.query(
    `UPDATE contacts SET is_active = $2 WHERE id = $1 RETURNING id`,
    [id, !!isActive]
  );
  return result.rows.length > 0;
}

export async function deleteContact(id) {
  await ensureInitialized();
  const targetPool = await getPool();
  const result = await targetPool.query("DELETE FROM contacts WHERE id = $1 RETURNING id", [id]);
  return result.rows.length > 0;
}

export async function listContactFieldOptions() {
  await ensureInitialized();
  const targetPool = await getPool();
  const { rows } = await targetPool.query(
    `SELECT field_name, value
     FROM contact_field_options
     WHERE field_name = ANY($1::text[])
     ORDER BY field_name ASC, value ASC`,
    [["role_function", "organization"]]
  );
  const out = {
    role_function: [],
    organization: [],
  };
  for (const row of rows) {
    if (!out[row.field_name]) continue;
    out[row.field_name].push(row.value);
  }
  return out;
}
