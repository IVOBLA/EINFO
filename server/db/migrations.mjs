import { readFile } from "node:fs/promises";
import { assertDatabaseRole } from "./registry.mjs";
import { seedConfigDefaults } from "./seedData.mjs";
import { DEFAULT_ETB_RULES } from "../utils/etbAutomation.mjs";

// Static descriptions are part of the version history; migrations are additive.
const descriptions = Object.freeze({
  core: "ETB and candidate tables",
  config: "Contacts, keywords and ETB rule defaults",
  geo: "PostGIS, hstore and confirmed web places",
});

export function migrationsForRole(role) {
  assertDatabaseRole(role);
  return [{
    version: 1,
    description: descriptions[role],
    async up(client) {
      const sql = await readFile(new URL(`./migrations/${role}-001.sql`, import.meta.url), "utf8");
      await client.query(sql);
      if (role === "config") {
        await client.query("INSERT INTO public.einfo_etb_rules(singleton,rules,updated_by) VALUES(true,$1::jsonb,'installer')", [JSON.stringify(DEFAULT_ETB_RULES)]);
        await seedConfigDefaults(client);
      }
    },
  }];
}
