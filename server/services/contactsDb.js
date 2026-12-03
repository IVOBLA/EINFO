import { selectVisiblePage } from "../utils/contactPaging.mjs";
import pg from "pg";
import { normalizeChannelMetadata } from "./contactsTransfer.js";
import { planContactImport } from "./contactsImportPlan.js";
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
      ...normalizeChannelMetadata(channel),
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
    // "Sichtbar für": leere Liste = für alle Rollen sichtbar
    visible_roles: Array.isArray(row.visible_roles) ? row.visible_roles : [],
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

// Shared app database pool, also closed by the PostgreSQL restore maintenance.
export async function withEinfoDbClient(fn) {
  const client = await (await getPool()).connect();
  try { return await fn(client); } finally { client.release(); }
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
  // Migration "Sichtbar für" (ersetzt unmaskierte/maskierte Rollen):
  // neue Spalte mit Default [] -> alle bestehenden Kontakte sind danach für alle sichtbar.
  // Die alten Spalten bleiben unverändert in der Tabelle (werden nicht mehr gelesen),
  // damit ein Rollback auf eine ältere Version ohne Datenverlust möglich ist.
  await targetPool.query(`
    ALTER TABLE contacts ADD COLUMN IF NOT EXISTS visible_roles JSONB NOT NULL DEFAULT '[]'::jsonb;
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
    ALTER TABLE contact_channels ADD COLUMN IF NOT EXISTS availability TEXT NOT NULL DEFAULT 'unknown';
    ALTER TABLE contact_channels ADD COLUMN IF NOT EXISTS verified_at DATE;
    ALTER TABLE contact_channels ADD COLUMN IF NOT EXISTS verification_source TEXT;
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
    CREATE INDEX IF NOT EXISTS idx_contacts_display_id ON contacts(display_name,id);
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

/**
 * Sichtbarkeit eines Kontakts für die Rollen des Benutzers.
 * - ADMIN sieht alles
 * - "Sichtbar für" leer -> für alle Rollen sichtbar (Standard)
 * - sonst nur für die gelisteten Rollen
 * Rückgabe: "full" (sichtbar + bearbeitbar) oder "none".
 */
export function resolveVisibilityForRoles(contact, roleIds) {
  const roles = new Set(normalizeRoleList(roleIds));
  if (roles.has("ADMIN")) return "full";
  const visibleFor = normalizeRoleList(contact?.visible_roles);
  if (!visibleFor.length) return "full";
  for (const role of visibleFor) {
    if (roles.has(role)) return "full";
  }
  return "none";
}

function applyVisibility(contact, roleIds) {
  const visibility = resolveVisibilityForRoles(contact, roleIds);
  if (visibility === "none") return null;
  return {
    ...contact,
    channels: Array.isArray(contact.channels) ? contact.channels : [],
    visibility,
  };
}

async function fetchChannelsByContactIds(client, contactIds) {
  if (!contactIds.length) return new Map();
  const { rows } = await client.query(
    `SELECT id, contact_id, type, value, label, priority, is_primary, availability,
            to_char(verified_at, 'YYYY-MM-DD') AS verified_at, verification_source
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
      ...normalizeChannelMetadata(row),
    });
    grouped.set(row.contact_id, current);
  }
  return grouped;
}

