import {protectedTables} from "./maintenanceTables.mjs";
import {createHash} from "node:crypto";
import { readFile } from "node:fs/promises";
import { DATABASE_SCHEMA_VERSIONS, assertDatabaseRole } from "./registry.mjs";
import { seedConfigDefaults } from "./seedData.mjs";
import { DEFAULT_ETB_RULES } from "../utils/etbAutomation.mjs";

// Static descriptions are part of the version history; migrations are additive.
const descriptions = Object.freeze({
  core: "ETB and candidate tables",
  config: "Contacts, keywords and ETB rule defaults",
  geo: "PostGIS, hstore and confirmed web places",
});

// MD5 of the template texts (jsonb) delivered before config schema 50.
const DELIVERED_SCENARIOS={
  hochwasser_basic:["13e7296c20a3a5786cc6e1b42b649a11"],
  hochwasser_feldkirchen:["045e3e54f54a33d58ca5873109f19914"],
  sturm_bezirk:["ec6ddc1bc2423632e2fa01f992e37996"],
  winter_extremschneefall:["cdf3f9cc12383865c5f552657b1f31fc"]
};
export function migrationsForRole(role) {
  assertDatabaseRole(role);
  const migrations = [{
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
  if (role === "core") migrations.push({
    version: 2,
    description: "Operational scenario and protocol persistence",
    async up(client) {
      await client.query(await readFile(new URL("./migrations/core-002.sql", import.meta.url), "utf8"));
    },
  });
  if (role === "core") migrations.push({
    version: 3,
    description: "Scenario-scoped availability and position history",
    async up(client) {
      await client.query(await readFile(new URL("./migrations/core-003.sql", import.meta.url), "utf8"));
    },
  });
  if (role === "core") migrations.push({
    version: 4,
    description: "Initial setup archive receipts",
    async up(client) {
      await client.query(await readFile(new URL("./migrations/core-004.sql", import.meta.url), "utf8"));
    },
  });
  if (role === "core") migrations.push({
    version: 5,
    description: "Revision-specific protocol print outcomes",
    async up(client) {
      await client.query(await readFile(new URL("./migrations/core-005.sql", import.meta.url), "utf8"));
    },
  });
  if(role==="core") migrations.push({
    version:6,
    description:"Atomic archive-and-start receipts",
    async up(client){await client.query(await readFile(new URL("./migrations/core-006.sql",import.meta.url),"utf8"));},
  });
  if(role==="core") migrations.push({
    version:7, description:"Durable reservation of all archived workspace identifiers",
    async up(client){await client.query(await readFile(new URL("./migrations/core-007.sql",import.meta.url),"utf8"));},
  });
  if(role==="core") migrations.push({
    version:8, description:"Logical incident archive and board reset",
    async up(client){await client.query(await readFile(new URL("./migrations/core-008.sql",import.meta.url),"utf8"));},
  });
  if(role==="core") migrations.push({
    version:9, description:"Persistent role task board ordering",
    async up(client){await client.query(await readFile(new URL("./migrations/core-009.sql",import.meta.url),"utf8"));},
  });
  if(role==="core") migrations.push({
    version:10, description:"Protocol print pages and recipient audit",
    async up(client){await client.query(await readFile(new URL("./migrations/core-010.sql",import.meta.url),"utf8"));},
  });
  if(role==="core") migrations.push({
    version:11, description:"Board status duration, display origin and immutable unit labels",
    async up(client){await client.query(await readFile(new URL("./migrations/core-011.sql",import.meta.url),"utf8"));},
  });
  if(role==="core") migrations.push({
    version:12, description:"Indexed recent protocol intake duplicate lookup",
    async up(client){await client.query(await readFile(new URL("./migrations/core-012.sql",import.meta.url),"utf8"));},
  });
  if(role==="core") migrations.push({
    version:13, description:"Scoped extra units and retired split vehicles",
    async up(client){await client.query(await readFile(new URL("./migrations/core-013.sql",import.meta.url),"utf8"));},
  });
  if(role==="core") migrations.push({
    version:14, description:"Scoped protocol edit leases",
    async up(client){await client.query(await readFile(new URL("./migrations/core-014.sql",import.meta.url),"utf8"));},
  });
  if(role==="core") migrations.push({
    version:15, description:"Restricted archive and initial setup transaction boundary",
    async up(client){await client.query(await readFile(new URL("./migrations/core-015.sql",import.meta.url),"utf8"));},
  });
  if(role==="core") migrations.push({
    version:16, description:"Scoped automatic and line-print delivery receipts",
    async up(client){await client.query(await readFile(new URL("./migrations/core-016.sql",import.meta.url),"utf8"));},
  });
  if(role==="core") migrations.push({
    version:17, description:"Safe retirement of removed Config unit templates",
    async up(client){await client.query(await readFile(new URL("./migrations/core-017.sql",import.meta.url),"utf8"));},
  });
  if(role==="core") migrations.push({
    version:18, description:"Durable idempotent manual archive receipts",
    async up(client){await client.query(await readFile(new URL("./migrations/core-018.sql",import.meta.url),"utf8"));},
  });
  if(role==="core") migrations.push({
    version:19, description:"Board reset like a fresh installation",
    async up(client){await client.query(await readFile(new URL("./migrations/core-019.sql",import.meta.url),"utf8"));},
  });
  if(role==="core") migrations.push({
    version:20, description:"Immutable linkage for confirmed regional ETB observations",
    async up(client){await client.query(await readFile(new URL("./migrations/core-020.sql",import.meta.url),"utf8"));},
  });
  if(role==="core") migrations.push({
    version:21, description:"Operational mail messages and payloads",
    async up(client){await client.query(await readFile(new URL("./migrations/core-021.sql",import.meta.url),"utf8"));},
  });
  if(role==="core") migrations.push({
    version:22, description:"Audit mailbox message deletion",
    async up(client){await client.query(await readFile(new URL("./migrations/core-022.sql",import.meta.url),"utf8"));},
  });
  if(role==="core") migrations.push({
    version:23, description:"Auditable staff-independent demonstration mode",
    async up(client){await client.query(await readFile(new URL("./migrations/core-023.sql",import.meta.url),"utf8"));},
  });
  if(role==="core") migrations.push({
    version:24, description:"Persistent per-user weather warning receipts",
    async up(client){await client.query(await readFile(new URL("./migrations/core-024.sql",import.meta.url),"utf8"));},
  });
  if(role==="core") migrations.push({
    version:25, description:"Durable and idempotent AI command confirmations",
    async up(client){await client.query(await readFile(new URL("./migrations/core-025.sql",import.meta.url),"utf8"));},
  });
  if(role==="core") migrations.push({
    version:26, description:"Scoped curated AI knowledge and history",
    async up(client){await client.query(await readFile(new URL("./migrations/core-026.sql",import.meta.url),"utf8"));},
  });
  if(role==="core") migrations.push({
    version:27, description:"Durable contextual AI suggestion feedback",
    async up(client){await client.query(await readFile(new URL("./migrations/core-027.sql",import.meta.url),"utf8"));},
  });
  if (role === "config") migrations.push({
    version: 2,
    description: "Map start view defaults",
    async up(client) {
      await client.query(await readFile(new URL("./migrations/config-002.sql", import.meta.url), "utf8"));
    },
  });
  if (role === "config") migrations.push({
    version: 3,
    description: "Protocol print copy defaults",
    async up(client) {
      await client.query(await readFile(new URL("./migrations/config-003.sql", import.meta.url), "utf8"));
    },
  });
  if (role === "config") migrations.push({
    version: 4,
    description: "Asset proxy defaults",
    async up(client) {
      await client.query(await readFile(new URL("./migrations/config-004.sql", import.meta.url), "utf8"));
    },
  });
  if (role === "config") migrations.push({
    version: 5,
    description: "Explicit denied role permissions",
    async up(client) {
      await client.query(await readFile(new URL("./migrations/config-005.sql", import.meta.url), "utf8"));
    },
  });
  if (role === "config") migrations.push({
    version: 6,
    description: "Geo console options and restricted chatbot projection",
    async up(client) {
      await client.query(await readFile(new URL("./migrations/config-006.sql", import.meta.url), "utf8"));
    },
  });
  if (role === "config") migrations.push({
    version: 7,
    description: "Restricted chatbot analysis configuration",
    async up(client) {
      await client.query(await readFile(new URL("./migrations/config-007.sql", import.meta.url), "utf8"));
    },
  });
  if (role === "config") migrations.push({
    version: 8,
    description: "Neutral SMTP settings with independent encrypted secrets",
    async up(client) {
      await client.query(await readFile(new URL("./migrations/config-008.sql", import.meta.url), "utf8"));
    },
  });
  if(role==="config") migrations.push({
    version:9,
    description:"Installer web-search seed and narrow chatbot projection",
    async up(client){
      const seed=JSON.parse(await readFile(new URL("./seeds/web-search.json",import.meta.url),"utf8"));
      await client.query("INSERT INTO public.module_defaults(module,settings) VALUES('webSearch',$1::jsonb)",[JSON.stringify(seed)]);
      await client.query("INSERT INTO einfo_meta.seed_manifest(source,target,seed_version,row_count,sha256) VALUES($1,'module_defaults',1,1,$2)",
        ["server/db/seeds/web-search.json",createHash("sha256").update(JSON.stringify([seed])).digest("hex")]);
      await client.query(await readFile(new URL("./migrations/config-009.sql",import.meta.url),"utf8"));
    },
  });
  if(role==="config") migrations.push({
    version:10,
    description:"Database backup schedule defaults, independent execution receipts",
    async up(client){
      await client.query(await readFile(new URL("./migrations/config-010.sql",import.meta.url),"utf8"));
    },
  });
  if(role==="config") migrations.push({
    version:11,
    description:"Master metadata and ordered identity/session lifecycle",
    async up(client){await client.query(await readFile(new URL("./migrations/config-011.sql",import.meta.url),"utf8"));},
  });
  if(role==="config") migrations.push({
    version:12, description:"File backup policy and transfer destination defaults",
    async up(client){await client.query(await readFile(new URL("./migrations/config-012.sql",import.meta.url),"utf8"));},
  });
  if(role==="config") migrations.push({
    version:13, description:"Text input assistance configuration",
    async up(client){await client.query(await readFile(new URL("./migrations/config-013.sql",import.meta.url),"utf8"));},
  });
  if(role==="config") migrations.push({
    version:14, description:"Speech assistance and role permission defaults",
    async up(client){await client.query(await readFile(new URL("./migrations/config-014.sql",import.meta.url),"utf8"));},
  });
  if(role==="config") migrations.push({
    version:15, description:"Pegel configuration and restricted AI policy",
    async up(client){
      const seed=JSON.parse(await readFile(new URL("./seeds/pegel.defaults.json",import.meta.url),"utf8"));
      await client.query("INSERT INTO public.module_defaults(module,settings) VALUES('pegel',$1::jsonb)",[JSON.stringify(seed)]);
      await client.query("INSERT INTO einfo_meta.seed_manifest(source,target,seed_version,row_count,sha256) VALUES($1,'module_defaults',1,1,$2)",
        ["server/db/seeds/pegel.defaults.json",createHash("sha256").update(JSON.stringify([seed])).digest("hex")]);
      await client.query(await readFile(new URL("./migrations/config-015.sql",import.meta.url),"utf8"));
    },
  });
  if(role==="config") migrations.push({
    version:16, description:"Weather configuration and restricted AI policy",
    async up(client){
      const seed=JSON.parse(await readFile(new URL("./seeds/weather.defaults.json",import.meta.url),"utf8"));
      await client.query("INSERT INTO public.module_defaults(module,settings) VALUES('weather',$1::jsonb)",[JSON.stringify(seed)]);
      await client.query("INSERT INTO einfo_meta.seed_manifest(source,target,seed_version,row_count,sha256) VALUES($1,'module_defaults',1,1,$2)",
        ["server/db/seeds/weather.defaults.json",createHash("sha256").update(JSON.stringify([seed])).digest("hex")]);
      await client.query(await readFile(new URL("./migrations/config-016.sql",import.meta.url),"utf8"));
    },
  });
  if(role==="config") migrations.push({
    version:17, description:"Exercise scenario templates and chatbot read projection",
    async up(client){
      await client.query(await readFile(new URL("./migrations/config-017.sql",import.meta.url),"utf8"));
      for(const name of ["hochwasser_basic","hochwasser_feldkirchen","sturm_bezirk","winter_extremschneefall"]){
        const seed=JSON.parse(await readFile(new URL("./seeds/scenarios/"+name+".json",import.meta.url),"utf8"));
        if(seed.id!==name||typeof seed.title!=="string"||!seed.title)throw Error("Invalid scenario seed");
        await client.query("INSERT INTO public.scenario_templates(title,exercise,template) VALUES($1,true,$2::jsonb)",[seed.title,JSON.stringify(seed)]);
        await client.query("INSERT INTO einfo_meta.seed_manifest(source,target,seed_version,row_count,sha256) VALUES($1,'scenario_templates',1,1,$2)",
          ["server/db/seeds/scenarios/"+name+".json",createHash("sha256").update(JSON.stringify([seed])).digest("hex")]);
      }
    },
  });
  if(role==="config") migrations.push({
    version:18, description:"Task-based LLM settings and read-only chatbot projection",
    async up(client){
      const seed=JSON.parse(await readFile(new URL("./seeds/task-config.json",import.meta.url),"utf8"));
      await client.query("INSERT INTO public.module_defaults(module,settings) VALUES('llmTasks',$1::jsonb)",[JSON.stringify(seed)]);
      await client.query("INSERT INTO einfo_meta.seed_manifest(source,target,seed_version,row_count,sha256) VALUES($1,'module_defaults',1,1,$2)",
        ["server/db/seeds/task-config.json",createHash("sha256").update(JSON.stringify([seed])).digest("hex")]);
      await client.query(await readFile(new URL("./migrations/config-018.sql",import.meta.url),"utf8"));
    },
  });
  if(role==="config") migrations.push({
    version:19, description:"Editable prompt templates in Config",
    async up(client){
      const seed=JSON.parse(await readFile(new URL("./seeds/prompt-templates.json",import.meta.url),"utf8"));
      await client.query("INSERT INTO public.module_defaults(module,settings) VALUES('promptTemplates',$1::jsonb)",[JSON.stringify(seed)]);
      await client.query("INSERT INTO einfo_meta.seed_manifest(source,target,seed_version,row_count,sha256) VALUES($1,'module_defaults',1,1,$2)",
        ["server/db/seeds/prompt-templates.json",createHash("sha256").update(JSON.stringify([seed])).digest("hex")]);
      await client.query(await readFile(new URL("./migrations/config-019.sql",import.meta.url),"utf8"));
    },
  });
  if(role==="config") migrations.push({
    version:20, description:"Experimental scenario pack data and simulation parameters", // seit Version 49 entfernt, Vorgaben daher ohne Seed
    async up(client){
      await client.query(await readFile(new URL("./migrations/config-020.sql",import.meta.url),"utf8"));
    },
  });
  if(role==="config") migrations.push({
    version:21, description:"Role mailboxes and durable SQL mail messages",
    async up(client){await client.query(await readFile(new URL("./migrations/config-021.sql",import.meta.url),"utf8"));},
  });
  if(role==="config") migrations.push({
    version:22, description:"Administrator-controlled session policy",
    async up(client){await client.query(await readFile(new URL("./migrations/config-022.sql",import.meta.url),"utf8"));},
  });
  if(role==="config") migrations.push({
    version:23, description:"Text expansion dictionary configuration",
    async up(client){await client.query(await readFile(new URL("./migrations/config-023.sql",import.meta.url),"utf8"));},
  });
  if(role==="config") migrations.push({
    version:24, description:"Central file metadata and immutable payload references",
    async up(client){await client.query(await readFile(new URL("./migrations/config-024.sql",import.meta.url),"utf8"));},
  });
  if(role==="config") migrations.push({
    version:25, description:"Automatic inbox policy and processed-message cursor",
    async up(client){await client.query(await readFile(new URL("./migrations/config-025.sql",import.meta.url),"utf8"));},
  });
  if(role==="config") migrations.push({
    version:26, description:"Operational policy configuration",
    async up(client){await client.query(await readFile(new URL("./migrations/config-026.sql",import.meta.url),"utf8"));},
  });
  if(role==="config") migrations.push({
    version:27, description:"Read-only chatbot vehicle catalog",
    async up(client){await client.query(await readFile(new URL("./migrations/config-027.sql",import.meta.url),"utf8"));},
  });
  if(role==="config") migrations.push({
    version:28, description:"Transactional Config request cache invalidation and learned filters",
    async up(client){await client.query(await readFile(new URL("./migrations/config-028.sql",import.meta.url),"utf8"));},
  });
  if(role==="config") migrations.push({
    version:29, description:"Administrator-controlled chatbot context and RAG defaults",
    async up(client){await client.query(await readFile(new URL("./migrations/config-029.sql",import.meta.url),"utf8"));},
  });
  if(role==="config") migrations.push({
    version:30, description:"Durable mail acquisition workspace and disposition",
    async up(client){await client.query(await readFile(new URL("./migrations/config-030.sql",import.meta.url),"utf8"));},
  });
  if(role==="config") migrations.push({
    version:31, description:"Passive display roles without client idle logout",
    async up(client){await client.query(await readFile(new URL("./migrations/config-031.sql",import.meta.url),"utf8"));},
  });
  if(role==="config") migrations.push({
    version:32, description:"Rule configuration for regional ETB proposals",
    async up(client){await client.query(await readFile(new URL("./migrations/config-032.sql",import.meta.url),"utf8"));},
  });
  if(role==="config") migrations.push({
    version:33, description:"Keep mail configuration only",
    async up(client){await client.query(await readFile(new URL("./migrations/config-033.sql",import.meta.url),"utf8"));},
  });
  if(role==="config") migrations.push({
    version:34, description:"Restore the default mail relevance threshold",
    async up(client){await client.query(await readFile(new URL("./migrations/config-034.sql",import.meta.url),"utf8"));},
  });
  if(role==="config") migrations.push({
    version:35, description:"Regional ETB default hysteresis",
    async up(client){await client.query(await readFile(new URL("./migrations/config-035.sql",import.meta.url),"utf8"));},
  });
  if(role==="config") migrations.push({
    version:36, description:"Meldezettel scan defaults",
    async up(client){await client.query(await readFile(new URL("./migrations/config-036.sql",import.meta.url),"utf8"));},
  });
  if(role==="config") migrations.push({
    version:37, description:"Spellcheck default language de",
    async up(client){await client.query(await readFile(new URL("./migrations/config-037.sql",import.meta.url),"utf8"));},
  });
  if(role==="config") migrations.push({
    version:38, description:"Restrict chatbot geo keywords to an approved view",
    async up(client){await client.query(await readFile(new URL("./migrations/config-038.sql",import.meta.url),"utf8"));},
  });
  if(role==="config") migrations.push({
    version:39, description:"Per-role opt-in AI action policy",
    async up(client){await client.query(await readFile(new URL("./migrations/config-039.sql",import.meta.url),"utf8"));},
  });
  if(role==="config") migrations.push({
    version:40, description:"Configurable feedback learning",
    async up(client){await client.query(await readFile(new URL("./migrations/config-040.sql",import.meta.url),"utf8"));},
  });
  if(role==="config") migrations.push({
    version:41, description:"Role workplace presentation settings",
    async up(client){await client.query(await readFile(new URL("./migrations/config-041.sql",import.meta.url),"utf8"));},
  });
  if(role==="config") migrations.push({
    version:42, description:"Role-specific incident checklists",
    async up(client){await client.query(await readFile(new URL("./migrations/config-042.sql",import.meta.url),"utf8"));},
  });
  if(role==="config") migrations.push({
    version:43, description:"Independent disaster category catalog",
    async up(client){await client.query(await readFile(new URL("./migrations/config-043.sql",import.meta.url),"utf8"));},
  });
  if(role==="geo") migrations.push({
    version:2, description:"Controlled confirmed local place writes",
    async up(client){await client.query(await readFile(new URL("./migrations/geo-002.sql",import.meta.url),"utf8"));},
  });
  if(role==="geo") migrations.push({version:3,description:"Confirmed local geographical AI knowledge",async up(client){await client.query(await readFile(new URL("./migrations/geo-003.sql",import.meta.url),"utf8"));}});
  if(role==="core") migrations.push({version:28,description:"Workspace-scoped completed AI conversations",async up(client){await client.query(await readFile(new URL("./migrations/core-028.sql",import.meta.url),"utf8"));}});
  if(role==="core") migrations.push({version:29,description:"Unique Lagekarte link id per incident",async up(client){await client.query(await readFile(new URL("./migrations/core-029.sql",import.meta.url),"utf8"));}});
  if(role==="core") migrations.push({version:30,description:"Original operational unit crew strength",async up(client){await client.query(await readFile(new URL("./migrations/core-030.sql",import.meta.url),"utf8"));}});
  if(role==="core") migrations.push({version:31,description:"Resource unavailability reason",async up(client){await client.query(await readFile(new URL("./migrations/core-031.sql",import.meta.url),"utf8"));}});
  if(role==="config"||role==="geo") migrations.push({
    version:role==="config"?44:4,description:"Generic exclusive maintenance write barrier",
    async up(client){await client.query(await readFile(new URL("./migrations/maintenance-peers-001.sql",import.meta.url),"utf8"));},
  });
  if(role==="geo") migrations.push({version:5,description:"Exclusive maintenance blocks new reference imports",async up(client){await client.query(await readFile(new URL("./migrations/geo-005.sql",import.meta.url),"utf8"));}});
  if(role==="core") migrations.push({version:32,description:"Generic exclusive maintenance guard",async up(client){await client.query(await readFile(new URL("./migrations/core-032.sql",import.meta.url),"utf8"));}});
  migrations.push({version:({core:33,config:45,geo:6})[role],description:"Verified operational maintenance rollback",
    async up(client){
      const sql=await readFile(new URL("./migrations/maintenance-integrity-001.sql",import.meta.url),"utf8");
      const names=protectedTables[role].map(name=>{
        if(!/^[a-z_]+\.[a-z_]+$/.test(name))throw Error("Ungültige Wartungstabelle");
        return "'"+name+"'";
      });
      await client.query(sql.replace("__PROTECTED_TABLES__",names.join(",")));
    }});
  if(role==="config") migrations.push({version:46,description:"Chat prompt names sources only for actual knowledge hits",
    async up(client){await client.query(await readFile(new URL("./migrations/config-046.sql",import.meta.url),"utf8"));}});
  if(role==="config") migrations.push({version:47,description:"ESAS instead of the model states missing knowledge hits",
    async up(client){await client.query(await readFile(new URL("./migrations/config-047.sql",import.meta.url),"utf8"));}});
  if(role==="config") migrations.push({version:48,description:"Situation prompts use counted operational data with references",
    async up(client){await client.query(await readFile(new URL("./migrations/config-048.sql",import.meta.url),"utf8"));}});
  if(role==="config") migrations.push({version:49,description:"Delivered prompt templates of December 2026 reach existing installations",
    async up(client){await client.query(await readFile(new URL("./migrations/config-049.sql",import.meta.url),"utf8"));}});
  if(role==="config") migrations.push({version:50,description:"Exercises follow a script; experimental packs and old simulation prompts removed",
    async up(client){
      await client.query(await readFile(new URL("./migrations/config-050.sql",import.meta.url),"utf8"));
      // Delivered templates receive their script. Edited ones stay and are shown as not startable.
      for(const [name,delivered] of Object.entries(DELIVERED_SCENARIOS)){
        const seed=JSON.parse(await readFile(new URL("./seeds/scenarios/"+name+".json",import.meta.url),"utf8"));
        await client.query("UPDATE public.scenario_templates SET title=$2,template=$3::jsonb,revision=revision+1 WHERE exercise AND template_key=$1 AND md5(template::text)=ANY($4::text[])",
          [name,seed.title,JSON.stringify(seed),delivered]);
      }
    }});
  if(role==="config") migrations.push({version:51,description:"Situation chat prompt without example references",
    async up(client){await client.query(await readFile(new URL("./migrations/config-051.sql",import.meta.url),"utf8"));}});
  if(role==="config") migrations.push({version:52,description:"Situation prompts after the control runs",
    async up(client){await client.query(await readFile(new URL("./migrations/config-052.sql",import.meta.url),"utf8"));}});
  if(role==="config") migrations.push({version:53,description:"Login count per user for the demonstration login screen",
    async up(client){await client.query(await readFile(new URL("./migrations/config-053.sql",import.meta.url),"utf8"));}});
  if (migrations.length !== DATABASE_SCHEMA_VERSIONS[role]) throw new Error("Schemaversion und Migrationen stimmen nicht überein");
  return migrations;
}
