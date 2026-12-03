import { assertDatabaseRole, databaseName } from "./registry.mjs";

// SQL identifiers cannot be parameters. Only accept installer-provided,
// PostgreSQL-safe fixed role names, never HTTP input.
function identifier(value) {
  if (typeof value !== "string" || !/^[a-z_][a-z0-9_]{0,62}$/.test(value)) {
    throw new Error("Ungültiger PostgreSQL-Rollenname");
  }
  return `"${value}"`;
}

const grants = {
  core: [
    ["SELECT, INSERT, UPDATE", "public.einfo_etb, public.einfo_etb_candidates"],
  ],
  config: [
    ["SELECT, INSERT, UPDATE, DELETE", "public.contacts, public.contact_channels, public.contact_field_options"],
    ["SELECT, INSERT, UPDATE", "public.einfo_chatbot_config, public.einfo_etb_rules"],
    ["SELECT, INSERT, UPDATE, DELETE", "public.unit_templates, public.incident_types, public.roles, public.role_app_permissions, public.group_locations"],
  ],
  geo: [
    ["SELECT, INSERT, UPDATE", "einfo_local.web_places"],
  ],
};

/** Grant only v1 runtime privileges. Must be called by the schema owner
 * after installation and on future upgrades. No ownership, role membership,
 * CREATE, TRUNCATE, schema DDL or marker write permission is granted.
 * Geo reference-table grants/import role are handled by their import pipeline.
 */
export async function grantRuntimePrivileges(client, { role, user, chatbot = false }) {
  assertDatabaseRole(role);
  if (chatbot && role === "core") throw new Error("Chatbot darf Core nicht direkt öffnen");
  const target = identifier(user);
  const db = identifier(databaseName(role));
  const pgRole = (await client.query(`SELECT current_database() AS database, r.rolcanlogin, r.rolsuper,
    r.rolcreatedb, r.rolcreaterole, r.rolreplication, r.rolbypassrls,
    EXISTS(SELECT 1 FROM pg_auth_members WHERE member=r.oid) AS has_membership,
    EXISTS(SELECT 1 FROM pg_database WHERE datdba=r.oid) AS owns_database
    FROM pg_roles r WHERE r.rolname=$1`, [user])).rows[0];
  if (pgRole?.database !== databaseName(role)) throw new Error("Falsches Schema-Installationsziel");
  if (!pgRole?.rolcanlogin || ["rolsuper", "rolcreatedb", "rolcreaterole", "rolreplication", "rolbypassrls", "has_membership", "owns_database"].some(k => pgRole[k] !== false)) {
    throw new Error("Runtime-Rolle besitzt unzulässige PostgreSQL-Privilegien");
  }
  await client.query(`REVOKE CREATE ON SCHEMA public FROM PUBLIC;
    REVOKE CONNECT, TEMPORARY ON DATABASE ${db} FROM PUBLIC;
    GRANT CONNECT ON DATABASE ${db} TO ${target};
    GRANT USAGE ON SCHEMA public, einfo_meta TO ${target};
    GRANT SELECT ON einfo_meta.database_identity TO ${target}`);
  if (role === "geo") {
    await client.query(`GRANT USAGE ON SCHEMA einfo, einfo_local TO ${target};
      GRANT SELECT ON ALL TABLES IN SCHEMA einfo TO ${target};
      GRANT USAGE, SELECT ON SEQUENCE einfo_local.web_places_id_seq TO ${target}`);
  } else if (role === "config" && !chatbot) {
    await client.query(`GRANT USAGE, SELECT ON SEQUENCE public.contacts_id_seq,
      public.contact_channels_id_seq, public.contact_field_options_id_seq TO ${target}`);
  }
  if (chatbot && role === "config") {
    await client.query(`GRANT SELECT ON TABLE public.einfo_chatbot_config TO ${target}`);
    return;
  }
  for (const [privileges, tables] of grants[role]) {
    await client.query(`GRANT ${privileges} ON TABLE ${tables} TO ${target}`);
  }
}
