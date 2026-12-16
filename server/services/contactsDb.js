import { randomUUID } from "node:crypto";
import { selectVisiblePage } from "../utils/contactPaging.mjs";
import { normalizeChannelMetadata } from "./contactsTransfer.js";
import { planContactImport } from "./contactsImportPlan.js";
import { configPool } from "../db/runtime.mjs";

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

function normalizeOptionValue(value) {
  return String(value ?? "").trim();
}

async function persistOptionsForPayload(client, payload) {
  const options=[["role_function",normalizeOptionValue(payload.role_function)],["organization",normalizeOptionValue(payload.organization)]].filter(([,value])=>value);
  if(options.length)await client.query(`INSERT INTO public.contact_field_options(field_name,value)
    SELECT field_name,value FROM unnest($1::text[],$2::text[]) AS x(field_name,value)
    ON CONFLICT(field_name,value) DO NOTHING`,[options.map(([field])=>field),options.map(([,value])=>value)]);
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
  const targetPool = configPool;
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
  const targetPool = configPool;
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
 * Sichtbarkeit mehrerer Kontakte für die Rollen eines Lesers in EINER Abfrage (keine N+1),
 * z. B. für Verantwortliche auf Einsatzboard-Kacheln.
 * @returns {Promise<Map<number,"full"|"none"|"missing">>}
 */
export async function contactVisibilityByIds(ids, { roleIds = [] } = {}) {
  const wanted = [...new Set((Array.isArray(ids) ? ids : []).filter((id) => Number.isSafeInteger(id) && id > 0))];
  const result = new Map(wanted.map((id) => [id, "missing"]));
  if (!wanted.length) return result;
  const { rows } = await configPool.query(
    "SELECT id, visible_roles FROM contacts WHERE id = ANY($1::bigint[])",
    [wanted]
  );
  for (const row of rows) result.set(Number(row.id), resolveVisibilityForRoles(mapContactRow(row), roleIds));
  return result;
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
  if(channels.length)await client.query(`INSERT INTO public.contact_channels
    (contact_id,type,value,label,priority,is_primary,availability,verified_at,verification_source)
    SELECT $1,type,value,label,priority,is_primary,COALESCE(availability,'unknown'),verified_at,verification_source
    FROM jsonb_to_recordset($2::jsonb) AS x(type text,value text,label text,priority integer,is_primary boolean,availability text,verified_at date,verification_source text)`,
    [contactId,JSON.stringify(channels)]);
}

async function auditContactMutation(client, action, actor, metadata) {
  await client.query(`INSERT INTO public.system_audit(actor_id,action,target_role,result,correlation_id,metadata)
    VALUES($1,$2,'config','completed',$3,$4::jsonb)`,
    [String(actor || "system"), `contacts.${action}`, randomUUID(), JSON.stringify(metadata)]);
}

export async function createContact(input, { creatorRoleIds = [], actor = "system" } = {}) {
  const targetPool = configPool;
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
  let discard = false;
  try {
    await client.query("BEGIN");
    const id = await insertContactRow(client, payload);
    await auditContactMutation(client, "create", actor, {contactId:id});
    await client.query("COMMIT");
    return id;
  } catch (error) {
    try { await client.query("ROLLBACK"); } catch { discard = true; }
    throw error;
  } finally {
    client.release(discard);
  }
}

export async function updateContact(id, input, { editorRoleIds = [], actor = "system" } = {}) {
  const targetPool = configPool;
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
  let discard = false;
  try {
    await client.query("BEGIN");
    const ok = await updateContactRow(client, id, payload);
    if (!ok) {
      await client.query("ROLLBACK");
      return false;
    }
    await auditContactMutation(client, "update", actor, {contactId:id});
    await client.query("COMMIT");
    return true;
  } catch (error) {
    try { await client.query("ROLLBACK"); } catch { discard = true; }
    throw error;
  } finally {
    client.release(discard);
  }
}

async function mutateContact(action, actor, id, sql, params, metadata = {}) {
  const client = await configPool.connect();
  let discard = false;
  try {
    await client.query("BEGIN");
    const result = await client.query(sql, params);
    if (result.rows.length) await auditContactMutation(client, action, actor, {contactId:id,...metadata});
    await client.query("COMMIT");
    return result.rows.length > 0;
  } catch (error) {
    try { await client.query("ROLLBACK"); } catch { discard = true; }
    throw error;
  } finally { client.release(discard); }
}
export function setContactActive(id, isActive, {actor = "system"} = {}) {
  return mutateContact("set_active",actor,id,
    "UPDATE contacts SET is_active = $2 WHERE id = $1 RETURNING id",[id,!!isActive],{isActive:!!isActive});
}
export function deleteContact(id, {actor = "system"} = {}) {
  return mutateContact("delete",actor,id,"DELETE FROM contacts WHERE id = $1 RETURNING id",[id]);
}

export async function listContactFieldOptions() {
  const targetPool = configPool;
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
export async function importContacts(records, { mode = "upsert", dryRun = false, actor = "system" } = {}) {
  const targetPool = configPool;
  const client = await targetPool.connect();
  let discard = false;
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
      const updatedIds = new Set();
      for (const op of operations) {
        if (op.action === "create") {
          createdIds.set(op.id, await insertContactRow(client, op.payload));
        } else if (op.action === "update") {
          const id = createdIds.get(op.id) ?? op.id;
          if (!(await updateContactRow(client, id, op.payload))) throw new Error("contact_disappeared");
          updatedIds.add(id);
        }
      }
      await auditContactMutation(client, "import", actor, {mode, createdIds:[...createdIds.values()], updatedIds:[...updatedIds], skipped:result.skipped, errors:result.errors.length});
    }
    await client.query("COMMIT");
    return result;
  } catch (error) {
    try { await client.query("ROLLBACK"); } catch { discard = true; }
    throw error;
  } finally { client.release(discard); }
}