export async function listContacts({ q = "", activeOnly = false, roleIds = [], filterFunction = "", filterOrganization = "", limit = null, offset = 0 } = {}) {
  await ensureInitialized();
  const targetPool = await getPool();
  const query = `%${String(q ?? "").trim().toLowerCase()}%`;
  const funcFilter = String(filterFunction ?? "").trim().toLowerCase();
  const orgFilter = String(filterOrganization ?? "").trim().toLowerCase();
  const normalizedRoles = normalizeRoleList(roleIds);
  // SQL page for admins; restricted users are paged in bounded DB batches with the exact legacy JS visibility policy.
  const sqlPage = limit != null && normalizedRoles.includes("ADMIN");
  const params = [query, activeOnly === true, funcFilter || null, orgFilter || null, normalizedRoles];
  const sql = `SELECT id, display_name, role_function, organization, notes, is_active,
            visible_roles, created_at, updated_at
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
       AND (\'ADMIN\' = ANY($5::text[]) OR CASE
         WHEN jsonb_typeof(visible_roles) <> \'array\' THEN true
         WHEN visible_roles = \'[]\'::jsonb THEN true
         WHEN EXISTS (SELECT 1 FROM jsonb_array_elements(visible_roles) AS v(role)
                      WHERE jsonb_typeof(role) <> \'string\' OR (role #>> \'{}\') !~ \'^[A-Z0-9_-]+$\') THEN true
         ELSE visible_roles ?| $5::text[] END)
     ORDER BY display_name ASC, id ASC`;
  const isVisible = row => resolveVisibilityForRoles(mapContactRow(row), roleIds) !== "none";
  let page,channelsByContactId;
  const client=await targetPool.connect();
  try{
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    if(limit!=null&&!sqlPage){
      page=await selectVisiblePage(async(size,start)=>(await client.query(sql+" LIMIT $6 OFFSET $7",[...params,size,start])).rows,isVisible,{limit,offset});
    }else{
      const rows=(await client.query(sql+(sqlPage?" LIMIT $6 OFFSET $7":""),sqlPage?[...params,limit,offset]:params)).rows;
      page=rows.filter(isVisible);
    }
    channelsByContactId=await fetchChannelsByContactIds(client,page.map(row=>row.id));
    await client.query("COMMIT");
  }catch(e){await client.query("ROLLBACK").catch(()=>{});throw e;}
  finally{client.release();}
  const visibleContacts = [];
  for (const row of page) {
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
  const client=await targetPool.connect();
  try{
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const { rows } = await client.query(
      `SELECT id, display_name, role_function, organization, notes, is_active,
              visible_roles, created_at, updated_at
       FROM contacts
       WHERE id = $1`,
      [id]
    );
    if (!rows.length) {await client.query("COMMIT");return null;}
    const mapped = mapContactRow(rows[0]);
    if(resolveVisibilityForRoles(mapped,roleIds)==="none"){await client.query("COMMIT");return null;}
    const channelsByContactId = await fetchChannelsByContactIds(client, [mapped.id]);
    mapped.channels = channelsByContactId.get(mapped.id) || [];
    await client.query("COMMIT");
    return applyVisibility(mapped, roleIds);
  }catch(e){await client.query("ROLLBACK").catch(()=>{});throw e;}
  finally{client.release();}
}

/**
 * "Sichtbar für" aus der Eingabe ermitteln.
 * - leer -> für alle sichtbar
 * - eingeschränkt -> die Rollen des anlegenden/bearbeitenden Benutzers (außer ADMIN) werden
 *   ergänzt, damit er sich den Kontakt nicht selbst unsichtbar macht.
 */
export function resolveVisibleRolesInput(input, actorRoleIds = []) {
  const requested = normalizeRoleList(input?.visible_roles);
  if (!requested.length) return [];
  const actor = normalizeRoleList(actorRoleIds).filter((r) => r !== "ADMIN");
  return normalizeRoleList([...requested, ...actor]);
}

async function insertContactRow(client, payload) {
  const inserted = await client.query(
    `INSERT INTO contacts
     (display_name, role_function, organization, notes, is_active, visible_roles)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb)
     RETURNING id`,
    [
      payload.display_name,
      payload.role_function,
      payload.organization,
      payload.notes,
      payload.is_active,
      JSON.stringify(payload.visible_roles),
    ]
  );
  const id = inserted.rows[0].id;
  await persistOptionsForPayload(client, payload);
  await replaceChannels(client, id, payload.channels);
  return id;
}

async function updateContactRow(client, id, payload) {
  const updated = await client.query(
    `UPDATE contacts
     SET display_name = $2,
         role_function = $3,
         organization = $4,
         notes = $5,
         is_active = $6,
         visible_roles = $7::jsonb
     WHERE id = $1
     RETURNING id`,
    [
      id,
      payload.display_name,
      payload.role_function,
      payload.organization,
      payload.notes,
      payload.is_active,
      JSON.stringify(payload.visible_roles),
    ]
  );
  if (!updated.rows.length) return false;
  await persistOptionsForPayload(client, payload);
  await replaceChannels(client, id, payload.channels);
  return true;
}

async function replaceChannels(client, contactId, channels) {
  await client.query("DELETE FROM contact_channels WHERE contact_id = $1", [contactId]);
  for (const channel of channels) {
    await client.query(
      `INSERT INTO contact_channels (contact_id, type, value, label, priority, is_primary, availability, verified_at, verification_source)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::date, $9)`,
      [contactId, channel.type, channel.value, channel.label, channel.priority, channel.is_primary, channel.availability || "unknown", channel.verified_at || null, channel.verification_source || null]
    );
  }
}

export async function createContact(input, { creatorRoleIds = [] } = {}) {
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
    visible_roles: resolveVisibleRolesInput(input, creatorRoleIds),
    channels: normalizeChannelInput(input?.channels),
  };

  const client = await targetPool.connect();
  try {
    await client.query("BEGIN");
    const id = await insertContactRow(client, payload);
    await client.query("COMMIT");
    return id;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function updateContact(id, input, { editorRoleIds = [] } = {}) {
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
    visible_roles: resolveVisibleRolesInput(input, editorRoleIds),
    channels: normalizeChannelInput(input?.channels),
  };

  const client = await targetPool.connect();
  try {
    await client.query("BEGIN");
    const ok = await updateContactRow(client, id, payload);
    if (!ok) {
      await client.query("ROLLBACK");
      return false;
    }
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
    // Nur Werte, die noch von mindestens einem Kontakt verwendet werden – so verschwinden
    // alte Funktionen/Organisationen aus der Auswahl, nachdem sie umbenannt oder zusammengefasst wurden.
    `SELECT o.field_name, o.value
     FROM contact_field_options o
     WHERE o.field_name = ANY($1::text[])
       AND EXISTS (
         SELECT 1 FROM contacts c
         WHERE (o.field_name = 'role_function' AND TRIM(c.role_function) = o.value)
            OR (o.field_name = 'organization' AND TRIM(c.organization) = o.value)
       )
     ORDER BY o.field_name ASC, o.value ASC`,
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

/**
 * Alle für die Rollen sichtbaren Kontakte vollständig (inkl. inaktiver) für den Export.
 */
export async function exportContacts({ roleIds = [] } = {}) {
  return listContacts({ q: "", activeOnly: false, roleIds });
}

/** Ein gemeinsamer Abgleich für Vorschau und Import; Konflikte werden nicht automatisch verändert. */
export async function importContacts(records, { mode = "upsert", dryRun = false } = {}) {
  await ensureInitialized();
  const targetPool = await getPool();
  const client = await targetPool.connect();
  try {
    await client.query(dryRun ? "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY" : "BEGIN");
    if (!dryRun) await client.query("LOCK TABLE contacts, contact_channels IN SHARE ROW EXCLUSIVE MODE");
    const { rows } = await client.query(
      "SELECT id, display_name, role_function, organization, notes, is_active, visible_roles FROM contacts"
    );
    const channels = await fetchChannelsByContactIds(client, rows.map(row => row.id));
    const existing = rows.map(row => ({ ...row, channels: channels.get(row.id) || [] }));
    const normalized = records.map(rec => ({
      display_name: String(rec?.display_name ?? "").trim(),
      role_function: String(rec?.role_function ?? "").trim() || null,
      organization: String(rec?.organization ?? "").trim() || null,
      notes: String(rec?.notes ?? "").trim() || null,
      is_active: rec?.is_active !== false,
      visible_roles: normalizeRoleList(rec?.visible_roles),
      channels: normalizeChannelInput(rec?.channels),
    }));
    const { operations, ...result } = planContactImport(normalized, existing, { mode });
    if (!dryRun) {
      const createdIds = new Map();
      for (const op of operations) {
        if (op.action === "create") {
          createdIds.set(op.id, await insertContactRow(client, op.payload));
        } else if (op.action === "update") {
          const id = createdIds.get(op.id) ?? op.id;
          if (!(await updateContactRow(client, id, op.payload))) throw new Error("contact_disappeared");
        }
      }
    }
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally { client.release(); }
}

// Called only after the restore gate drained all HTTP/background operations.
export async function closeContactsDb() {
  const old = pool;
  pool = null; poolKey = ""; ensurePromise = null;
  if (old) await old.end();
}
