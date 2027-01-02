import {publishEtbSourceBatch} from "../services/operationalEtbRepository.mjs";
// Run exclusively against the disposable CI PostgreSQL/PostGIS service.
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { Readable } from "node:stream";
import {execFileSync,spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {createConfigIdentityStore} from "../services/configIdentityStore.mjs";
import {createOperationalInitialSetup,OPERATIVE_TABLES} from "../services/operationalInitialSetup.mjs";
import { createOperationalResourceState } from "../services/operationalResourceState.mjs";
import { createOperationalUnits } from "../services/operationalUnits.mjs";
import { createOperationalTasks } from "../services/operationalTasks.mjs";
import { createOperationalIncidents } from "../services/operationalIncidents.mjs";
import { createOperationalProtocol } from "../services/operationalProtocol.mjs";
import { createOperationalScenarios } from "../services/operationalScenarios.mjs";
import { createOperationalPayloads } from "../services/operationalPayloads.mjs";
import { DATABASE_ROLES, DATABASE_SCHEMA_VERSIONS, createDatabaseRegistry, databaseName, readDatabaseBootstrap } from "../db/registry.mjs";
import { applyDatabaseMigrations } from "../db/schema.mjs";
import { migrationsForRole } from "../db/migrations.mjs";
import { provisionDatabaseArchitecture } from "../db/provision.mjs";
import { chatbotDatabaseEnvironment } from "../db/workerEnvironment.mjs";

test("three real PostgreSQL databases: schema/seed repeatability, isolation and runtime grants", {
  skip: process.env.EINFO_DB_INTEGRATION !== "1",
  timeout: 120000,
}, async () => {
  // Safety guard: no production use, no DROP of a pre-existing DB or role.
  assert.equal(process.env.PGHOST, "127.0.0.1");
  assert.equal(process.env.PGUSER, "einfo_ci");
  assert.equal(process.env.PGDATABASE, "einfo_ci");
  const { default: pg } = await import("pg");
  const adminConfig = { host: "127.0.0.1", port: Number(process.env.PGPORT || 5432),
    user: "einfo_ci", database: "einfo_ci", password: process.env.PGPASSWORD };
  const admin = new pg.Client(adminConfig);
  let env, registry, chatbot;
  const connectOwner=async database=>{
    const owner=new pg.Client({...adminConfig,database});
    await owner.connect();
    return owner;
  };
  await admin.connect();
  try {
    // Prove a marked v1 Core schema upgrades without replacing an existing
    // ETB record. This temporary DB is created by this test, never adopted.
    await admin.query("CREATE DATABASE einfo_core TEMPLATE template0");
    try {
      const owner=await connectOwner("einfo_core");
      try {
        const installationId=randomUUID(),etbId=randomUUID();
        await applyDatabaseMigrations(owner,{role:"core",installationId,migrations:migrationsForRole("core").slice(0,1)});
        await owner.query("INSERT INTO public.einfo_etb(id,scenario_id,nr,direction,address,information,notes,stab,event,actor_id,actor_name,actor_roles,request_id,request_payload,sender) VALUES($1,'ci-upgrade',1,'intern','CI','unverändert','','CI','CI','CI','CI',ARRAY['S3'],$2,'{}','CI')",[etbId,randomUUID()]);
        await applyDatabaseMigrations(owner,{role:"core",installationId,migrations:migrationsForRole("core")});
        assert.equal((await owner.query("SELECT information FROM public.einfo_etb WHERE id=$1",[etbId])).rows[0].information,"unverändert");
        assert.equal((await owner.query("SELECT schema_version FROM einfo_meta.database_identity")).rows[0].schema_version,DATABASE_SCHEMA_VERSIONS.core);
        assert.equal((await owner.query("SELECT count(*)::int AS n FROM public.protocol_entries")).rows[0].n,0);
      }finally{await owner.end();}
    }finally{await admin.query("DROP DATABASE einfo_core");}
    // Upgrade the genuine v41 Config schema, not a mock or fresh v42 seed.
    await admin.query("CREATE DATABASE einfo_config TEMPLATE template0");
    try{
      const owner=await connectOwner("einfo_config");
      try{
        const installationId=randomUUID(),migrations=migrationsForRole("config");
        assert.equal(DATABASE_SCHEMA_VERSIONS.config,53);
        assert.equal(DATABASE_SCHEMA_VERSIONS.core,33);
        await applyDatabaseMigrations(owner,{role:"config",installationId,migrations:migrations.slice(0,41)});
        const before=(await owner.query("SELECT * FROM public.incident_types ORDER BY sort_order,name")).rows;
        assert.ok(before.length>0);
        assert.equal((await owner.query("SELECT to_regclass('public.checklist_items') AS table_name")).rows[0].table_name,null);
        await applyDatabaseMigrations(owner,{role:"config",installationId,migrations:migrations.slice(0,42)});
        assert.deepEqual((await owner.query("SELECT * FROM public.incident_types ORDER BY sort_order,name")).rows,before);
        assert.equal((await owner.query("SELECT schema_version FROM einfo_meta.database_identity")).rows[0].schema_version,42);
        assert.equal((await owner.query("SELECT count(*)::int AS n FROM public.checklist_items")).rows[0].n,0);
        await assert.rejects(owner.query("INSERT INTO public.checklist_items(incident_type,role_id,title) VALUES('__stabsbeginn__','MS','CI')"),{code:"23514"});
        await assert.rejects(owner.query("INSERT INTO public.checklist_items(incident_type,role_id,title,repeat_minutes) VALUES('__stabsbeginn__','S4','CI',1)"),{code:"23514"});
        await owner.query("INSERT INTO public.checklist_items(incident_type,role_id,title) VALUES('Türöffnung','S4','Bestand')");
        await applyDatabaseMigrations(owner,{role:"config",installationId,migrations});
        assert.equal((await owner.query("SELECT schema_version FROM einfo_meta.database_identity")).rows[0].schema_version,DATABASE_SCHEMA_VERSIONS.config);
        assert.equal((await owner.query("SELECT title FROM public.checklist_items WHERE incident_type='Türöffnung'")).rows[0].title,"Bestand");
        // Chat template (Config 46 and 47): only texts equal to the former seed change,
        // separately for the default and for stored settings.
        {
          const [sql46,sql47]=await Promise.all(["046","047"].map(v=>fs.readFile(new URL("../db/migrations/config-"+v+".sql",import.meta.url),"utf8")));
          const latest=JSON.parse(await fs.readFile(new URL("../db/seeds/prompt-templates.json",import.meta.url),"utf8"));
          // Config 52 replaces three texts of Config 51 again; "current" is the state in between.
          const text51=await fs.readFile(new URL("../db/migrations/config-051.sql",import.meta.url),"utf8"),current={...latest};
          for(const key of ["situation_analysis_system.txt","situation_analysis_user.txt","situation_question_system.txt"]){
            current[key]=text51.split("'"+key+"',$t$")[1].split("$t$")[0];assert.notEqual(current[key],latest[key]);
          }
          // Config 51 replaces five texts. The blocks up to Config 49 work with the texts delivered before it.
          const [text48,text49]=await Promise.all(["048","049"].map(v=>fs.readFile(new URL("../db/migrations/config-"+v+".sql",import.meta.url),"utf8")));
          const seed={...current,"situation_question_system.txt":text48.split("$t$")[1]};
          for(const key of ["chat_system_prompt.txt","situation_analysis_system.txt","situation_analysis_user.txt"]){
            seed[key]=text49.split("'"+key+"',$t$")[1].split("$t$")[0];assert.notEqual(seed[key],current[key]);
          }
          const name="chat_user_prompt.txt",[,a1,,b1,,a2,,b2]=sql46.split("$t$"),[,a3,,b3]=sql47.split("$t$");
          const system="chat_system_prompt.txt",oldSystem=seed[system].replaceAll("LtStb","LdStb");
          assert.notEqual(oldSystem,seed[system]);
          const state46={...seed,[name]:seed[name].replace(b3,a3),[system]:oldSystem};
          const former={...state46,[name]:state46[name].replace(b1,a1).replace(b2,a2)};
          assert.match(state46[name],/keine Fundstelle in der Wissensbasis/);
          assert.match(former[name],/Verweise auf Quellen wenn möglich/);
          const read=async()=>[(await owner.query("SELECT settings FROM public.module_defaults WHERE module='promptTemplates'")).rows[0].settings,
            (await owner.query("SELECT settings,revision::int,changed_by FROM public.module_settings WHERE module='promptTemplates'")).rows[0]];
          let statements=[sql46,sql47];
          const install=async(defaults,settings)=>{
            await owner.query("UPDATE public.module_defaults SET settings=$1::jsonb WHERE module='promptTemplates'",[JSON.stringify(defaults)]);
            await owner.query("DELETE FROM public.module_settings WHERE module='promptTemplates'");
            if(settings)await owner.query("INSERT INTO public.module_settings(module,revision,settings,changed_by) VALUES('promptTemplates',3,$1::jsonb,'42')",[JSON.stringify(settings)]);
            for(const sql of statements)await owner.query(sql);
          };
          await install(former);
          assert.deepEqual((await read())[0],seed);
          // Another template was edited in the panel, the chat text was not.
          await install(former,{...former,"chat_system_prompt.txt":"Eigene Fassung"});
          let [defaults,stored]=await read();
          assert.deepEqual(defaults,seed);
          assert.deepEqual(stored,{settings:{...seed,"chat_system_prompt.txt":"Eigene Fassung"},revision:5,changed_by:"system:migration-047"});
          // Edited chat text: unchanged, including its revision.
          const own={...former,[name]:former[name]+"\nEigene Regel"};
          await install(former,own);
          [defaults,stored]=await read();
          assert.deepEqual(defaults,seed);
          assert.deepEqual(stored,{settings:{...own,[system]:seed[system]},revision:4,changed_by:"system:migration-047"});
          // From Config 46: the same rules, one revision.
          statements=[sql47];
          await install(state46,{...state46,"chat_system_prompt.txt":"Eigene Fassung"});
          [defaults,stored]=await read();
          assert.deepEqual(defaults,seed);
          assert.deepEqual(stored,{settings:{...seed,"chat_system_prompt.txt":"Eigene Fassung"},revision:4,changed_by:"system:migration-047"});
          const own46={...state46,[name]:state46[name]+"\nEigene Regel"};
          await install(state46,own46);
          assert.deepEqual((await read())[1],{settings:{...own46,[system]:seed[system]},revision:4,changed_by:"system:migration-047"});
          // Both edited: untouched. An older delivered system text is known too.
          const both={...own46,[system]:oldSystem+"\nEigene Regel"};
          await install(state46,both);
          assert.deepEqual((await read())[1],{settings:both,revision:3,changed_by:"42"});
          const older=oldSystem.replace("- S1: Personal (SKKM S. 41)","- S1: Personal und Innerer Dienst").replace(/^- S3: .*$/m,"- S3: Einsatz und Einsatzplanung");
          await install({...state46,[system]:older});
          assert.equal((await read())[0][system],older.replaceAll("LdStb","LtStb"));
          // Config 48: templates of the situation chat and analysis. Delivered texts change, edited ones stay.
          {
            const sql48=await fs.readFile(new URL("../db/migrations/config-048.sql",import.meta.url),"utf8"),hash=text=>createHash("sha256").update(text).digest("hex");
            const [question,analysis,analysisUser]=["situation_question_system.txt","situation_analysis_system.txt","situation_analysis_user.txt"];
            const parts=sql48.split("$t$"),undo=(text,from,pairs)=>{for(let i=0;i<pairs;i++)text=text.replace(parts[from+i*4+2],parts[from+i*4]);return text;};
            // Parts 1 and 3: new question template (default and settings); then pairs old/new, again for both statements.
            assert.equal(parts[1],parts[3]);assert.equal(parts[1],seed[question]);
            const former48={...seed,[analysis]:undo(seed[analysis],5,2),[analysisUser]:undo(seed[analysisUser],21,1)};
            assert.ok(sql48.includes(hash(former48[analysis])));assert.ok(sql48.includes(hash(former48[analysisUser])));
            statements=[sql48];
            await install(former48,{...former48,[analysisUser]:"Eigene Fassung {{disasterSummary}}"});
            let [standard,saved]=await read();
            assert.deepEqual(standard,seed);
            assert.deepEqual(saved,{settings:{...seed,[analysisUser]:"Eigene Fassung {{disasterSummary}}"},revision:4,changed_by:"system:migration-048"});
            await install(seed,{...seed,[question]:"Eigene Frage {{disasterSummary}}"});
            [standard,saved]=await read();
            assert.deepEqual([standard,saved.settings[question],saved.revision],[seed,"Eigene Frage {{disasterSummary}}",3]);
            statements=[sql47];
          }
          // Config 49: texts delivered earlier reach existing installations, edited ones stay.
          {
            const sql49=await fs.readFile(new URL("../db/migrations/config-049.sql",import.meta.url),"utf8"),hash=text=>createHash("sha256").update(text).digest("hex");
            const [task,analysisUser]=["initial_board_section.txt","situation_analysis_user.txt"];
            // Config 50 removes this simulation text again; take the version delivered with Config 49 from its statement.
            const seed49={...seed,[task]:sql49.match(/'initial_board_section\.txt',\$t\$([\s\S]*?)\$t\$/)[1]};
            const old49={...seed49,[task]:seed49[task].replace("(content, ort, typ, description).\nDie Kennung am Zeilenanfang (E-…) nicht übernehmen, ESAS vergibt sie selbst.","(id, humanId, content, ort, typ, description)."),
              [analysisUser]:seed[analysisUser].replace("Erstelle nur bei konkretem aktuellem Handlungsbedarf rollenspezifische Handlungsvorschläge; andernfalls leere Liste","Erstelle für JEDE Stabsrolle konkrete Handlungsvorschläge")};
            for(const name of [task,analysisUser]){assert.notEqual(old49[name],seed49[name]);assert.ok(sql49.includes(hash(old49[name])),name);}
            statements=[sql49];
            await install(old49,{...old49,[analysisUser]:"Eigene Fassung {{disasterSummary}}"});
            const [standard,saved]=await read();
            assert.deepEqual(standard,seed49);
            assert.deepEqual(saved,{settings:{...seed49,[analysisUser]:"Eigene Fassung {{disasterSummary}}"},revision:4,changed_by:"system:migration-049"});
            // Current or edited texts: no write, no new revision.
            await install(seed49,{...seed49,[task]:"Eigene Aufgaben"});
            assert.deepEqual((await read())[1],{settings:{...seed49,[task]:"Eigene Aufgaben"},revision:3,changed_by:"42"});
            statements=[sql47];
          }
          // Config 51: only the texts delivered last change, for the default and for stored settings.
          {
            const summary="summarization_system.txt",question="situation_question_system.txt",analysis="situation_analysis_system.txt";
            const sql51=await fs.readFile(new URL("../db/migrations/config-051.sql",import.meta.url),"utf8"),hash=text=>createHash("sha256").update(text).digest("hex");
            const old51={...seed,[summary]:current[summary].replace("damit der Leiter der Stabsarbeit schnell","damit ein Stabsleiter schnell")
              .replace(/(nur Fakten aus den Daten)\. Zahlen .*$/m,"$1").replace(/^6\. .*$/m,"6. **TRENDS**: Erkenne und benenne Entwicklungen (eskalierend, stabil, rückläufig)")
              .replace(" / nicht beurteilbar","").replace(/^- Ausblick nur.*$/m,"- Prognose für nächste 2 Stunden")};
            for(const key of Object.keys(current))assert.equal(sql51.includes(hash(old51[key])),old51[key]!==current[key],key);
            statements=[sql51];
            await install(old51,old51);
            assert.deepEqual(await read(),[current,{settings:current,revision:4,changed_by:"system:migration-051"}]);
            // An edited text stays, the others are replaced in the same revision.
            await install(old51,{...old51,[analysis]:old51[analysis]+"\nEigene Regel"});
            assert.deepEqual(await read(),[current,{settings:{...current,[analysis]:old51[analysis]+"\nEigene Regel"},revision:4,changed_by:"system:migration-051"}]);
            // Everything edited or already current: no write, no new revision.
            const own51=Object.fromEntries(Object.entries(old51).map(([key,text])=>[key,text+"\nEigene Regel"]));
            await install(current,own51);
            assert.deepEqual(await read(),[current,{settings:own51,revision:3,changed_by:"42"}]);
            assert.notEqual(old51[question],current[question]);
            statements=[sql47];
          }
          // Config 52: only the texts of Config 51 change, edited ones stay.
          {
            const analysis="situation_analysis_system.txt",own=current[analysis]+"\nEigene Regel";
            statements=[await fs.readFile(new URL("../db/migrations/config-052.sql",import.meta.url),"utf8")];
            await install(current,{...current,[analysis]:own});
            assert.deepEqual(await read(),[latest,{settings:{...latest,[analysis]:own},revision:4,changed_by:"system:migration-052"}]);
            await install(latest,latest);
            assert.deepEqual(await read(),[latest,{settings:latest,revision:3,changed_by:"42"}]);
            statements=[sql47];
          }
          // Repeating the statement or a fresh installation changes nothing.
          await install(seed);
          assert.deepEqual((await read())[0],seed);
        }
        assert.deepEqual((await owner.query("SELECT * FROM public.incident_types ORDER BY sort_order,name")).rows,before);
        const cats=(await owner.query("SELECT name FROM public.disaster_categories")).rows.map(r=>r.name);
        assert.ok(cats.includes("Hochwasser"));assert.ok(!cats.includes("Türöffnung"));
      }finally{await owner.end();}
    }finally{await admin.query("DROP DATABASE einfo_config");}
    // 3.9: the first update after the merge raises an existing Geo v3 stock
    // with an import role to v6. Existing places must stay and the new
    // maintenance barrier must revoke and restore the importer connection.
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM pg_roles WHERE rolname='einfo_geo_importer'")).rows[0].n,0);
    await admin.query("CREATE ROLE einfo_geo_importer LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS");
    try{
      await admin.query("CREATE DATABASE einfo_geo TEMPLATE template0");
      try{
        // As provisioned: no PUBLIC connect right, only the explicit importer grant.
        await admin.query("REVOKE CONNECT, TEMPORARY ON DATABASE einfo_geo FROM PUBLIC");
        const owner=await connectOwner("einfo_geo");
        try{
          const installationId=randomUUID(),migrations=migrationsForRole("geo");
          assert.equal(DATABASE_SCHEMA_VERSIONS.geo,6);
          await applyDatabaseMigrations(owner,{role:"geo",installationId,migrations:migrations.slice(0,3)});
          assert.equal((await owner.query("SELECT schema_version FROM einfo_meta.database_identity")).rows[0].schema_version,3);
          await owner.query("GRANT CONNECT ON DATABASE einfo_geo TO einfo_geo_importer");
          await owner.query(`INSERT INTO einfo_local.web_places(street,lat,lon,geom)
            VALUES('CI Bestandsstraße',46.72,14.09,public.ST_SetSRID(public.ST_MakePoint(14.09,46.72),4326))`);
          const before=(await owner.query("SELECT street,lat,lon FROM einfo_local.web_places ORDER BY street")).rows;
          await applyDatabaseMigrations(owner,{role:"geo",installationId,migrations});
          assert.equal((await owner.query("SELECT schema_version FROM einfo_meta.database_identity")).rows[0].schema_version,DATABASE_SCHEMA_VERSIONS.geo);
          assert.deepEqual((await owner.query("SELECT street,lat,lon FROM einfo_local.web_places ORDER BY street")).rows,before);
          const connect=async()=>(await owner.query("SELECT has_database_privilege('einfo_geo_importer','einfo_geo','CONNECT') AS ok")).rows[0].ok;
          assert.equal(await connect(),true);
          const lease=randomUUID();
          assert.equal((await owner.query("SELECT einfo_meta.switch_maintenance_lease($1,true) AS ok",[lease])).rows[0].ok,true);
          assert.equal(await connect(),false);
          assert.equal((await owner.query("SELECT einfo_meta.switch_maintenance_lease($1,false) AS ok",[lease])).rows[0].ok,true);
          assert.equal(await connect(),true);
          assert.deepEqual((await owner.query("SELECT street,lat,lon FROM einfo_local.web_places ORDER BY street")).rows,before);
        }finally{await owner.end();}
      }finally{await admin.query("DROP DATABASE einfo_geo");}
    }finally{await admin.query("DROP ROLE einfo_geo_importer");}
    env=await provisionDatabaseArchitecture({admin,connectOwner,host:adminConfig.host,port:adminConfig.port});
    const preSecretBootstrap={...env};
    delete preSecretBootstrap.EINFO_DB_CONFIG_SECRET_KEY;
    const upgradedBootstrap=await provisionDatabaseArchitecture({admin,connectOwner,suppliedBootstrap:preSecretBootstrap});
    assert.match(upgradedBootstrap.EINFO_DB_CONFIG_SECRET_KEY,/^[a-f0-9]{64}$/);
    env=upgradedBootstrap;
    const installationId=env.EINFO_DB_INSTALLATION_ID;
    for(const role of DATABASE_ROLES){
      const owner=await connectOwner(databaseName(role));
      try {
        if(role==="core"){
          assert.equal((await owner.query("SELECT active FROM public.scenario_state")).rows[0].active,false);
          assert.equal((await owner.query("SELECT count(*)::int AS n FROM public.board_columns")).rows[0].n,3);
          assert.equal((await owner.query("SELECT count(*)::int AS n FROM public.incidents")).rows[0].n,0);
        }
        if(role==="config")assert.equal((await owner.query("SELECT count(*)::int AS n FROM public.users")).rows[0].n,0);
        await assert.rejects(applyDatabaseMigrations(owner,{role,installationId:randomUUID(),migrations:migrationsForRole(role)}),/Inkompatible/);
      }finally{await owner.end();}
    }
    // Exercise the contact service using the actual Config runtime pool,
    // including the exact paginated request made by the contacts UI.
    const savedEnv=Object.fromEntries(Object.keys(env).map(key=>[key,process.env[key]]));
    Object.assign(process.env,env);
    const checkPath=fileURLToPath(new URL("../scripts/checkDatabaseStartup.mjs",import.meta.url));
    const ready=spawnSync(process.execPath,[checkPath],{env:{...process.env,...env},encoding:"utf8"});
    assert.equal(ready.status,0,ready.stderr);
    for(const role of ["Core","Config","Geo"])assert.match(ready.stdout,new RegExp(role+": Identität"));
    const wrong=spawnSync(process.execPath,[checkPath],{env:{...process.env,...env,EINFO_DB_INSTALLATION_ID:randomUUID()},encoding:"utf8"});
    assert.equal(wrong.status,1);
    assert.match(wrong.stderr,/inkompatible Datenbankidentität/);
    assert.doesNotMatch(wrong.stderr,new RegExp(env.EINFO_DB_CORE_PASSWORD));
    const { databaseRegistry: contactRegistry }=await import("../db/runtime.mjs");
    const { listContacts, listContactFieldOptions, createContact, deleteContact }=await import("../services/contactsDb.js");
    const {createUiThemeStore}=await import("../services/uiThemeDb.mjs");
    const {configCatalogs}=await import("../services/configCatalogs.mjs");
    const {runRequestDataCache}=await import("../utils/requestDataCache.mjs");
    const {getConfigModules}=await import("../services/configModuleStore.mjs");
    await runRequestDataCache(async()=>{
      let queries=0;
      const read=fn=>contactRegistry.withConfigDbClient(client=>fn({query:(...args)=>{queries++;return client.query(...args);}}));
      const config=await getConfigModules(["autoImport","operationalPolicy"],{read});
      assert.equal(queries,1);
      assert.deepEqual(await getConfigModules(["operationalPolicy"],{read}),{operationalPolicy:config.operationalPolicy});
      assert.equal(queries,1);
    });
    // A separate Config writer must invalidate a live request only after
    // commit. The listener uses a verified pooled connection, not a second
    // permanently held connection that would block a restore.
    const listener=await contactRegistry.configPool.connect();
    const owner=await connectOwner("einfo_config");
    try{
      await runRequestDataCache(async()=>{
        const initial=await configCatalogs.unitTemplates();
        const first=initial[0],next=first.label+" [CI]";
        let notificationTimer;
        const notified=new Promise((resolve,reject)=>{
          notificationTimer=setTimeout(()=>reject(Error("Config cache notification missing")),3000);
          listener.once("notification",resolve);
        });
        try{
          await owner.query("BEGIN");
          await owner.query("UPDATE public.unit_templates SET label=$2 WHERE id=$1",[first.id,next]);
          assert.equal((await configCatalogs.unitTemplates())[0].label,first.label);
          await owner.query("COMMIT");
          assert.equal((await notified).channel,"einfo_config_cache");
          assert.equal((await configCatalogs.unitTemplates())[0].label,next);
        }finally{
          clearTimeout(notificationTimer);
          await owner.query("ROLLBACK").catch(()=>{});
          await owner.query("UPDATE public.unit_templates SET label=$2 WHERE id=$1",[first.id,first.label]);
        }
      });
    }finally{listener.release();await owner.end();}

    try {
      assert.deepEqual(await listContacts({roleIds:["ADMIN"],limit:51,offset:0}),[]);
      assert.deepEqual(await listContactFieldOptions(),{role_function:[],organization:[]});
      const contactId=await createContact({display_name:"AP4 test",role_function:"Test",organization:"Test",visible_roles:["S3"],channels:[{type:"email",value:"test@example.invalid"}]},{creatorRoleIds:["ADMIN"],actor:"contact-admin"});
      const contacts=await listContacts({roleIds:["ADMIN"],limit:51,offset:0});
      assert.equal(contacts.length,1);
      assert.equal(String(contacts[0].id),String(contactId));
      assert.equal(contacts[0].channels[0].value,"test@example.invalid");
      assert.deepEqual(await listContacts({roleIds:["S1"],limit:51,offset:0}),[]);
      assert.equal((await listContacts({roleIds:["S3"],limit:51,offset:0})).length,1);
      assert.deepEqual(await listContactFieldOptions(),{role_function:["Test"],organization:["Test"]});
      assert.equal(await deleteContact(contactId,{actor:"contact-admin"}),true);
      const contactAudit=await contactRegistry.withConfigDbClient(c=>c.query("SELECT action,actor_id,metadata FROM public.system_audit WHERE action LIKE 'contacts.%' ORDER BY recorded_at"));
      assert.deepEqual(contactAudit.rows.map(r=>[r.action,r.actor_id,String(r.metadata.contactId)]),[["contacts.create","contact-admin",String(contactId)],["contacts.delete","contact-admin",String(contactId)]]);
      const types=await configCatalogs.incidentTypes();
      assert.deepEqual(types,["Brand","Verkehrsunfall","Türöffnung","Tierrettung","Technische Hilfeleistung","Brandmeldeanlage ausgelöst"]);
      assert.deepEqual(await configCatalogs.weatherCategories(),["Sturm","Unwetter","Fahrzeug bergen","Baum","Eis","Schnee"]);
      const locations=await configCatalogs.groupLocations();
      assert.equal(Object.keys(locations).length,4);
      assert.ok(Object.values(locations).every(g=>Number.isFinite(g.lat)&&Number.isFinite(g.lon)));
      const groupName=Object.keys(locations)[0];
      assert.equal(locations[groupName].lat,(await contactRegistry.withConfigDbClient(c=>c.query("SELECT lat FROM public.group_locations WHERE name=$1",[groupName]))).rows[0].lat);
      const typeResults=await Promise.all(["Test-Einsatz","test-einsatz"," TEST-EINSATZ "].map(name=>configCatalogs.rememberIncidentType(name,"ci-admin")));
      assert.equal(typeResults.filter(Boolean).length,1);
      const afterTypes=await configCatalogs.incidentTypes();
      assert.deepEqual(afterTypes.slice(0,6),types);
      assert.equal(afterTypes.length,7);
      assert.equal(afterTypes[6].toLowerCase(),"test-einsatz");
      assert.equal(await configCatalogs.rememberIncidentType(" BRAND ","ci-admin"),false);
      const {configCatalogAdmin}=await import("../services/configCatalogAdmin.mjs");
      const baseVehicles=await configCatalogAdmin.get("unitTemplates");
      assert.equal(baseVehicles.items.length,62);
      const addedVehicle={id:"CI-VEH",label:"CI Test",ort:"FF CI",mannschaft:3};
      const newerVehicles=await configCatalogAdmin.update("unitTemplates",{...baseVehicles,items:[...baseVehicles.items,addedVehicle]},42);
      assert.deepEqual((await configCatalogs.unitTemplates()).at(-1),addedVehicle);
      await configCatalogAdmin.update("unitTemplates",{...newerVehicles,items:baseVehicles.items},42);
      const baseTypes=await configCatalogAdmin.get("incidentTypes");
      const baseCategories=await configCatalogAdmin.get("disasterCategories");
      const updatedCats=await configCatalogAdmin.update("disasterCategories",{...baseCategories,items:[...baseCategories.items,"CI Katastrophenlage"]},42);
      assert.deepEqual((await configCatalogAdmin.get("incidentTypes")).items,baseTypes.items);
      assert.ok((await configCatalogs.disasterCategories()).includes("CI Katastrophenlage"));
      await configCatalogAdmin.update("disasterCategories",{...updatedCats,items:baseCategories.items},42);
      const newer=await configCatalogAdmin.update("incidentTypes",{...baseTypes,items:[...baseTypes.items,"CI-Admin-Einsatz"]},42);
      assert.ok((await configCatalogs.incidentTypes()).includes("CI-Admin-Einsatz"));
      assert.deepEqual(await configCatalogs.disasterCategories(),baseCategories.items);
      await assert.rejects(configCatalogAdmin.update("incidentTypes",baseTypes,42),{status:409});
      await configCatalogAdmin.update("incidentTypes",{...newer,items:baseTypes.items},42);
      const baseLocations=await configCatalogAdmin.get("groupLocations");
      const newerLocations=await configCatalogAdmin.update("groupLocations",{...baseLocations,items:[...baseLocations.items,{name:"CI-Admin-Standort",lat:46.72,lon:14.1}]},42);
      assert.deepEqual((await configCatalogs.groupLocations())["CI-Admin-Standort"],{lat:46.72,lon:14.1});
      await configCatalogAdmin.update("groupLocations",{...newerLocations,items:baseLocations.items},42);
      const baseWeather=await configCatalogAdmin.get("weatherCategories");
      const newerWeather=await configCatalogAdmin.update("weatherCategories",{...baseWeather,items:[...baseWeather.items,"Hagel"]},42);
      assert.ok((await configCatalogs.weatherCategories()).includes("Hagel"));
      await configCatalogAdmin.update("weatherCategories",{...newerWeather,items:baseWeather.items},42);
      await contactRegistry.withConfigDbClient(async c=>{
        const audits=(await c.query("SELECT actor_id,action,metadata FROM public.system_audit WHERE action LIKE 'catalog.%'")).rows;
        assert.equal(audits.length,10);
        for(const key of ["incidentTypes","disasterCategories","groupLocations","weatherCategories","unitTemplates"])
          assert.equal(audits.filter(a=>a.action==="catalog."+key+".update").length,2);
        assert.ok(audits.every(row=>row.actor_id==="42"&&Array.isArray(row.metadata.before)&&Array.isArray(row.metadata.after)));
      });
      const {createLagekarteStart}=await import("../services/lagekarteStart.js");
      const startStore=createLagekarteStart();
      assert.equal((await startStore.getStartConfig()).start.mode,"area");
      const changed=await startStore.saveStartConfig({mode:"bbox",bbox:[13,46,14,47]},42);
      assert.equal((await startStore.getStartView(changed)).source,"bbox");
      assert.equal((await startStore.getStartConfig()).start.mode,"bbox");
      await contactRegistry.withConfigDbClient(async c=>{
        const row=(await c.query("SELECT changed_by,revision FROM public.module_settings WHERE module='lagekarteStart'")).rows[0];
        assert.equal(row.changed_by,"42");assert.equal(Number(row.revision),1);
        const a=(await c.query("SELECT actor_id,metadata FROM public.system_audit WHERE action='lagekarte-start.update'")).rows;
        assert.equal(a.length,1);assert.equal(a[0].actor_id,"42");assert.equal(a[0].metadata.revision,1);
      });
      await assert.rejects(startStore.saveStartConfig({mode:"bbox",bbox:[1,2]},"ci-admin"),{status:400});
      const {createPrintCopiesStore}=await import("../utils/printCopiesConfig.mjs");
      const copies=createPrintCopiesStore();
      assert.deepEqual(await copies.load(),{mode:"auto",fixedCopies:3});
      assert.deepEqual(await copies.save({mode:"fixed",fixedCopies:5},42),{mode:"fixed",fixedCopies:5});
      assert.deepEqual(await copies.load(),{mode:"fixed",fixedCopies:5});
      await assert.rejects(copies.save({mode:"fixed",fixedCopies:7},null),{status:401});
      await contactRegistry.withConfigDbClient(async c=>{
        const setting=(await c.query("SELECT changed_by,revision FROM public.module_settings WHERE module='printCopies'")).rows[0];
        assert.equal(setting.changed_by,"42");assert.equal(Number(setting.revision),1);
        const audit=(await c.query("SELECT actor_id,metadata FROM public.system_audit WHERE action='printCopies.update'")).rows;
        assert.deepEqual(audit.map(a=>[a.actor_id,a.metadata.revision]),[["42",1]]);
      });
      const {createConfigModuleStore}=await import("../services/configModuleStore.mjs");
      const regionalStore=createConfigModuleStore("regionalEtb");
      const regionalDefaults=await regionalStore.getDefaults();
      assert.deepEqual(regionalDefaults.rules.map(r=>r.hysteresis),[5,3,5,5,5,5,0]);
      const customRegional={...regionalDefaults,maxAgeMinutes:90,rules:regionalDefaults.rules.map(r=>({...r,hysteresis:0}))};
      await regionalStore.update(()=>customRegional,42);
      assert.deepEqual(await regionalStore.get(),customRegional);
      assert.deepEqual(await regionalStore.getDefaults(),regionalDefaults);
      await regionalStore.update(()=>regionalDefaults,42);

      const {chatbotBehavior}=await import("../services/configChatbotBehavior.mjs");
      const initialBehavior=await chatbotBehavior.get();
      assert.equal(initialBehavior.ragTopK,5);
      const changedBehavior=await chatbotBehavior.update({...initialBehavior,ragTopK:8},42);
      assert.equal(changedBehavior.ragTopK,8);
      assert.equal((await chatbotBehavior.get()).ragTopK,8);
      await chatbotBehavior.update(initialBehavior,42);

      const learned=createConfigModuleStore("learnedFilters");
      const learnedDefault=await learned.get();
      assert.equal(learnedDefault.context_effectiveness.contexts_analyzed,0);
      await learned.update(current=>({...current,last_updated:12345}),42);
      assert.equal((await learned.get()).last_updated,12345);
      await learned.update(()=>learnedDefault,42);
      const thesaurus=createConfigModuleStore("thesaurus");
      const dictionary=await thesaurus.get();
      assert.ok(dictionary.entries.some(e=>e.kurz==="TLF"));
      await thesaurus.update(()=>({entries:[{kurz:"CI",text:"CI Textbaustein"}]}),42);
      assert.deepEqual(await thesaurus.get(),{entries:[{kurz:"CI",text:"CI Textbaustein"}]});
      await contactRegistry.withConfigDbClient(async c=>{
        const audit=(await c.query("SELECT actor_id,metadata FROM public.system_audit WHERE action='thesaurus.update'")).rows;
        assert.deepEqual(audit.map(a=>[a.actor_id,a.metadata.revision]),[["42",1]]);
      });
      await thesaurus.update(()=>dictionary,42);
      const {createConfigFilesStore}=await import("../services/configFilesStore.mjs");
      const {createFilesService}=await import("../services/filesService.js");
      const centralFilesDir=await fs.mkdtemp(path.join(os.tmpdir(),"einfo-central-files-"));
      try{
        const files=createFilesService({dataDir:centralFilesDir,store:createConfigFilesStore({transaction:contactRegistry.configTransaction}),hasRole:(u,r)=>u.role===r});
        const s2={id:"ci-s2",role:"S2",displayName:"CI S2"},s3={id:"ci-s3",role:"S3"};
        await files.mkdir("","Intern",s2,{others:"none",roles:{S2:"write"}});
        const tmp=path.join(centralFilesDir,"upload");await fs.writeFile(tmp,"payload");
        await files.addFile("Intern","A.txt",tmp,s2);
        const old=await files.fileFor("Intern/A.txt",s2);
        await assert.rejects(files.fileFor("Intern/A.txt",s3),{status:403});
        await files.rename("Intern/A.txt","B.txt",s2);
        assert.equal((await files.fileFor("Intern/B.txt",s2)).abs,old.abs);
        const reopened=createFilesService({dataDir:centralFilesDir,store:createConfigFilesStore({transaction:contactRegistry.configTransaction}),hasRole:(u,r)=>u.role===r});
        assert.equal((await reopened.readMailAttachments(["Intern/B.txt"],s2,100))[0].content.toString(),"payload");
        await contactRegistry.withConfigDbClient(async c=>{
          const rows=(await c.query("SELECT storage_key,sha256,byte_count,payload_id FROM public.file_metadata ORDER BY storage_key")).rows;
          assert.equal(rows.length,2);assert.equal(rows[1].storage_key,"Intern/B.txt");
          assert.equal(rows[1].sha256,createHash("sha256").update("payload").digest("hex"));
          assert.equal(Number(rows[1].byte_count),7);assert.ok(rows[1].payload_id);
          const audit=(await c.query("SELECT action,actor_id FROM public.system_audit WHERE action LIKE 'files.%' ORDER BY recorded_at")).rows;
          assert.deepEqual(audit.map(r=>[r.action,r.actor_id]),[["files.mkdir","ci-s2"],["files.upload","ci-s2"],["files.rename","ci-s2"]]);
        });
        await reopened.remove("Intern/B.txt",s2);await reopened.remove("Intern",s2);
        await assert.rejects(reopened.fileFor("Intern/B.txt",s2),{status:404});
        assert.equal(await fs.readFile(old.abs,"utf8"),"payload");
      }finally{await fs.rm(centralFilesDir,{recursive:true,force:true});}
      const {createConfigMailInboxStore,publicMailInbox}=await import("../services/configMailInboxStore.mjs");
      const autoInbox=createConfigMailInboxStore({read:contactRegistry.withConfigDbClient,transaction:contactRegistry.configTransaction,coreRead:contactRegistry.withCoreDbClient,coreWrite:contactRegistry.coreTransaction,env});
      const inboxDefault=await autoInbox.get();
      assert.equal(inboxDefault.enabled,false);
      const inboxConfig=await autoInbox.save({...inboxDefault,mode:"imap",imap:{...inboxDefault.imap,host:"ci.invalid",user:"ci",pass:"ci-inbox-secret"}},42);
      assert.equal((await autoInbox.get()).imap.pass,"ci-inbox-secret");
      assert.equal(publicMailInbox(inboxConfig).imap.passwordSet,true);
      assert.equal(JSON.stringify(publicMailInbox(inboxConfig)).includes("ci-inbox-secret"),false);
      const mailScope={id:"mail-workspace-ci",generation:randomUUID()};
      const inboxTracker=await autoInbox.tracker(inboxConfig,2000,mailScope);
      await inboxTracker.stage("CI message",Buffer.from("Subject: CI\n\nbody"));
      assert.equal((await inboxTracker.queued(10))[0].mail.text.trim(),"body");
      await assert.rejects(autoInbox.save(inboxDefault,42),{status:409});
      const inboxRestart=await autoInbox.tracker(await autoInbox.get(),2000,{id:"different-workspace",generation:null});
      assert.equal((await inboxRestart.queued(10))[0].id,"CI message");
      assert.deepEqual((await inboxRestart.queued(10))[0].scope,mailScope);
      assert.ok(Number.isFinite(Date.parse((await inboxRestart.queued(10))[0].queuedAt)));
      await inboxRestart.stage("CI message",Buffer.from("Subject: CI\n\nbody"));
      assert.deepEqual((await inboxRestart.queued(10))[0].scope,mailScope);
      await inboxRestart.acknowledge("CI message","stale");
      assert.equal((await inboxRestart.queued(10)).length,0);
      assert.equal(await (await autoInbox.tracker(inboxConfig)).has("CI message"),true);
      await contactRegistry.withCoreDbClient(async c=>{
        const row=(await c.query("SELECT raw,scope_id,scope_generation,disposition FROM public.mail_inbox_messages JOIN public.mail_inbox_payloads USING(source_key,message_key)")).rows[0];
        assert.deepEqual({id:row.scope_id,generation:row.scope_generation},mailScope);
        assert.equal(row.disposition,"stale");
        assert.equal(row.raw.toString(),"Subject: CI\n\nbody");
      });
      await contactRegistry.withConfigDbClient(async c=>{
        const cfg=(await c.query("SELECT settings FROM public.module_settings WHERE module='mailInbox'")).rows[0].settings;
        assert.equal(JSON.stringify(cfg).includes("ci-inbox-secret"),false);
        const audit=(await c.query("SELECT actor_id FROM public.system_audit WHERE action='mailInbox.update'")).rows;
        assert.deepEqual(audit.map(r=>r.actor_id),["42"]);
      });
      await autoInbox.save({...inboxDefault,imap:{...inboxDefault.imap,clearPassword:true}},42);
      const {createOperationalPolicyStore}=await import("../services/configOperationalPolicy.mjs");
      const policy=createOperationalPolicyStore({read:contactRegistry.withConfigDbClient,transaction:contactRegistry.configTransaction});
      const policyDefault=await policy.get();assert.equal(policyDefault.taskDueMinutes,10);
      await policy.update({...policyDefault,taskDueMinutes:25,nearbyDefaultKm:3},42);
      assert.equal((await policy.get()).taskDueMinutes,25);assert.equal((await policy.get()).nearbyDefaultKm,3);
      await contactRegistry.withConfigDbClient(async c=>{
        const audit=(await c.query("SELECT actor_id FROM public.system_audit WHERE action='operationalPolicy.update'")).rows;
        assert.deepEqual(audit.map(r=>r.actor_id),["42"]);
      });
      await policy.update(policyDefault,42);
      const autoImport=createConfigModuleStore("autoImport");
      const autoPrint=createConfigModuleStore("autoPrint");
      assert.equal((await autoImport.get()).enabled,false);
      assert.equal((await autoPrint.get()).enabled,false);
      await Promise.all([
        autoImport.update(cfg=>({...cfg,demoMode:true}),42),
        autoImport.update(cfg=>({...cfg,intervalSec:45}),43),
      ]);
      assert.deepEqual(await autoImport.get(),{enabled:false,intervalSec:45,filename:"list_filtered.json",demoMode:true});
      await autoPrint.update(cfg=>({...cfg,intervalMinutes:20}),42);
      await autoPrint.update(cfg=>({...cfg,lastRunAt:123456}),"system:auto-print");
      assert.equal((await autoPrint.get()).intervalMinutes,20);
      assert.equal((await autoPrint.get()).lastRunAt,123456);
      await assert.rejects(autoPrint.update(()=>null,42),{status:400});
      await contactRegistry.withConfigDbClient(async c=>{
        const rows=(await c.query("SELECT module,revision FROM public.module_settings WHERE module IN ('autoImport','autoPrint') ORDER BY module")).rows;
        assert.deepEqual(rows.map(r=>[r.module,Number(r.revision)]),[["autoImport",2],["autoPrint",2]]);
        const a=(await c.query("SELECT actor_id,metadata FROM public.system_audit WHERE action='autoPrint.update' ORDER BY (metadata->>'revision')::int")).rows;
        assert.deepEqual(a.map(r=>[r.actor_id,r.metadata.revision]),[["42",1],["system:auto-print",2]]);
      });
      const {createAssetProxyConfigStore,getModeForHost}=await import("../services/assetProxyConfigStore.js");
      const assetProxy=createAssetProxyConfigStore();
      assert.equal((await assetProxy.get()).mode,"offline-only");
      await Promise.all([
        assetProxy.save({urlOverrides:{"www.lagekarte.info":"online-first"}},42),
        assetProxy.save({lagekartUrl:"/local-map"},43),
      ]);
      const proxy=await assetProxy.get();
      assert.equal(proxy.lagekartUrl,"/local-map");
      assert.equal(getModeForHost(proxy,"www.lagekarte.info"),"online-first");
      assert.equal(getModeForHost(proxy,"constructor"),"offline-only");
      await assert.rejects(assetProxy.save({mode:"invalid"},42),{status:400});
      await contactRegistry.withConfigDbClient(async c=>{
        assert.equal((await c.query("SELECT revision FROM public.module_settings WHERE module='assetProxy'")).rows[0].revision,"2");
        assert.equal((await c.query("SELECT count(*)::int AS count FROM public.system_audit WHERE action='assetProxy.update'")).rows[0].count,2);
      });
      const apiSchedule=createConfigModuleStore("apiSchedule"),mailSchedule=createConfigModuleStore("mailSchedule");
      assert.deepEqual(await apiSchedule.get(),[]);
      assert.ok((await mailSchedule.get()).every(entry=>entry.enabled===false));
      await Promise.all([
        apiSchedule.update(entries=>[...entries,{id:"a",enabled:false}],42),
        apiSchedule.update(entries=>[...entries,{id:"b",enabled:false}],43),
      ]);
      assert.deepEqual((await apiSchedule.get()).map(e=>e.id).sort(),["a","b"]);
      await assert.rejects(apiSchedule.update(()=>({}),42),{status:400});
      await assert.rejects(mailSchedule.update(()=>{throw Object.assign(Error("missing"),{status:404});},42),{status:404});
      await contactRegistry.withConfigDbClient(async c=>{
        const audit=(await c.query("SELECT metadata FROM public.system_audit WHERE action='apiSchedule.update' ORDER BY (metadata->>'revision')::int")).rows;
        assert.deepEqual(audit.map(a=>a.metadata.revision),[1,2]);
      });
      const {configRoles}=await import("../services/configRoles.mjs");
      const {hasBoardEditPermission}=await import("../utils/boardPermissions.mjs");
      const {hasJournalPermission,hasJournalEditPermission}=await import("../utils/journalDownloads.mjs");
      const originalRoles=await configRoles.get();
      assert.equal(originalRoles.length,6);
      assert.equal(await hasBoardEditPermission({role:"Admin"}),true);
      const changedRoles=originalRoles.map(role=>role.id==="Admin"
        ?{...role,apps:{...role.apps,einsatzboard:"none",protokolle:"none"}}:role);
      await configRoles.save(changedRoles,42);
      assert.equal(await hasBoardEditPermission({role:"Admin"}),false);
      assert.equal(await hasJournalPermission({role:"Admin"}),false);
      assert.equal(await hasJournalEditPermission({role:"Admin"}),false);
      const preserved=await configRoles.save(changedRoles.filter(r=>r.id!=="Admin"),43);
      assert.equal(preserved[0].apps.protokolle,"none");
      await assert.rejects(configRoles.save([{id:"S2"},{id:"s2"}],42),{status:400});
      await assert.rejects(configRoles.save([{id:" admin "}],42),{status:400});
      await configRoles.save(originalRoles,42);
      await contactRegistry.withConfigDbClient(async c=>{
        const audits=(await c.query("SELECT actor_id FROM public.system_audit WHERE action='role-policy.update'")).rows;
        assert.equal(audits.length,3);
      });
      const {createPostgisOptionsStore}=await import("../services/postgisConfigStore.js");
      const options=createPostgisOptionsStore();
      assert.equal((await options.get()).maxRows,200);
      await options.save({logSql:true,availability:{okTtlMs:1234},password:"never"},42);
      assert.equal((await options.get()).availability.okTtlMs,1234);
      assert.equal((await options.get()).password,undefined);
      const {workerConfigStore}=await import("../services/workerConfigStore.mjs");
      const workerDefault=await workerConfigStore.get();
      assert.equal(workerDefault.enabled,true);
      await workerConfigStore.save({enabled:false},42);
      await workerConfigStore.save({intervalMs:5000},43);
      assert.deepEqual(await workerConfigStore.get(),{enabled:false,intervalMs:5000});
      await assert.rejects(workerConfigStore.save({intervalMs:4999},42),{status:400});
      await contactRegistry.withConfigDbClient(async c=>{
        assert.equal((await c.query("SELECT revision FROM public.module_settings WHERE module='worker'")).rows[0].revision,"2");
      });
      const {aiAnalysisConfigStore}=await import("../services/aiAnalysisConfigStore.mjs");
      assert.equal((await aiAnalysisConfigStore.get()).intervalMinutes,30);
      await aiAnalysisConfigStore.save({intervalMinutes:0,llmSummarization:{temperature:0}},42);
      assert.equal((await aiAnalysisConfigStore.get()).llmSummarization.model,"llama3.1:8b");
      await assert.rejects(aiAnalysisConfigStore.save({intervalMinutes:99999},42),{status:400});
      const filteringRules=createConfigModuleStore("filteringRules");
      assert.equal((await filteringRules.get()).rules.R5_STABS_FOKUS.enabled,true);
      await filteringRules.update(rules=>({...rules,rules:{...rules.rules,R5_STABS_FOKUS:{...rules.rules.R5_STABS_FOKUS,enabled:false}}}),42);
      const {loadMailConfig,saveMailConfig,sanitizeMailConfigForFrontend}=await import("../services/mailConfigStore.js");
      const smtp=await loadMailConfig();
      assert.equal(smtp.host,""); assert.equal(smtp.pass,"");
      const oldHost=process.env.MAIL_HOST,oldPass=process.env.MAIL_PASSWORD;
      process.env.MAIL_HOST="legacy.invalid";process.env.MAIL_PASSWORD="legacy-password";
      try{assert.equal((await loadMailConfig()).host,"");assert.equal((await loadMailConfig()).pass,"");}
      finally{
        if(oldHost===undefined)delete process.env.MAIL_HOST;else process.env.MAIL_HOST=oldHost;
        if(oldPass===undefined)delete process.env.MAIL_PASSWORD;else process.env.MAIL_PASSWORD=oldPass;
      }
      const password="ci-smtp-secret-"+randomUUID();
      const savedSmtp=await saveMailConfig({host:"smtp.example.invalid",from:"test@example.invalid",user:"test",pass:password},42);
      assert.equal(savedSmtp.pass,password);
      assert.equal(sanitizeMailConfigForFrontend(savedSmtp).pass,undefined);
      assert.equal(sanitizeMailConfigForFrontend(savedSmtp).passwordSet,true);
      await saveMailConfig({port:465,secure:true,pass:""},42);
      assert.equal((await loadMailConfig()).pass,password);
      await assert.rejects(saveMailConfig({port:0},42),{status:400});
      await contactRegistry.withConfigDbClient(async c=>{
        const r=(await c.query("SELECT settings,revision FROM public.module_settings WHERE module='smtp'")).rows[0];
        assert.equal(r.revision,"2");assert.equal(r.settings.pass,undefined);
        const cipher=(await c.query("SELECT key_version,ciphertext FROM public.encrypted_module_secrets WHERE module='smtp'")).rows[0];
        assert.equal(cipher.key_version,1); assert.equal(cipher.ciphertext.includes(Buffer.from(password)),false);
        const audit=(await c.query("SELECT actor_id,metadata FROM public.system_audit WHERE action='smtp.update' ORDER BY (metadata->>'revision')::int")).rows;
        assert.deepEqual(audit.map(r=>[r.actor_id,r.metadata.revision,r.metadata.passwordChanged]),[["42",1,true],["42",2,false]]);
        assert.equal(JSON.stringify(audit).includes(password),false);
      });
      process.env.EINFO_DB_CONFIG_SECRET_KEY="0".repeat(64);
      try{await assert.rejects(loadMailConfig(),{status:503});await assert.rejects(saveMailConfig({port:587},42),{status:503});}
      finally{process.env.EINFO_DB_CONFIG_SECRET_KEY=env.EINFO_DB_CONFIG_SECRET_KEY;}
      assert.equal((await loadMailConfig()).port,465);
      const {cleanWebSearchConfig}=await import("../utils/webSearchConfig.mjs");
      const webStore=createConfigModuleStore("webSearch");
      const web=cleanWebSearchConfig(await webStore.get());
      assert.equal(web.enabled,false);
      await webStore.update(current=>cleanWebSearchConfig({...current,maxResults:3}),42);
      await assert.rejects(webStore.update(current=>cleanWebSearchConfig({...current,ollamaApiKey:"must-not-be-persisted"}),42),{status:400});
      const {updatePromptTemplate}=await import("../routes/promptTemplateRoutes.mjs");
      const promptStore=createConfigModuleStore("promptTemplates");
      const prompts=await promptStore.get();
      assert.equal(Object.keys(prompts).length,8);
      assert.equal(Object.keys(prompts).some(name=>/^(operations|start)_/.test(name)),false);
      await promptStore.update(raw=>updatePromptTemplate(raw,"chat_system_prompt.txt","CI prompt"),42);
      await assert.rejects(promptStore.update(raw=>updatePromptTemplate(raw,"new.txt","not allowed"),42),{status:404});
      const {applyTaskUpdates,applyGlobalModelOverride}=await import("../utils/llmTaskConfig.mjs");
      const llmStore=createConfigModuleStore("llmTasks");
      const original=await llmStore.get();
      assert.equal(original.tasks.chat.model,"gemma4:26b");
      await llmStore.update(raw=>applyTaskUpdates(raw,"chat",{model:"custom-ai:latest",temperature:0.5}),42);
      await llmStore.update(raw=>applyGlobalModelOverride(raw,"global-ai:latest"),42);
      await assert.rejects(llmStore.update(raw=>applyTaskUpdates(raw,"chat",{timeout:-1}),42),{status:400});
      assert.equal((await llmStore.get()).tasks.chat.model,"custom-ai:latest");
      const {sanitizeDatabaseSchedules,createDatabaseSchedules}=await import("../services/databaseSchedules.mjs");
      const scheduleStore=createConfigModuleStore("databaseBackupSchedule");
      assert.deepEqual(await scheduleStore.get(),sanitizeDatabaseSchedules());
      const scheduleDir=await fs.mkdtemp(path.join(os.tmpdir(),"einfo-ci-schedule-db-"));
      try{
        const service=createDatabaseSchedules({dataDir:scheduleDir,reserve:()=>()=>{}});
        const next=sanitizeDatabaseSchedules({"core:internal":{normalMinutes:30}});
        assert.deepEqual((await service.saveConfig(next,42)).config,next);
        assert.deepEqual((await createDatabaseSchedules({dataDir:scheduleDir,reserve:()=>()=>{}}).getState()).config,next);
        await assert.rejects(fs.stat(path.join(scheduleDir,"conf","database-backup-runtime-state.json")),{code:"ENOENT"});
        await contactRegistry.withConfigDbClient(async c=>{
          const row=(await c.query("SELECT actor_id,metadata FROM public.system_audit WHERE action='databaseBackupSchedule.update'")).rows[0];
          assert.equal(row.actor_id,"42");assert.equal(row.metadata.revision,1);
        });
      }finally{await fs.rm(scheduleDir,{recursive:true,force:true});}
      const {createBackupService,DEFAULT_CONFIG}=await import("../services/backupService.js");
      const fileDir=await fs.mkdtemp(path.join(os.tmpdir(),"einfo-ci-filebackup-db-"));
      try{
        await fs.mkdir(path.join(fileDir,"conf"));
        await fs.writeFile(path.join(fileDir,"conf","backup.json"),JSON.stringify({enabled:false,keep:1}));
        const files=createBackupService({dataDir:fileDir});
        assert.deepEqual(await files.loadConfig(),DEFAULT_CONFIG);
        await assert.rejects(files.saveConfig({keep:2}),{status:401});
        await Promise.all([files.saveConfig({keep:2},42),files.saveConfig({intervalMinutes:60},42)]);
        const cfg=await createBackupService({dataDir:fileDir}).loadConfig();
        assert.equal(cfg.keep,2);assert.equal(cfg.intervalMinutes,60);
        await assert.rejects(files.saveConfig({external:{enabled:true}},42),{status:400});
        assert.deepEqual(await files.loadConfig(),cfg);
        assert.equal(JSON.parse(await fs.readFile(path.join(fileDir,"conf","backup.json"))).keep,1);
        await contactRegistry.withConfigDbClient(async c=>{
          const rows=(await c.query("SELECT actor_id,metadata FROM public.system_audit WHERE action='fileBackup.update' ORDER BY (metadata->>'revision')::int")).rows;
          assert.deepEqual(rows.map(r=>[r.actor_id,r.metadata.revision]),[["42",1],["42",2]]);
        });
      }finally{await fs.rm(fileDir,{recursive:true,force:true});}
      const {createTextInputService}=await import("../routes/textInputRoutes.js");
      const textDir=await fs.mkdtemp(path.join(os.tmpdir(),"einfo-ci-textinput-db-"));
      try{
        await fs.writeFile(path.join(textDir,"textinput.json"),JSON.stringify({wordlist:{enabled:false},spellcheck:{enabled:false}}));
        const textService=createTextInputService({confDir:textDir});
        assert.equal((await textService.getConfig()).wordlist.enabled,true);
        await assert.rejects(textService.saveConfig({wordlist:{enabled:false}}),{status:401});
        await textService.saveConfig({wordlist:{enabled:false}},42);
        await textService.saveConfig({spellcheck:{lang:"de-DE"}},42);
        const cfg=await createTextInputService({confDir:textDir}).getConfig();
        assert.deepEqual(cfg,{version:1,wordlist:{enabled:false},spellcheck:{enabled:true,lang:"de-DE"}});
        await contactRegistry.withConfigDbClient(async c=>{
          const a=(await c.query("SELECT actor_id,metadata FROM public.system_audit WHERE action='textInput.update' ORDER BY (metadata->>'revision')::int")).rows;
          assert.deepEqual(a.map(r=>[r.actor_id,r.metadata.revision]),[["42",1],["42",2]]);
        });
      }finally{await fs.rm(textDir,{recursive:true,force:true});}
      const {createWhisperService}=await import("../whisperService.js");
      const speech=createWhisperService({env:{WHISPER_DIR:"/nonexistent-ci-whisper"}});
      const speechDefaults=await speech.getConfig();
      assert.equal(speechDefaults.whisper.enabled,false);
      assert.deepEqual(speechDefaults.roles,{});
      await assert.rejects(speech.applyConfig({...speechDefaults,roles:{MS:{browser:true}}}),{status:401});
      await speech.applyConfig({...speechDefaults,roles:{MS:{browser:true}}},42);
      const speechRestarted=createWhisperService({env:{WHISPER_DIR:"/nonexistent-ci-whisper"}});
      assert.deepEqual((await speechRestarted.getConfig()).roles,{MS:{browser:true,whisper:false,files:false}});
      assert.equal(speechRestarted.getStatus().status,"stopped");
      await contactRegistry.withConfigDbClient(async c=>{
        const a=(await c.query("SELECT actor_id,metadata FROM public.system_audit WHERE action='speech.update'")).rows[0];
        assert.equal(a.actor_id,"42");assert.equal(a.metadata.revision,1);
      });
      const {getPegelConfig,updatePegelConfig}=await import("../services/pegel/pegelConfig.js");
      assert.deepEqual((await getPegelConfig()).source,["ktn-abfluss","ktn-see"]);
      await assert.rejects(updatePegelConfig(v=>v),{status:401});
      await updatePegelConfig(v=>({...v,source:["ktn-abfluss"],ai:{...v.ai,includeInSimulation:true}}),42);
      assert.deepEqual((await getPegelConfig()).source,["ktn-abfluss"]);
      await contactRegistry.withConfigDbClient(async c=>{
        const a=(await c.query("SELECT actor_id,metadata FROM public.system_audit WHERE action='pegel.update'")).rows[0];
        assert.equal(a.actor_id,"42");assert.equal(a.metadata.revision,1);
      });
      const {getWeatherConfig}=await import("../services/weather/weatherConfig.js");
      const {saveSettingsAdmin,getSettingsAdmin,saveAreaAdmin}=await import("../services/weather/weatherAdmin.js");
      assert.equal((await getWeatherConfig()).area.name,"Bezirk Feldkirchen");
      await assert.rejects(saveSettingsAdmin({"openmeteo.apiKey":"test-secret"}),{status:401});
      await Promise.all([
        saveSettingsAdmin({"openmeteo.apiKey":"test-secret","ai.includeInSimulation":true},42),
        saveAreaAdmin({mode:"bbox",name:"Testgebiet",bbox:[14,46.7,14.1,46.8],gridSpacingKm:2},{actor:42}),
      ]);
      assert.equal((await getWeatherConfig()).openmeteo.apiKey,"test-secret");
      assert.equal((await getWeatherConfig()).area.name,"Testgebiet");
      const weatherAdmin=await getSettingsAdmin();
      assert.equal(weatherAdmin.apiKeySet,true);
      assert.ok(!JSON.stringify(weatherAdmin).includes("test-secret"));
      await contactRegistry.withConfigDbClient(async c=>{
        const row=(await c.query("SELECT settings,revision FROM public.module_settings WHERE module='weather'")).rows[0];
        assert.ok(!JSON.stringify(row.settings).includes("test-secret"));
        assert.equal(Number(row.revision),2);
        const secret=(await c.query("SELECT ciphertext FROM public.encrypted_module_secrets WHERE module='weather' AND name='openmeteo.apiKey'")).rows[0];
        assert.ok(Buffer.isBuffer(secret.ciphertext));
        assert.ok(!secret.ciphertext.includes(Buffer.from("test-secret")));
        const audit=(await c.query("SELECT metadata FROM public.system_audit WHERE action='weather.update'")).rows;
        assert.equal(audit.length,2);
        assert.ok(!JSON.stringify(audit).includes("test-secret"));
      });
      await saveSettingsAdmin({"openmeteo.apiKey":null},42);
      assert.equal((await getWeatherConfig()).openmeteo.apiKey,"");
      const {createScenarioTemplateStore}=await import("../services/scenarioTemplateStore.mjs");
      const templates=createScenarioTemplateStore();
      assert.equal((await templates.list()).length,4);
      const template={id:"ci_exercise",title:"CI Übung",mode:"free"};
      await assert.rejects(templates.save(template,0,null),{status:401});
      const created=await templates.save(template,0,42);
      assert.equal(created.revision,1);
      await assert.rejects(templates.save(template,0,42),{status:409});
      assert.equal((await templates.save({...template,title:"CI Bearbeitet"},1,42)).revision,2);
      await assert.rejects(templates.remove(template.id,1,42),{status:409});
      assert.equal((await templates.get(template.id)).template.title,"CI Bearbeitet");
      await templates.remove(template.id,2,42);
      assert.equal(await templates.get(template.id),null);
      await contactRegistry.withConfigDbClient(async c=>{
        assert.equal(Number((await c.query("SELECT count(*) FROM public.system_audit WHERE action LIKE 'scenario-template.%'")).rows[0].count),3);
      });
      // KI-Einstellungen: Export, Prüfung und atomarer Import (Adminpanel → KI & Chatbot).
      {
        const {createAiSettingsTransfer}=await import("../services/aiSettingsTransfer.mjs");
        const {applyTaskUpdates:setTask}=await import("../utils/llmTaskConfig.mjs");
        const transfer=createAiSettingsTransfer(),llm=createConfigModuleStore("llmTasks"),worker=createConfigModuleStore("worker");
        const revisions=async()=>contactRegistry.withConfigDbClient(async c=>Object.fromEntries((await c.query("SELECT module,revision::int FROM public.module_settings")).rows.map(r=>[r.module,r.revision])));
        const file=JSON.parse(JSON.stringify(await transfer.exportSettings()));
        const same=await transfer.preview(file);
        assert.deepEqual(same.sections.map(s=>[s.id,s.changeCount,s.error]),Object.keys(file.sections).map(id=>[id,0,null]));
        // Unveränderte Datei: keine neuen Revisionen.
        const start=await revisions();
        assert.deepEqual((await transfer.importSettings({file,sections:Object.keys(file.sections),token:same.token},42)).modules,[]);
        assert.deepEqual(await revisions(),start);
        // Zwei Abschnitte und eine neue Vorlage; nur geänderte Module erhalten eine Revision.
        file.sections.llm.tasks.chat.temperature=0.77;
        file.sections.worker.intervalMs=77000;
        file.sections.scenarioTemplates.ci_import={id:"ci_import",title:"CI Import",mode:"free"};
        const {getKeywordsFromDb,saveKeywordsToDb}=await import("../services/postgisKeywordsStore.js"),keywords=await getKeywordsFromDb();
        file.sections.geoKeywords.geoKeywords=[...keywords.geoKeywords,"hydrant"];
        const sections=["llm","worker","geoKeywords","scenarioTemplates"],checked=await transfer.preview(file);
        assert.deepEqual(checked.sections.filter(s=>s.changeCount).map(s=>s.id),sections);
        const done=await transfer.importSettings({file,sections,token:checked.token},42);
        assert.deepEqual([done.modules,done.templates],[["llmTasks","worker"],["ci_import"]]);
        assert.equal((await llm.get()).tasks.chat.temperature,0.77);
        assert.equal((await worker.get()).intervalMs,77000);
        assert.deepEqual(await getKeywordsFromDb(),{...keywords,geoKeywords:[...keywords.geoKeywords,"hydrant"]});
        const after=await revisions();
        assert.deepEqual(Object.keys(after).filter(m=>after[m]!==start[m]).sort(),["llmTasks","worker"]);
        await assert.rejects(transfer.importSettings({file,sections,token:checked.token},42),{status:409});
        // Fehler im letzten Schritt (Vorlage inzwischen geändert) rollt auch die bereits geschriebenen Module zurück.
        file.sections.worker.intervalMs=99000;
        file.sections.geoKeywords.geoKeywords=["falsch"];
        file.sections.scenarioTemplates.ci_import.title="x".repeat(201);
        const broken=await transfer.preview(file);
        assert.match(broken.sections.find(s=>s.id==="scenarioTemplates").error,/ci_import/);
        await assert.rejects(transfer.importSettings({file,sections,token:broken.token},42),{status:400,message:/ci_import/});
        assert.equal((await worker.get()).intervalMs,77000);
        assert.equal((await getKeywordsFromDb()).geoKeywords.at(-1),"hydrant");
        assert.deepEqual(await revisions(),after);
        await saveKeywordsToDb(keywords);
        await llm.update(raw=>setTask(raw,"chat",{temperature:0.5}),42);
        await templates.remove("ci_import",1,42);
        await contactRegistry.withConfigDbClient(async c=>{
          const rows=(await c.query("SELECT metadata FROM public.system_audit WHERE action='aiSettings.import' ORDER BY recorded_at")).rows;
          assert.deepEqual(rows.map(r=>r.metadata.modules),[[],["llmTasks","worker"]]);
        });
      }
      const themeStore=createUiThemeStore();
      const theme=await themeStore.get();
      assert.equal(theme.colors.col_new,"#e11d00");
      const newTheme={...theme,colors:{...theme.colors,col_new:"#123456"}};
      assert.equal((await themeStore.save(newTheme,"ci-admin")).colors.col_new,"#123456");
      assert.equal((await themeStore.get()).colors.col_new,"#123456");
      await themeStore.save({...newTheme,watermark:{...theme.watermark,opacity:2}},"ci-admin");
      assert.equal((await themeStore.get()).watermark.opacity,1);
      await assert.rejects(themeStore.save(newTheme,""),{status:401});
      await contactRegistry.withConfigDbClient(async c=>{
        assert.equal((await c.query("SELECT revision,changed_by FROM public.module_settings WHERE module='uiTheme'")).rows[0].revision,"2");
        await assert.rejects(c.query("UPDATE public.module_defaults SET settings='{}' WHERE module='uiTheme'"),{code:"42501"});
        await assert.rejects(c.query("DELETE FROM public.module_settings WHERE module='uiTheme'"),{code:"42501"});
        const audit=(await c.query("SELECT actor_id,metadata FROM public.system_audit WHERE action='ui-theme.update' ORDER BY (metadata->>'revision')::int")).rows;
        assert.deepEqual(audit.map(a=>[a.actor_id,a.metadata.revision]),[["ci-admin",1],["ci-admin",2]]);
        const typeAudit=(await c.query("SELECT actor_id,metadata FROM public.system_audit WHERE action='incident-type.add'")).rows;
        assert.equal(typeAudit.length,1);
        assert.equal(typeAudit[0].actor_id,"ci-admin");
        assert.equal(typeAudit[0].metadata.name.toLowerCase(),"test-einsatz");
        assert.equal(typeAudit[0].metadata.sortOrder,6);
        await c.query("DELETE FROM public.incident_types WHERE lower(name)='test-einsatz'");
      });
    }finally{
      await contactRegistry.pauseAndDrain();
      for(const [key,value] of Object.entries(savedEnv)){
        if(value===undefined)delete process.env[key];else process.env[key]=value;
      }
    }
    const targets = readDatabaseBootstrap(env);
    registry = createDatabaseRegistry({Pool:pg.Pool,loadTargets:()=>targets});
    assert.equal((await registry.withCoreDbClient(c=>c.query("SHOW jit"))).rows[0].jit,"off","Board-Abfrage: JIT-Übersetzung dauert länger als das SQL-Zeitlimit");
    const {createWeatherAlertRepository}=await import("../services/weather/weatherAlertRepository.mjs");
    const weatherReceipts=createWeatherAlertRepository({read:registry.withCoreDbClient,transaction:registry.coreTransaction});
    const warning={revision:"a".repeat(64),end:new Date(Date.now()+3600e3).toISOString()};
    const claimStart=performance.now();
    const claims=await Promise.all(Array.from({length:20},()=>weatherReceipts.record("ci-weather-user",[warning],{read:false})));
    console.log("AI load: 20 concurrent weather receipt claims in",Math.round(performance.now()-claimStart),"ms");
    assert.equal(claims.flat().length,1,"only one window can claim sound");
    assert.equal((await weatherReceipts.receipts("ci-weather-user",[warning.revision])).length,1);
    assert.equal((await weatherReceipts.receipts("ci-other-user",[warning.revision])).length,0);
    await weatherReceipts.record("ci-weather-user",[warning],{read:true});
    const [persisted]=await weatherReceipts.receipts("ci-weather-user",[warning.revision]);
    assert.ok(persisted.read_at && persisted.sounded_at);
    assert.deepEqual(await weatherReceipts.record("ci-weather-user",[warning],{read:false}),[]);
    const altered={...warning,revision:"b".repeat(64)};
    await weatherReceipts.record("ci-weather-user",[altered],{read:true});
    assert.deepEqual(await weatherReceipts.record("ci-weather-user",[altered],{read:false}),[]);
    const count = async (client,table)=>Number((await client.query(`SELECT count(*) FROM ${table}`)).rows[0].count);
    await registry.withCoreDbClient(async c=>{
      assert.equal(await count(c,"public.einfo_etb"),0);
      assert.equal(await count(c,"public.einfo_etb_candidates"),0);
      assert.equal((await c.query("SELECT to_regclass('public.contacts') AS t")).rows[0].t,null);
      await assert.rejects(c.query("UPDATE einfo_meta.database_identity SET schema_version=2"),{code:"42501"});
      await assert.rejects(c.query("CREATE TABLE public.unauthorized(id int)"),{code:"42501"});
    });
    await registry.withConfigDbClient(async c=>{
      assert.equal(await count(c,"public.unit_templates"),62);
      assert.equal(await count(c,"public.incident_types"),6);
      assert.equal(await count(c,"public.roles"),6);
      assert.equal(await count(c,"public.group_locations"),4);
      assert.equal(await count(c,"public.einfo_chatbot_config"),2);
      assert.equal(await count(c,"public.einfo_etb_rules"),1);
      assert.equal((await c.query("SELECT to_regclass('public.einfo_etb') AS t")).rows[0].t,null);
      await c.query("UPDATE public.unit_templates SET crew=0 WHERE id='KLFA-1'");
    });
    await registry.withGeoDbClient(async c=>{
      assert.equal(await count(c,"einfo_local.web_places"),0);
      assert.equal((await c.query("SELECT public.ST_SRID(public.ST_SetSRID(public.ST_Point(14,46),4326)) AS srid")).rows[0].srid,4326);
    });
    for (const role of DATABASE_ROLES) {
      for (const other of DATABASE_ROLES.filter(r=>r!==role)) {
        const t = targets[role];
        const cross = new pg.Client({host:t.host,port:t.port,database:databaseName(other),user:t.user,password:t.password});
        try { await assert.rejects(cross.connect(),{code:"42501"}); }
        finally { await cross.end().catch(()=>{}); }
      }
    }
    chatbot=createDatabaseRegistry({Pool:pg.Pool,roles:["geo","config"],
      loadTargets:()=>readDatabaseBootstrap(chatbotDatabaseEnvironment(env),["geo","config"])});
    await chatbot.withConfigDbClient(async c=>{
      assert.equal(await count(c,"public.chatbot_geo_keywords"),2);
      await assert.rejects(c.query("SELECT key,value FROM public.einfo_chatbot_config"),{code:"42501"});
      await assert.rejects(c.query("SELECT * FROM public.contacts"),{code:"42501"});
      assert.equal(await count(c,"public.chatbot_unit_templates"),62);
      const behavior=(await c.query("SELECT settings FROM public.chatbot_behavior_config")).rows[0].settings;
      assert.equal(behavior.ragTopK,5);
      assert.equal((await c.query("SELECT has_table_privilege(current_user,'public.chatbot_behavior_config','UPDATE') AS allowed")).rows[0].allowed,false);
      await assert.rejects(c.query("UPDATE public.chatbot_behavior_config SET settings='{}'"),{code:"55000"});
      await assert.rejects(c.query("UPDATE public.module_settings SET settings='{}' WHERE module='chatbotBehavior'"),{code:"42501"});

      await assert.rejects(c.query("SELECT * FROM public.unit_templates"),{code:"42501"});
      await assert.rejects(c.query("UPDATE public.chatbot_unit_templates SET mannschaft=5"),{code:"42501"});
      await assert.rejects(c.query("UPDATE public.einfo_chatbot_config SET value='[]'"),{code:"42501"});
      await assert.rejects(c.query("UPDATE public.chatbot_geo_keywords SET value='[]'"),err=>["42501","55000"].includes(err.code));
      assert.deepEqual((await c.query("SELECT enabled,situation,simulation FROM public.chatbot_pegel_policy")).rows[0],
        {enabled:true,situation:true,simulation:true});
      assert.equal((await c.query("SELECT has_table_privilege(current_user,'public.chatbot_pegel_policy','UPDATE') AS allowed")).rows[0].allowed,false);
      assert.deepEqual((await c.query("SELECT enabled,situation,simulation FROM public.chatbot_weather_policy")).rows[0],
        {enabled:true,situation:true,simulation:true});
      assert.equal((await c.query("SELECT has_table_privilege(current_user,'public.chatbot_weather_policy','UPDATE') AS allowed")).rows[0].allowed,false);
      assert.equal(await count(c,"public.chatbot_scenario_templates"),4);
      await assert.rejects(c.query("SELECT * FROM public.scenario_templates"),{code:"42501"});
      await assert.rejects(c.query("DELETE FROM public.chatbot_scenario_templates"),{code:"42501"});
      await assert.rejects(c.query("SELECT 1 FROM public.chatbot_experimental_scenarios"),{code:"42P01"});
      const templates=(await c.query("SELECT settings FROM public.chatbot_prompt_templates")).rows[0].settings;
      assert.equal(templates["chat_system_prompt.txt"],"CI prompt");
      assert.equal((await c.query("SELECT has_table_privilege(current_user,'public.chatbot_prompt_templates','UPDATE') AS allowed")).rows[0].allowed,false);
      await assert.rejects(c.query("UPDATE public.chatbot_prompt_templates SET settings='{}'"),err=>["42501","55000"].includes(err.code));
      const llm=(await c.query("SELECT settings FROM public.chatbot_llm_tasks")).rows[0].settings;
      assert.equal(llm.tasks.chat.model,"custom-ai:latest");
      assert.equal((await c.query("SELECT has_table_privilege(current_user,'public.chatbot_llm_tasks','UPDATE') AS allowed")).rows[0].allowed,false);
      await assert.rejects(c.query("UPDATE public.chatbot_llm_tasks SET settings='{}'"),err=>["42501","55000"].includes(err.code));
      const web=(await c.query("SELECT settings FROM public.chatbot_web_config")).rows[0].settings;
      assert.equal(web.maxResults,3);assert.equal(web.ollamaApiKey,undefined);
      assert.equal((await c.query("SELECT has_table_privilege(current_user,'public.chatbot_web_config','UPDATE') AS allowed")).rows[0].allowed,false);
      const analysisRows=(await c.query("SELECT module,settings FROM public.chatbot_analysis_config ORDER BY module")).rows;
      assert.deepEqual(analysisRows.map(r=>r.module),["aiAnalysis","filteringRules"]);
      assert.equal(analysisRows[0].settings.intervalMinutes,0);
      assert.equal(analysisRows[0].settings.llmSummarization.temperature,0);
      assert.equal(analysisRows[1].settings.rules.R5_STABS_FOKUS.enabled,false);
      assert.equal((await c.query("SELECT has_table_privilege(current_user,'public.chatbot_analysis_config','UPDATE') AS allowed")).rows[0].allowed,false);
      const options=(await c.query("SELECT settings FROM public.chatbot_postgis_options")).rows[0].settings;
      assert.equal(options.logSql,true);
      assert.equal(options.availability.okTtlMs,1234);
      assert.equal(options.password,undefined);
      assert.equal(options.schema,undefined);
      assert.equal((await c.query("SELECT has_table_privilege(current_user,'public.chatbot_postgis_options','UPDATE') AS allowed")).rows[0].allowed,false);
      await assert.rejects(c.query("SELECT * FROM public.module_settings"),{code:"42501"});
      await assert.rejects(c.query("SELECT * FROM public.encrypted_module_secrets"),{code:"42501"});
    });
    const {createAiGeoKnowledge}=await import("../services/aiGeoKnowledge.mjs");
    const geoKnowledge=createAiGeoKnowledge({withClient:registry.withGeoDbClient});
    const geoRequest=randomUUID(),geoActor={id:"ci-geo-user",roles:["S3"]};
    const geoArgs={requestId:geoRequest,action:"geo.store",actor:geoActor,role:"S3",parameters:{subject:"CI Geo Wissen",content:"CI",latitude:46.5,longitude:14.2}};
    const geoStored=await geoKnowledge.apply(geoArgs);
    assert.equal(geoStored.knowledge.id,geoRequest);
    assert.equal((await geoKnowledge.apply(geoArgs)).knowledge.id,geoRequest);
    assert.ok((await geoKnowledge.list({bbox:[14,46,15,47]})).some(x=>x.id===geoRequest));
    assert.ok(!(await geoKnowledge.list({bbox:[10,40,11,41]})).some(x=>x.id===geoRequest));
    await assert.rejects(geoKnowledge.apply({...geoArgs,requestId:randomUUID()}),{status:409});
    await assert.rejects(geoKnowledge.apply({requestId:randomUUID(),action:"geo.correct",targetId:geoRequest,actor:{id:"other"},role:"S3",parameters:{content:"x"},revision:0}),{status:409});
    const changedGeo=await geoKnowledge.apply({requestId:randomUUID(),action:"geo.correct",targetId:geoRequest,actor:geoActor,role:"S3",parameters:{content:"Korrigiert"},revision:0});
    assert.equal(changedGeo.knowledge.revision,1);
    assert.equal((await geoKnowledge.history(geoRequest)).length,2);
    await chatbot.withGeoDbClient(async c=>{
      assert.ok((await c.query("SELECT id FROM einfo_local.ai_knowledge WHERE id=$1",[geoRequest])).rowCount===1);
      await assert.rejects(c.query("UPDATE einfo_local.ai_knowledge SET content='unzulässig'"),{code:"42501"});
      await assert.rejects(c.query("SELECT einfo_local.write_ai_knowledge($1,$2,$3,$4,$5,$6::jsonb,$7)",[randomUUID(),"geo.forget",geoRequest,geoActor.id,"S3","{}",1]),{code:"42501"});
      assert.equal(await count(c,"einfo_local.web_places"),0);
      await assert.rejects(c.query("INSERT INTO einfo_local.web_places(street,lat,lon,geom) VALUES('CI',46,14,public.ST_SetSRID(public.ST_MakePoint(14,46),4326))"),{code:"42501"});
      const args=["CI","CI-Straße","1","9560","CI","CI-Straße 1",null,46.5,14.2,"manual",null,null,"CI"];
      await c.query("SELECT einfo_local.confirm_web_place($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)",args);
      assert.equal(await count(c,"einfo_local.web_places"),1);
      await assert.rejects(c.query("UPDATE einfo_local.web_places SET lat=47"),{code:"42501"});
      await assert.rejects(c.query("DELETE FROM einfo_local.web_places"),{code:"42501"});
      await assert.rejects(c.query("SELECT einfo_local.confirm_web_place($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)",[...args.slice(0,7),91,...args.slice(8)]),{code:"22023"});
      await assert.rejects(c.query("CREATE TABLE public.unauthorized(id int)"),{code:"42501"});
    });
    for(const read of [chatbot.withConfigDbClient,chatbot.withGeoDbClient]){
      await read(async client=>{
        const rights=await client.query("SELECT has_function_privilege(current_user,'einfo_meta.switch_maintenance_lease(uuid,boolean)','EXECUTE') AS may_switch, has_table_privilege(current_user,'einfo_meta.maintenance_gate','UPDATE') AS may_write");
        assert.deepEqual(rights.rows,[{may_switch:false,may_write:false}]);
      });
    }
    await assert.rejects(chatbot.withCoreDbClient(()=>assert.fail("no Core access")),/nicht freigegeben/);
    const importer = new pg.Client({host:targets.geo.host,port:targets.geo.port,
      database:"einfo_geo",user:env.EINFO_DB_IMPORT_USER,password:env.EINFO_DB_IMPORT_PASSWORD});
    try{
      await importer.connect();
      assert.equal((await importer.query("SELECT einfo_meta.maintenance_idle() AS idle")).rows[0].idle,true);
      await assert.rejects(importer.query("SELECT einfo_meta.switch_maintenance_lease($1,true)",[randomUUID()]),{code:"42501"});
      assert.equal((await importer.query("SELECT logical_role FROM einfo_meta.database_identity")).rows[0].logical_role,"geo");
      await importer.query("CREATE TABLE einfo.architecture_ci_import(id int)");
      await importer.query("INSERT INTO einfo.architecture_ci_import VALUES(1)");
      await assert.rejects(importer.query("DROP TABLE einfo_local.web_places"),{code:"42501"});
      await assert.rejects(importer.query("UPDATE einfo_meta.database_identity SET schema_version=2"),{code:"42501"});
      await registry.withGeoDbClient(async c=>assert.equal(await count(c,"einfo.architecture_ci_import"),1));
      await chatbot.withGeoDbClient(async c=>{
        assert.equal(await count(c,"einfo.architecture_ci_import"),1);
        await assert.rejects(c.query("UPDATE einfo.architecture_ci_import SET id=2"),{code:"42501"});
      });
      // Real PostGIS geometry/array query: fixture committed nowhere; only the
      // importer transaction sees these temporary test definitions.
      await importer.query("BEGIN");
      try{
        await importer.query(`CREATE TABLE einfo.hydro_basins(basin_id text PRIMARY KEY,geom geometry(Polygon,4326));
          INSERT INTO einfo.hydro_basins VALUES
            ('target',ST_MakeEnvelope(14,46,15.2,47,4326)),
            ('up',ST_MakeEnvelope(13,46,14,47,4326)),
            ('unrelated',ST_MakeEnvelope(15.2,46,16,47,4326));
          CREATE FUNCTION einfo.hydro_basin_at(double precision,double precision) RETURNS text
            LANGUAGE sql STABLE AS $$ SELECT basin_id FROM einfo.hydro_basins
              WHERE ST_Covers(geom,ST_SetSRID(ST_MakePoint($1,$2),4326)) ORDER BY basin_id LIMIT 1 $$;
          CREATE FUNCTION einfo.hydro_upstream_ids(text) RETURNS TABLE(upstream_basin_id text)
            LANGUAGE sql STABLE AS $$ SELECT $1 UNION SELECT 'up' WHERE $1='target' $$;`);
        const {readUpstreamPegelKeys}=await import("../services/pegel/pegelAreas.js");
        const scoped=await readUpstreamPegelKeys([14.1,46.1,15,46.9],[
          {key:"upstream",point:[13.5,46.5]},
          {key:"same-basin",point:[15.1,46.5]},
          {key:"unrelated",point:[15.5,46.5]}
        ],{pool:importer});
        assert.deepEqual(scoped,{available:true,keys:["upstream"]});
      }finally{await importer.query("ROLLBACK");}

    }finally{await importer.end();}
    // AP4 payload boundary uses the pre-provisioned Core relational schema.
    // No production runtime grants until the corresponding module cutover.
    const payloadDir=await fs.mkdtemp(path.join(process.env.EINFO_TEST_TMPDIR||os.tmpdir(),"einfo-ap4-core-"));
    const scenarioId="ap4-test-"+randomUUID(),otherScenario="ap4-test-"+randomUUID(),taskId=randomUUID();
    let rollbackNext=false,observedQueries=null;
    const transaction=async fn=>{
      const owner=await connectOwner("einfo_core");
      try{
        await owner.query("BEGIN");
        if(observedQueries!==null){
          const query=owner.query.bind(owner);
          owner.query=(...args)=>{observedQueries++;return query(...args);};
        }
        const result=await fn(owner);
        if(rollbackNext){rollbackNext=false;throw Error("injected before commit");}
        await owner.query("COMMIT");
        return result;
      }catch(error){
        await owner.query("ROLLBACK").catch(()=>{});
        throw error;
      }finally{await owner.end();}
    };
    try{
      const scenarios=createOperationalScenarios({transaction});
      const actor={id:42,label:"CI",roles:["S3"]};
      const startParams={id:"ap4-scenario-"+randomUUID(),generation:randomUUID(),title:"CI Szenario",stab:"CI",exercise:true,actor};
      assert.equal((await scenarios.read()).active,false);
      const secondStart={...startParams,id:"ap4-scenario-"+randomUUID(),generation:randomUUID()};
      rollbackNext=true;
      await assert.rejects(scenarios.start(startParams),/injected before commit/);
      assert.equal((await scenarios.read()).active,false);
      assert.equal(await transaction(owner=>count(owner,"public.einfo_etb")),0);
      const starts=await Promise.allSettled([scenarios.start(startParams),scenarios.start(secondStart)]);
      assert.equal(starts.filter(s=>s.status==="fulfilled").length,1);
      assert.equal(starts.find(s=>s.status==="rejected").reason.status,409);
      const active=starts[0].status==="fulfilled"?startParams:secondStart;
      assert.equal((await scenarios.start(active)).generation,active.generation);
      const startEtb=(await transaction(owner=>owner.query("SELECT * FROM public.einfo_etb WHERE scenario_id=$1",[active.id]))).rows;
      assert.equal(startEtb.length,1);
      assert.equal(startEtb[0].id,active.generation);
      assert.equal(startEtb[0].request_payload.lifecycleStartedAt,new Date((await scenarios.read()).started_at).toISOString());
      assert.equal(startEtb[0].sender,"S3 – CI");
      const {createEtbService}=await import("../utils/einsatztagebuch.mjs");
      const sqlEtb=createEtbService({withTransaction:transaction});
      const etbUser={id:actor.id,role:"S3",displayName:"CI"};
      const manualEtbRollback={scenarioId:active.id,requestId:randomUUID(),information:"CI rollback"};
      rollbackNext=true;
      await assert.rejects(sqlEtb.add(manualEtbRollback,etbUser,active),/injected before commit/);
      assert.equal(await transaction(owner=>count(owner,"public.einfo_etb")),1);
      // Editing visible event_time must not move the immutable start boundary.
      const editStart={scenarioId:active.id,revision:0,direction:"intern",sender:"S3 – CI",information:startEtb[0].information,notes:"",
        eventTime:new Date(Date.parse(startEtb[0].request_payload.lifecycleStartedAt)-60000).toISOString()};
      const editedStart=await sqlEtb.edit(active.generation,editStart,etbUser,active);
      assert.equal(editedStart.entry.revision,1);
      assert.equal(await sqlEtb.writable(),true);
      await sqlEtb.edit(active.generation,{...editStart,revision:1,eventTime:null},etbUser,active);
      const immutableStart=(await transaction(c=>c.query("SELECT request_payload,event_time,revision FROM public.einfo_etb WHERE id=$1",[active.generation]))).rows[0];
      assert.equal(immutableStart.event_time,null);
      assert.equal(immutableStart.revision,2);
      assert.deepEqual(immutableStart.request_payload,startEtb[0].request_payload);
      assert.equal(await sqlEtb.writable(),true);
      // Productive ETB batch repository: mixed policies and exact replay,
      // operated only under the active generation and ETB transaction lock.
      rollbackNext=true;
      await assert.rejects(scenarios.withActive(active,async({client})=>{
        await client.query("SELECT pg_advisory_xact_lock(71356,31)");
        const at=new Date().toISOString(),window={generation:active.generation};
        const events=Array.from({length:12},(_,i)=>({key:"ci-batch:"+i,rule:["message.in","task.created","task.completed"][i%3],eventTime:at,
          direction:"intern",address:"",information:"CI "+i,sender:"S3"}));
        const context={scenarioId:active.id,stab:"CI",einsatztitel:"CI"};
        const policy={"message.in":"auto","task.created":"proposal","task.completed":"off"};
        assert.equal(await publishEtbSourceBatch(client,context,events,policy,window,1),12);
        assert.equal(await publishEtbSourceBatch(client,context,events,policy,window,1),0);
        const entries=(await client.query("SELECT nr,information FROM public.einfo_etb WHERE scenario_id=$1 ORDER BY nr",[active.id])).rows;
        assert.deepEqual(entries.slice(1).map(row=>[row.nr,row.information]),[[2,"CI 0"],[3,"CI 3"],[4,"CI 6"],[5,"CI 9"]]);
        const candidates=(await client.query("SELECT status,count(*)::int AS count FROM public.einfo_etb_candidates WHERE scenario_id=$1 GROUP BY status ORDER BY status",[active.id])).rows;
        assert.deepEqual(candidates,[{status:"automatic",count:4},{status:"ignored",count:4},{status:"pending",count:4}]);
      }),/injected before commit/);
      assert.equal(await transaction(owner=>count(owner,"public.einfo_etb_candidates")),0);

      await assert.rejects(scenarios.start({...active,title:"wrong"}),{status:409});
      await assert.rejects(scenarios.withActive({...active,generation:randomUUID()},()=>assert.fail()),{status:409});
      const useNumber=(kind,abort=false)=>scenarios.withActive(active,async({client,next})=>{
        const nr=await next(kind);
        if(abort)throw Error("rollback sequence");
        if(kind==="incident")await client.query("INSERT INTO public.incidents(scenario_id,human_id,title,column_id,sort_order) VALUES($1,$2,'CI','neu',0)",[active.id,nr]);
        if(kind==="gz")await client.query("INSERT INTO public.protocol_entries(scenario_id,gz,event_at,direction,sender,content,status,created_by,created_by_label) VALUES($1,$2,now(),'intern','CI','CI','open','ci','CI')",[active.id,nr]);
        return nr;
      });
      await assert.rejects(useNumber("gz",true),/rollback sequence/);
      const numbers=await Promise.all(Array.from({length:8},()=>useNumber("gz")));
      assert.deepEqual(numbers.sort((a,b)=>a-b),[1,2,3,4,5,6,7,8]);
      assert.equal(await useNumber("incident"),1);
      const incidents=createOperationalIncidents({scenarios,transaction});
      const incidentInput={title:"Brand",columnId:"neu",sortOrder:1,latitude:46.6,longitude:14.3,details:{alarm:"Test"}};
      const incidentCreate={scope:active,id:randomUUID(),actor,input:incidentInput};
      rollbackNext=true;
      await assert.rejects(incidents.create(incidentCreate),/injected before commit/);
      const [incident1,incident2]=await Promise.all([incidents.create(incidentCreate),incidents.create(incidentCreate)]);
      assert.equal(incident1.incident.human_id,2);
      assert.equal(incident1.incident.id,incident2.incident.id);
      assert.equal([incident1,incident2].filter(i=>i.replayed).length,1);
      await assert.rejects(incidents.create({...incidentCreate,input:{...incidentInput,title:"anders"}}),{status:409});
      await assert.rejects(incidents.create({...incidentCreate,actor:{id:"other",label:"Other"}}),{status:403});
      await assert.rejects(incidents.create({...incidentCreate,id:randomUUID(),input:{...incidentInput,latitude:91}}),{status:400});
      const incidentEdit={...incidentCreate,expectedRevision:0,input:{...incidentInput,columnId:"erledigt"}};
      const incidentEdits=await Promise.allSettled([incidents.revise(incidentEdit),incidents.revise(incidentEdit)]);
      assert.equal(incidentEdits.filter(x=>x.status==="fulfilled").length,1);
      assert.equal(incidentEdits.find(x=>x.status==="rejected").reason.status,409);
      assert.ok(incidentEdits.find(x=>x.status==="fulfilled").value.closed_at);
      assert.equal((await incidents.create(incidentCreate)).incident.revision,1);
      assert.equal((await incidents.revise({...incidentEdit,expectedRevision:1,input:{...incidentInput,columnId:"in-bearbeitung"}})).closed_at,null);
      const ih=await incidents.history({scenarioId:active.id,id:incidentCreate.id});
      assert.deepEqual(ih.map(x=>[x.revision,x.snapshot.human_id,x.snapshot.column_id]),[[0,2,"neu"],[1,2,"erledigt"],[2,2,"in-bearbeitung"]]);
      assert.equal((await incidents.list({scenarioId:active.id})).length,2);
      assert.deepEqual(await incidents.list({scenarioId:otherScenario}),[]);
      await assert.rejects(incidents.history({scenarioId:otherScenario,id:incidentCreate.id}),{status:404});
      const units=createOperationalUnits({scenarios,transaction});
      for(const unitId of ["unit-1","unit-2"])await units.register({scope:active,unitId,actor,input:{label:unitId,organization:"CI",crew:5,status:"available"}});
      const resources=createOperationalResourceState({scenarios,transaction});
      const future="2026-12-04T15:00:00Z",now="2026-12-04T14:00:00Z";
      const availabilityCommand={scope:active,actor,unitId:"unit-1",available:false,reason:"Wartung",until:future};
      await resources.setUnitAvailability(availabilityCommand);
      const getResources=at=>resources.list({scenarioId:active.id,at});
      assert.equal((await getResources(now)).find(r=>r.unit_id==="unit-1").effective_available,false);
      assert.equal((await getResources(future)).find(r=>r.unit_id==="unit-1").effective_available,true);
      await resources.setGroupStatus({scope:active,actor,organization:"CI",available:false,reason:"Wartung",alerted:true});
      assert.ok((await getResources(future)).every(r=>!r.effective_available&&r.group_alerted));
      await resources.setGroupStatus({scope:active,actor,organization:"CI",available:true});
      assert.ok((await getResources(future)).every(r=>r.effective_available&&r.group_alerted));
      // Group availability is a bulk member command, including a repeated
      // "available" command after an individual member was disabled.
      await resources.setUnitAvailability({...availabilityCommand,until:null});
      await resources.setGroupStatus({scope:active,actor,organization:"CI",alerted:false});
      assert.equal((await getResources(now)).find(r=>r.unit_id==="unit-1").unit_available,false);
      await resources.setGroupStatus({scope:active,actor,organization:"CI",available:true});
      assert.ok((await getResources(now)).every(r=>r.unit_available));
      await resources.setGroupStatus({scope:active,actor,organization:"CI",available:false,reason:"Wartung",until:future});
      assert.ok((await getResources(now)).every(r=>!r.unit_available&&!r.group_available&&r.unavailable_reason==="Wartung"&&r.group_unavailable_reason==="Wartung"));
      assert.deepEqual((await resources.groups({scenarioId:active.id,at:now})).map(g=>[g.organization_label,g.available,g.unavailable_until.toISOString(),g.alerted]),[["CI",false,future.replace("Z",".000Z"),false]]);
      assert.ok((await resources.groups({scenarioId:active.id,at:future})).every(g=>g.available&&g.unavailable_until===null));
      const batchAlert={scope:active,actor,changes:[{organization:"CI",alerted:true}]};
      // Actual SQL must preserve both raw group availability and all members'
      // independent status. No-op replay must not produce another audit row.
      const groupAuditCount=async()=>Number((await transaction(c=>c.query(
        "SELECT count(*) AS n FROM public.operational_audit WHERE scenario_id=$1 AND entity_type='group' AND entity_id='CI' AND action='status'",[active.id]))).rows[0].n);
      const beforeGroupAudit=await groupAuditCount();
      const changedGroups=await resources.setGroupAlerts(batchAlert);
      assert.equal(changedGroups.length,1);
      assert.equal(changedGroups[0].available,false);
      assert.equal(changedGroups[0].unavailable_until.toISOString(),future.replace("Z",".000Z"));
      assert.ok((await getResources(now)).every(r=>!r.unit_available&&r.group_alerted));
      assert.deepEqual(await resources.setGroupAlerts(batchAlert),[]);
      assert.equal(await groupAuditCount(),beforeGroupAudit+1);
      await assert.rejects(resources.setGroupAlerts({...batchAlert,changes:[{organization:"CI",alerted:false},{organization:"missing",alerted:true}]}),{status:404});
      assert.equal((await resources.groups({scenarioId:active.id,at:now}))[0].alerted,true);
      await resources.setGroupAlerts({...batchAlert,changes:[{organization:"CI",alerted:false}]});

      assert.deepEqual(await resources.groups({scenarioId:otherScenario,at:now}),[]);
      await resources.setGroupStatus({scope:active,actor,organization:"CI",available:true});
      const position={scope:active,actor,unitId:"unit-1",channel:"override",source:"manual",recordedAt:"2026-12-04T12:00:00Z",lat:46.7,lon:14.1};
      assert.equal((await resources.recordPosition(position)).replayed,false);
      assert.equal((await resources.recordPosition(position)).replayed,true);
      await assert.rejects(resources.recordPosition({...position,lat:46.9}),{status:409});
      const gps={...position,channel:"gps",source:"gps",lat:46.8,lon:14.2};
      await resources.recordPosition(gps);
      assert.equal((await getResources(now)).find(r=>r.unit_id==="unit-1").position_source,"gps");
      await resources.recordPosition({...gps,recordedAt:"2026-12-04T13:00:00Z",lat:null,lon:null});
      assert.equal((await getResources(now)).find(r=>r.unit_id==="unit-1").position_source,"manual");
      await resources.recordPosition({...gps,recordedAt:"2026-12-04T12:30:00Z"});
      assert.equal((await getResources(now)).find(r=>r.unit_id==="unit-1").position_source,"manual");
      await resources.recordPosition({...position,recordedAt:"2026-12-04T13:30:00Z",lat:null,lon:null});
      assert.equal((await getResources(now)).find(r=>r.unit_id==="unit-1").latitude,null);
      assert.equal((await resources.positionHistory({scenarioId:active.id,unitId:"unit-1"})).length,5);
      const batch={scope:active,actor,positions:[{unitId:"unit-2",lat:46.8,lon:14.2}],recordedAt:"2026-12-04T13:40:00Z"};
      assert.deepEqual(await resources.recordGpsBatch(batch),{updated:1});
      assert.equal((await getResources(now)).find(r=>r.unit_id==="unit-2").position_source,"gps");
      assert.deepEqual(await resources.recordGpsBatch(batch),{updated:0,stale:true});
      assert.deepEqual(await resources.recordGpsBatch({...batch,recordedAt:"2026-12-04T13:39:00Z",positions:[]}),{updated:0,stale:true});
      assert.deepEqual(await resources.recordGpsBatch({...batch,recordedAt:"2026-12-04T13:41:00Z",positions:[]}),{updated:1});
      assert.equal((await getResources(now)).find(r=>r.unit_id==="unit-2").latitude,null);
      assert.deepEqual(await resources.list({scenarioId:otherScenario,at:now}),[]);
      await assert.rejects(resources.recordPosition({...position,scope:{id:otherScenario,generation:active.generation}}),{status:409});
      await assert.rejects(resources.recordPosition({...position,incidentId:randomUUID()}),{status:404});
      const targetCard=(await incidents.create({...incidentCreate,id:randomUUID(),input:{...incidentInput,title:"Ziel"}})).incident;
      const transfer={scope:active,actor,unitIds:["unit-1","unit-2"],targetId:targetCard.id,expectedSources:{"unit-1":null,"unit-2":null}};
      await resources.setUnitAvailability({scope:active,actor,unitId:"unit-1",available:false,reason:"Wartung"});
      await assert.rejects(units.transfer(transfer),{status:409});
      await resources.setUnitAvailability({scope:active,actor,unitId:"unit-1",available:true});
      await resources.setGroupStatus({scope:active,actor,organization:"CI",available:false,reason:"Wartung"});
      await assert.rejects(units.transfer(transfer),{status:409});
      await resources.setGroupStatus({scope:active,actor,organization:"CI",available:true});
      assert.ok((await units.list({scenarioId:active.id})).every(x=>x.incident_id===null));
      rollbackNext=true;
      await assert.rejects(units.transfer(transfer),/injected before commit/);
      assert.ok((await units.list({scenarioId:active.id})).every(x=>x.incident_id===null));
      await assert.rejects(units.transfer({...transfer,expectedSources:{"unit-1":null,"unit-2":incidentCreate.id}}),{status:409});
      // Assignment clears pending group alarm and only the manual location,
      // never GPS. Both side effects must roll back with the board.
      const overrideTime=new Date(Math.max(Date.now(),Date.parse("2026-12-04T13:30:00Z")+1));
      await resources.recordPosition({...position,recordedAt:overrideTime});
      await resources.setGroupStatus({scope:active,actor,organization:"CI",alerted:true});
      rollbackNext=true;
      await assert.rejects(units.transfer(transfer),/injected before commit/);
      assert.ok((await resources.groups({scenarioId:active.id})).find(g=>g.organization_label==="CI").alerted);
      assert.equal((await resources.positionHistory({scenarioId:active.id,unitId:"unit-1"}))[0].source,"manual");
      observedQueries=0;
      assert.deepEqual((await units.transfer(transfer)).changed,["unit-1","unit-2"]);
      const transferQueries=observedQueries;observedQueries=null;
      assert.ok(transferQueries<=19,"Sammelzuordnung inkl. Gruppen-/Positionsfolgen muss Abfragen bündeln: "+transferQueries);
      assert.equal((await resources.groups({scenarioId:active.id})).find(g=>g.organization_label==="CI").alerted,false);
      assert.equal((await resources.positionHistory({scenarioId:active.id,unitId:"unit-1"}))[0].source,"assignment-clear");
      assert.equal((await resources.positionHistory({scenarioId:active.id,unitId:"unit-1"})).filter(p=>p.channel==="gps").length,3);
      const targetHistory=await incidents.history({scenarioId:active.id,id:targetCard.id});
      assert.equal(targetHistory[1].snapshot.column_id,"in-bearbeitung");
      assert.equal((await incidents.list({scenarioId:active.id})).find(row=>row.column_id==="in-bearbeitung").id,targetCard.id);
      assert.deepEqual(targetHistory[1].snapshot.assigned_unit_ids,["unit-1","unit-2"]);
      assert.ok(Date.parse(targetHistory[1].snapshot.status_since)>=Date.parse(targetHistory[0].snapshot.status_since));
      assert.deepEqual(targetHistory[1].snapshot.ever_unit_labels["unit-1"],{label:"unit-1",ort:"CI"});
      await transaction(c=>c.query("UPDATE public.unit_status SET unit_label='temporarily renamed' WHERE scenario_id=$1 AND unit_id='unit-1'",[active.id]));
      assert.equal((await incidents.list({scenarioId:active.id})).find(r=>r.id===targetCard.id).ever_unit_labels["unit-1"].label,"unit-1");
      await transaction(c=>c.query("UPDATE public.unit_status SET unit_label='unit-1' WHERE scenario_id=$1 AND unit_id='unit-1'",[active.id]));
      await assert.rejects(units.transfer(transfer),{status:409});
      const move={...transfer,unitIds:["unit-1"],targetId:incidentCreate.id,expectedSources:{"unit-1":targetCard.id}};
      await units.transfer(move);
      assert.equal((await units.list({scenarioId:active.id})).find(x=>x.unit_id==="unit-1").incident_id,incidentCreate.id);
      await incidents.revise({scope:active,id:targetCard.id,actor,expectedRevision:2,input:{...incidentInput,title:"Ziel",columnId:"erledigt"}});
      const allUnits=await units.list({scenarioId:active.id});
      assert.equal(allUnits.find(x=>x.unit_id==="unit-2").incident_id,null);
      assert.deepEqual(await units.list({scenarioId:otherScenario}),[]);
      const sectionId=randomUUID(),childId=randomUUID(),areaId=randomUUID();
      const sectionInput={...incidentInput,title:"Abschnitt",cardKind:"section",areaColor:"#abc"};
      const childInput={...incidentInput,title:"Einsatz im Abschnitt",areaCardId:sectionId};
      const areaInput={...incidentInput,title:"Freier Bereich",cardKind:"area",areaCardId:sectionId,areaColor:"#112233"};
      for(const [id,input] of [[sectionId,sectionInput],[childId,childInput],[areaId,areaInput]])
        await incidents.create({scope:active,id,actor,input});
      await assert.rejects(incidents.create({scope:active,id:randomUUID(),actor,input:{...childInput,areaCardId:childId}}),{status:400});
      await assert.rejects(incidents.create({scope:active,id:randomUUID(),actor,input:{...sectionInput,areaCardId:sectionId}}),{status:400});
      await assert.rejects(transaction(c=>c.query("UPDATE public.incidents SET area_card_id=$1 WHERE id=$2",[childId,areaId])),{code:"23503"});
      for(const [idx,card,crew] of [[1,sectionId,4],[2,childId,3],[3,areaId,2]]){
        const unitId="section-unit-"+idx;
        await units.register({scope:active,unitId,actor,input:{label:unitId,organization:"CI",crew,status:"available"}});
        await units.transfer({scope:active,actor,unitIds:[unitId],targetId:card,expectedSources:{[unitId]:null}});
      }
      const readSection=async()=> {
        const cards=(await incidents.list({scenarioId:active.id})).filter(x=>[sectionId,childId,areaId].includes(x.id));
        return {cards,section:cards.find(x=>x.id===sectionId),area:cards.find(x=>x.id===areaId)};
      };
      let sectionResult=await readSection();
      assert.equal(sectionResult.section.active_section_units,3);
      assert.ok(sectionResult.cards.filter(x=>x.id!==areaId).every(x=>x.area_color==="#aabbcc"));
      assert.equal(sectionResult.area.area_color,"#112233");
      assert.equal(sectionResult.area.section_color,null);
      assert.equal(sectionResult.section.active_section_personnel,9);
      assert.equal(sectionResult.cards.reduce((sum,x)=>sum+x.active_direct_personnel,0),9);
      await incidents.revise({scope:active,id:areaId,actor,expectedRevision:1,input:{...areaInput,columnId:"in-bearbeitung",manualPersonnel:5}});
      sectionResult=await readSection();
      assert.equal(sectionResult.section.active_section_personnel,12);
      assert.equal(sectionResult.cards.reduce((sum,x)=>sum+x.active_direct_personnel,0),12);
      await incidents.revise({scope:active,id:childId,actor,expectedRevision:1,input:{...childInput,columnId:"erledigt"}});
      sectionResult=await readSection();
      assert.equal(sectionResult.section.active_section_units,2);
      assert.equal(sectionResult.section.active_section_personnel,9);
      // The same vehicle serves two completed cards. Historical section
      // vehicle totals count it once, while each card freezes its own crew.
      await units.transfer({scope:active,actor,unitIds:["section-unit-2"],targetId:areaId,expectedSources:{"section-unit-2":null}});
      await incidents.revise({scope:active,id:areaId,actor,expectedRevision:3,input:{...areaInput,columnId:"erledigt",manualPersonnel:5}});
      await incidents.revise({scope:active,id:sectionId,actor,expectedRevision:1,input:{...sectionInput,columnId:"erledigt"}});
      sectionResult=await readSection();
      assert.equal(sectionResult.section.closed_section_units,3);
      assert.equal(sectionResult.section.closed_section_personnel,12);
      assert.equal(sectionResult.area.closed_direct_units,2);
      assert.equal(sectionResult.area.closed_personnel,5);
      const areaClosedSnapshot=(await incidents.history({scenarioId:active.id,id:areaId})).at(-1).snapshot;
      assert.deepEqual(areaClosedSnapshot.closed_direct_unit_ids,["section-unit-2","section-unit-3"]);
      assert.equal(areaClosedSnapshot.closed_personnel,5);
      await incidents.revise({scope:active,id:sectionId,actor,expectedRevision:2,input:{...sectionInput,columnId:"in-bearbeitung"}});
      const demote={scope:active,id:sectionId,actor,expectedRevision:3,input:{...sectionInput,columnId:"in-bearbeitung",cardKind:"area"}};
      rollbackNext=true;
      await assert.rejects(incidents.revise(demote),/injected before commit/);
      assert.equal((await readSection()).area.area_card_id,sectionId);
      await incidents.revise(demote);
      sectionResult=await readSection();
      assert.ok(sectionResult.cards.every(x=>x.area_card_id===null&&x.active_section_personnel===null));
      // JSON board parity: demoting a section clears the references and the
      // inherited incident color, but independent area colors are retained.
      assert.equal(sectionResult.section.area_color,"#aabbcc");
      assert.equal(sectionResult.area.area_color,"#112233");
      assert.equal(sectionResult.cards.find(x=>x.id===childId).area_color,null);
      assert.equal((await incidents.history({scenarioId:active.id,id:areaId})).at(-1).action,"section-detach");
      const archivedCard=randomUUID();
      await incidents.create({scope:active,id:archivedCard,actor,input:{...incidentInput,title:"Archiviert",columnId:"erledigt"}});
      rollbackNext=true;
      await assert.rejects(incidents.archive({scope:active,actor,completedOnly:true}),/injected before commit/);
      assert.ok((await incidents.list({scenarioId:active.id})).some(row=>row.id===archivedCard));
      const purge=await incidents.archive({scope:active,actor,completedOnly:true});
      assert.ok(purge.incidentIds.includes(archivedCard));
      assert.equal((await incidents.archive({scope:active,actor})).count,0);
      assert.ok(!(await incidents.list({scenarioId:active.id})).some(row=>row.id===archivedCard));
      assert.ok((await incidents.list({scenarioId:active.id,includeArchived:true})).find(row=>row.id===archivedCard).archived_at);
      assert.equal((await incidents.history({scenarioId:active.id,id:archivedCard})).at(-1).action,"archive-completed");
      await assert.rejects(incidents.revise({scope:active,id:archivedCard,actor,expectedRevision:1,input:incidentInput}),{status:409});
      await assert.rejects(units.transfer({scope:active,actor,targetId:archivedCard,unitIds:["unit-1"],expectedSources:{"unit-1":incidentCreate.id}}),{status:409});
      const protocol=createOperationalProtocol({scenarios,transaction});
      const input={eventAt:"2026-12-04T09:00:00Z",direction:"ein",sender:"Test",content:"Testmeldung",status:"open",actions:[{action:"Prüfen",responsibility:"S3",status:"open"}],recipients:[{id:"S3",label:"S3"}],details:{betreff:"CI"}};
      const create={scope:active,actor,requestKey:randomUUID(),input};
      rollbackNext=true;
      await assert.rejects(protocol.create(create),/injected before commit/);
      const [p1,p2]=await Promise.all([protocol.create(create),protocol.create(create)]);
      const entry=p1.entry;
      assert.equal(entry.id,p2.entry.id);
      assert.equal(entry.gz,9);
      assert.equal([p1,p2].filter(p=>p.replayed).length,1);
      assert.equal((await protocol.createIntake(create)).entry.id,entry.id);
      await assert.rejects(protocol.createIntake({...create,requestKey:randomUUID(),
        input:{...input,sender:" Von: TEST ",content:" testmeldung "}}),{status:409,message:"DUPLICATE_SUSPECT",existingNr:entry.gz});
      // Confirmed duplicate creation must be permitted, but its rollback must
      // not consume a GZ or leave a partial entry/history.
      rollbackNext=true;
      await assert.rejects(protocol.createIntake({...create,requestKey:randomUUID(),confirmDuplicate:true}),/injected before commit/);
      assert.deepEqual((await protocol.listByGz({scenarioId:active.id,numbers:[entry.gz,entry.gz]})).map(row=>row.id),[entry.id]);
      assert.deepEqual(await protocol.listByGz({scenarioId:otherScenario,numbers:[entry.gz]}),[]);

      await assert.rejects(protocol.create({...create,input:{...input,content:"anders"}}),{status:409});
      await assert.rejects(protocol.create({...create,actor:{id:"other",label:"Other"}}),{status:403});
      const edit={scope:active,id:entry.id,expectedRevision:0,actor,input:{...input,status:"done",actions:[{...input.actions[0],status:"done"}]},action:"status"};
      const edits=await Promise.allSettled([protocol.revise(edit),protocol.revise(edit)]);
      assert.equal(edits.filter(x=>x.status==="fulfilled").length,1);
      assert.equal(edits.find(x=>x.status==="rejected").reason.status,409);
      const history=await protocol.history({scenarioId:active.id,id:entry.id});
      assert.deepEqual(history.map(h=>[h.revision,h.snapshot.gz,h.snapshot.status]),[[0,9,"open"],[1,9,"done"]]);
      assert.equal(history[1].snapshot.actions[0].status,"done");
      assert.equal(history[0].snapshot.recipients[0].id,"S3");
      await assert.rejects(protocol.history({scenarioId:otherScenario,id:entry.id}),{status:404});
      assert.deepEqual((await protocol.list({scenarioId:active.id})).map(e=>[e.gz,e.revision]),[...Array.from({length:8},(_,i)=>[i+1,0]),[9,1]]);
      assert.deepEqual(await protocol.list({scenarioId:otherScenario}),[]);
      assert.deepEqual((await protocol.journal({scenarioId:active.id})).map(e=>e.revision),[0,1]);
      const attempt={scope:active,id:entry.id,revision:0,attemptId:randomUUID(),actor:{id:42,label:"Admin"},printer:"test",success:true,pageCount:3,recipients:["S3","S2","Archiv"]};
      const [print1,print2]=await Promise.all([protocol.recordPrint(attempt),protocol.recordPrint(attempt)]);
      assert.equal(print1.id,print2.id);assert.equal(print1.printed_revision,0);assert.equal(print1.actor_id,"42");
      await assert.rejects(protocol.recordPrint({...attempt,success:false,pageCount:0}),{status:409});
      await assert.rejects(protocol.recordPrint({...attempt,attemptId:randomUUID(),revision:3}),{status:404});
      await assert.rejects(protocol.recordPrint({...attempt,pageCount:4}),{status:409});
      await assert.rejects(protocol.recordPrint({...attempt,pageCount:0}),{status:400});
      await protocol.recordPrint({...attempt,attemptId:randomUUID(),mode:"single",pageCount:1,recipients:["S3"]});
      await protocol.recordPrint({...attempt,attemptId:randomUUID(),success:false,pageCount:0});
      assert.equal((await protocol.list({scenarioId:active.id})).find(e=>e.id===entry.id).print_count,3);
      assert.equal((await protocol.printHistory({scenarioId:active.id,id:entry.id})).length,3);
      await assert.rejects(protocol.printHistory({scenarioId:otherScenario,id:entry.id}),{status:404});
      await protocol.recordPrint({...attempt,attemptId:randomUUID(),mode:"line",pageCount:1,recipients:[]});
      assert.equal((await protocol.printHistory({scenarioId:active.id,id:entry.id})).at(-1).print_mode,"line");

      const tasks=createOperationalTasks({scenarios,transaction});
      const taskLinked=(await protocol.create({...create,requestKey:randomUUID(),input:{...input,actions:[...input.actions,{action:"Unverändert",responsibility:"S1",status:"open"}]}})).entry;
      const taskInput={title:"Prüfen",roleLabel:"S3",responsibleId:"S3",status:"Neu",dueAt:"2026-12-04T10:00:00Z",protocolIds:[entry.id,taskLinked.id],
        originProtocolId:entry.id,incidentId:incidentCreate.id,details:{category:"CI"}};
      const taskCreate={scope:active,taskId:randomUUID(),actor,roleId:"S3",input:taskInput};
      rollbackNext=true;
      await assert.rejects(tasks.create(taskCreate),/injected before commit/);
      const [t1,t2]=await Promise.all([tasks.create(taskCreate),tasks.create(taskCreate)]);
      assert.equal(t1.task.id,t2.task.id);assert.equal([t1,t2].filter(t=>t.replayed).length,1);
      assert.deepEqual(t1.task.protocol_ids,[entry.id,taskLinked.id].sort());
      await assert.rejects(tasks.create({...taskCreate,roleId:"S1"}),{status:409});
      await assert.rejects(tasks.create({...taskCreate,taskId:randomUUID(),input:{...taskInput,protocolIds:[randomUUID()]}}),{code:"23503"});
      const taskRevision={...taskCreate,expectedRevision:0,input:{...taskInput,status:"Erledigt"}};
      rollbackNext=true;
      await assert.rejects(tasks.revise(taskRevision),/injected before commit/);
      assert.equal((await protocol.history({scenarioId:active.id,id:taskLinked.id})).length,1);
      assert.equal((await tasks.list({scenarioId:active.id,roleId:"S3"}))[0].status,"Neu");
      const taskEdits=await Promise.allSettled([tasks.revise(taskRevision),tasks.revise(taskRevision)]);
      assert.equal(taskEdits.filter(x=>x.status==="fulfilled").length,1);
      assert.equal(taskEdits.find(x=>x.status==="rejected").reason.status,409);
      const linkedHistory=await protocol.history({scenarioId:active.id,id:taskLinked.id});
      assert.equal(linkedHistory.length,2);
      assert.equal(linkedHistory[1].action,"task-completed");
      assert.equal(linkedHistory[1].snapshot.gz,taskLinked.gz);
      assert.deepEqual(linkedHistory[1].snapshot.actions.map(x=>x.status),["done","open"]);
      assert.equal((await protocol.history({scenarioId:active.id,id:entry.id})).length,2);
      assert.equal((await tasks.list({scenarioId:active.id,roleId:"S3"})).length,1);
      assert.deepEqual(await tasks.list({scenarioId:active.id,roleId:"S1"}),[]);
      assert.deepEqual(await tasks.listByRoles({scenarioId:active.id,roleIds:["S1","S3","S3"]}),await tasks.list({scenarioId:active.id,roleId:"S3"}));
      await assert.rejects(tasks.remove({...taskCreate,roleId:"S1",expectedRevision:1}),{status:404});
      await tasks.remove({...taskCreate,expectedRevision:1});
      assert.deepEqual(await tasks.list({scenarioId:active.id,roleId:"S3"}),[]);
      await assert.rejects(tasks.create(taskCreate),{status:409});
      const th=await tasks.history({scenarioId:active.id,roleId:"S3",taskId:taskCreate.taskId});
      assert.deepEqual(th.map(x=>[x.revision,x.action,x.snapshot.status]),[[0,"create","Neu"],[1,"status","Erledigt"],[2,"delete","Erledigt"]]);
      assert.ok(th[2].snapshot.deleted_at);
      await assert.rejects(tasks.history({scenarioId:active.id,roleId:"S1",taskId:taskCreate.taskId}),{status:404});
      const ensureInput={...taskInput,roleLabel:"S2",responsibleId:"S2",originProtocolId:taskLinked.id,protocolIds:[],incidentId:null};
      const ensureCommand={scope:active,actor,roleId:"S2",input:ensureInput};
      rollbackNext=true;
      await assert.rejects(tasks.ensureFromProtocol({...ensureCommand,taskId:randomUUID()}),/injected before commit/);
      const ensured=await Promise.all([tasks.ensureFromProtocol({...ensureCommand,taskId:randomUUID()}),tasks.ensureFromProtocol({...ensureCommand,taskId:randomUUID()})]);
      assert.equal(ensured[0].task.id,ensured[1].task.id);
      assert.equal(ensured.filter(x=>x.replayed).length,1);
      assert.equal((await tasks.list({scenarioId:active.id,roleId:"S2"})).length,1);
      assert.equal((await tasks.history({scenarioId:active.id,roleId:"S2",taskId:ensured[0].task.id})).length,1);
      await assert.rejects(tasks.ensureFromProtocol({...ensureCommand,taskId:randomUUID(),input:{...ensureInput,originProtocolId:null}}),{status:400});
      const batchRoles=["CI-BATCH-A","CI-BATCH-B"];
      const protocolTaskBatch={scope:active,actor,tasks:batchRoles.map(roleId=>({roleId,taskId:randomUUID(),input:{...ensureInput,roleLabel:roleId,responsibleId:roleId}}))};
      rollbackNext=true;
      await assert.rejects(tasks.ensureFromProtocolBatch(protocolTaskBatch),/injected before commit/);
      assert.deepEqual(await tasks.listByRoles({scenarioId:active.id,roleIds:batchRoles}),[]);
      const createdBatch=await tasks.ensureFromProtocolBatch(protocolTaskBatch);
      assert.ok(createdBatch.every(result=>!result.replayed&&result.task.revision===0&&result.task.sort_order===0));
      const replayedBatch=await tasks.ensureFromProtocolBatch({...protocolTaskBatch,tasks:protocolTaskBatch.tasks.map(task=>({...task,taskId:randomUUID()}))});
      assert.deepEqual(replayedBatch.map(result=>result.task.id),createdBatch.map(result=>result.task.id));
      assert.ok(replayedBatch.every(result=>result.replayed));
      for(const result of createdBatch)assert.equal((await tasks.history({scenarioId:active.id,roleId:result.task.role_id,taskId:result.task.id})).length,1);

      const reorderMessage=(await protocol.create({...create,requestKey:randomUUID(),input:{...input,actions:[{action:"S4 prüfen",responsibility:"S4",status:"open"}]}})).entry;
      const ordering=[randomUUID(),randomUUID(),randomUUID()];
      for(const [index,taskId] of ordering.entries())await tasks.create({scope:active,actor,roleId:"S4",taskId,input:{...taskInput,title:"Order "+index,roleLabel:"S4",responsibleId:"S4",protocolIds:index===0?[reorderMessage.id]:[],originProtocolId:null,incidentId:null}});
      const order=async()=> (await tasks.list({scenarioId:active.id,roleId:"S4"})).map(x=>x.id);
      assert.deepEqual(await order(),[...ordering].reverse());
      const reorder={scope:active,actor,roleId:"S4",taskId:ordering[0],expectedRevision:0,toStatus:"Neu",beforeId:ordering[2]};
      rollbackNext=true;
      await assert.rejects(tasks.reorder(reorder),/injected before commit/);
      assert.deepEqual(await order(),[...ordering].reverse());
      await tasks.reorder(reorder);
      assert.deepEqual(await order(),[ordering[0],ordering[2],ordering[1]]);
      await assert.rejects(tasks.reorder(reorder),{status:409});
      await tasks.reorder({...reorder,expectedRevision:1,toStatus:"Erledigt",beforeId:null});
      assert.deepEqual(await order(),[ordering[2],ordering[1],ordering[0]]);
      const orderedHistory=await tasks.history({scenarioId:active.id,roleId:"S4",taskId:ordering[0]});
      assert.deepEqual(orderedHistory.map(h=>h.action),["create","reorder","reorder"]);
      assert.equal(orderedHistory[1].snapshot.before_id,ordering[2]);
      assert.equal((await protocol.history({scenarioId:active.id,id:reorderMessage.id})).at(-1).snapshot.actions[0].status,"done");
      const {createOperationalDomain}=await import("../services/operationalDomain.mjs");
      const domain=createOperationalDomain({transaction,dataDir:payloadDir});
      await domain.atomic({scope:active},async tx=>{
        assert.equal(await tx.protocol.printCursor({mode:"line"}),null);
        await tx.protocol.advancePrintCursor({mode:"line",lastNr:1,lastRunAt:42,actor});
        assert.deepEqual(await tx.protocol.printCursor({mode:"line"}),{lastNr:1,lastRunAt:42});
      });
      assert.deepEqual(await domain.snapshot((_state,read)=>read.printCursor({mode:"line"})),{lastNr:1,lastRunAt:42});

      const {createOperationalProtocolIntake}=await import("../services/operationalProtocolIntake.mjs");
      const intake=createOperationalProtocolIntake({domain,getDefaultDueMinutes:async()=>60});
      const intakePayload={datum:"2026-12-04",zeit:"11:00",uebermittlungsart:{ein:true,kanalNr:"Funk"},
        anvon:"Von: CI",infoTyp:"Lage",information:"CI Intake "+randomUUID(),massnahmen:[{massnahme:"Prüfen",verantwortlich:"S1"}],ergehtAn:["S1"]};
      const beforeIntake=(await protocol.list({scenarioId:active.id})).length;
      rollbackNext=true;
      await assert.rejects(intake.create({scope:active,payload:intakePayload,actor,actorRole:"MS",requestKey:randomUUID()}),/injected before commit/);
      assert.equal((await protocol.list({scenarioId:active.id})).length,beforeIntake);
      assert.deepEqual(await tasks.list({scenarioId:active.id,roleId:"S1"}),[]);
      const beforeLink=(await tasks.list({scenarioId:active.id,roleId:"S4"})).find(task=>task.id===ordering[0]);
      rollbackNext=true;
      await assert.rejects(intake.create({scope:active,payload:intakePayload,actor,actorRole:"S4",requestKey:randomUUID(),originTask:{roleId:"S4",taskId:ordering[0]}}),/injected before commit/);
      assert.equal((await protocol.list({scenarioId:active.id})).length,beforeIntake);
      assert.deepEqual((await tasks.list({scenarioId:active.id,roleId:"S4"})).find(task=>task.id===ordering[0]),beforeLink);

      const projectedTasks=await domain.snapshot(async(_state,read)=>read.taskBoards({roleIds:["S4","S1"]}));
      assert.deepEqual(projectedTasks.S1.items,[]);
      assert.deepEqual(projectedTasks.S4.items.map(item=>item.id),[ordering[2],ordering[1],ordering[0]]);
      const projectedTask=projectedTasks.S4.items.at(-1);
      assert.equal(projectedTask.createdBy,"CI");
      assert.equal(projectedTask.linkedProtocols[0].nr,String(reorderMessage.gz));
      assert.equal(projectedTask.status,"Erledigt");

      const projectedProtocol=await domain.snapshot(async(_state,read)=>(await read.protocolEntries()).find(item=>item.id===entry.id));
      assert.equal(projectedProtocol.nr,entry.gz);
      assert.equal(projectedProtocol.printCount,3);
      assert.equal(projectedProtocol.history.filter(h=>h.action==="print").length,1);
      assert.equal(projectedProtocol.history.filter(h=>h.action==="print_single_non_ms").length,1);
      assert.equal(projectedProtocol.history.find(h=>h.action==="print").after.revision,0);

      // Die Versionskennung der Meldungsliste ändert sich genau dann, wenn sich die Liste ändert.
      const protocolState=()=>domain.snapshot(async(_state,read)=>({version:JSON.stringify(await read.protocolVersion()),items:JSON.stringify(await read.protocolEntries())}));
      let listState=await protocolState();
      const listStep=async(label,changes,work)=>{
        const result=await work(),next=await protocolState();
        assert.equal(next.items!==listState.items,changes,label+": Inhalt");
        assert.equal(next.version!==listState.version,changes,label+": Kennung");
        listState=next;return result;
      };
      await listStep("unverändert",false,async()=>{});
      await listStep("Drucklaufposition",false,()=>domain.atomic({scope:active},tx=>tx.protocol.advancePrintCursor({mode:"line",lastNr:1,lastRunAt:43,actor})));
      const versionInput={eventAt:"2026-12-04T10:00:00Z",direction:"ein",channel:"Funk",messageType:"Info",sender:"CI",content:"Kennung "+randomUUID(),
        status:"open",details:{},actions:[{action:"Prüfen",responsibility:"S5",status:null}],recipients:[]};
      const {entry:versionEntry}=await listStep("Anlage",true,()=>protocol.create({scope:active,actor,requestKey:randomUUID(),input:versionInput}));
      await listStep("Bearbeitung",true,()=>protocol.revise({scope:active,id:versionEntry.id,expectedRevision:0,actor,input:{...versionInput,content:"geändert"}}));
      await listStep("Maßnahme erledigt",true,()=>protocol.completeActions({scope:active,numbers:[Number(versionEntry.gz)],roleId:"S5",actor}));
      await listStep("Druck",true,()=>protocol.recordPrint({scope:active,id:versionEntry.id,revision:2,attemptId:randomUUID(),actor,printer:"test",success:true,pageCount:1,recipients:["S5"]}));

      const fixedTask=await tasks.linkFromProtocol({scope:active,roleId:"S4",taskId:ordering[1],protocolId:reorderMessage.id,actor});
      assert.deepEqual(fixedTask.details.meta.fixedProtocolNrs,[String(reorderMessage.gz)]);
      assert.equal((await tasks.linkFromProtocol({scope:active,roleId:"S4",taskId:ordering[1],protocolId:reorderMessage.id,actor})).revision,fixedTask.revision);
      const protectedEdit=await tasks.revise({scope:active,roleId:"S4",taskId:ordering[1],actor,expectedRevision:fixedTask.revision,
        input:{...taskInput,roleLabel:"S4",responsibleId:"S4",originProtocolId:entry.id,protocolIds:[],details:{meta:{fixedProtocolNrs:["999999"]}}}});
      assert.equal(protectedEdit.protocol_id,null,"new origin cannot be injected by edit");
      assert.deepEqual(protectedEdit.protocol_ids,[reorderMessage.id]);
      assert.deepEqual(protectedEdit.details.meta.fixedProtocolNrs,[String(reorderMessage.gz)]);
      const originEdit=await tasks.revise({scope:active,roleId:"S2",taskId:ensured[0].task.id,actor,expectedRevision:0,
        input:{...ensureInput,originProtocolId:null}});
      assert.equal(originEdit.protocol_id,taskLinked.id,"origin cannot be removed by edit");

      const {createOperationalTaskCommands}=await import("../services/operationalTaskCommands.mjs");
      const taskCommands=createOperationalTaskCommands({domain,getDefaultDueMinutes:async()=>60});
      const manualCommand={scope:active,roleId:"S1",actor,payload:{clientId:randomUUID(),title:"API Aufgabe",responsible:"S1",
        linkedProtocolNrs:[String(entry.gz),String(taskLinked.gz)],useDefaultDueAt:true,relatedIncidentId:incidentCreate.id}};
      rollbackNext=true;
      await assert.rejects(taskCommands.create(manualCommand),/injected before commit/);
      const manualCreates=await Promise.all([taskCommands.create(manualCommand),taskCommands.create(manualCommand)]);
      assert.equal(manualCreates.filter(x=>x.dedup).length,1);
      const manual=manualCreates[0].item;
      assert.equal(manual.id,manualCreates[1].item.id);assert.equal(manual.dueAt,manualCreates[1].item.dueAt);
      assert.deepEqual(manual.linkedProtocolNrs,[String(entry.gz),String(taskLinked.gz)]);
      assert.equal(manual.relatedIncidentId,incidentCreate.id);
      await assert.rejects(taskCommands.create({...manualCommand,actor:{id:999,label:"Fremd"}}),{status:403});
      const editManual={scope:active,roleId:"S1",actor,taskId:manual.id,expectedRevision:0,payload:{title:"API Aufgabe bearbeitet",linkedProtocolNrs:[]}};
      await assert.rejects(taskCommands.edit({...editManual,payload:{linkedProtocolNrs:[999999]}}),{status:404});
      const editedManual=(await taskCommands.edit(editManual)).item;
      assert.equal(editedManual.revision,1);assert.deepEqual(editedManual.linkedProtocolNrs,[]);
      await assert.rejects(taskCommands.edit(editManual),{status:409});
      await taskCommands.changeStatus({...editManual,expectedRevision:1,toStatus:"in-bearbeitung"});
      await taskCommands.reorder({...editManual,expectedRevision:2,toStatus:"Erledigt"});
      await assert.rejects(taskCommands.remove({...editManual,expectedRevision:3}),{status:409,taskStatus:"Erledigt"});
      await taskCommands.reorder({...editManual,expectedRevision:3,toStatus:"Neu"});
      await taskCommands.remove({...editManual,expectedRevision:4});
      await assert.rejects(taskCommands.create(manualCommand),{status:409});
      const ensureApi={scope:active,roleId:"S1",actor,payload:{protoNr:taskLinked.gz,text:"Maßnahme"}};
      const firstEnsure=await taskCommands.ensure(ensureApi);
      assert.equal(firstEnsure.created,true);
      assert.equal(firstEnsure.item.originProtocolNr,taskLinked.gz);
      assert.deepEqual(await taskCommands.ensure(ensureApi),{ok:true,created:false,item:null});

      // Retries must validate the original intent without depending on a
      // mutable/deleted task, while preserving all ownership checks.
      const originApi=(await taskCommands.create({scope:active,roleId:"S6",actor,payload:{title:"Ursprung",responsible:"S6"}})).item;
      const originRequest={scope:active,actor,actorRole:"S6",requestKey:randomUUID(),
        payload:{...intakePayload,information:"Replay "+randomUUID()},originTask:{roleId:"S6",taskId:originApi.id}};
      const firstOrigin=await intake.create(originRequest);
      await taskCommands.edit({scope:active,roleId:"S6",taskId:originApi.id,actor,payload:{responsible:"S3"}});
      assert.deepEqual(await intake.create(originRequest),{...firstOrigin,duplicate:"request"});
      await taskCommands.remove({scope:active,roleId:"S6",taskId:originApi.id,actor});
      assert.deepEqual(await intake.create(originRequest),{...firstOrigin,duplicate:"request"});
      await assert.rejects(intake.create({...originRequest,payload:{...originRequest.payload,information:"Abweichend"}}),{status:409});
      await assert.rejects(intake.create({...originRequest,actor:{id:999,label:"Fremd"}}),{status:403});

      const {createOperationalProtocolCommands}=await import("../services/operationalProtocolCommands.mjs");
      const protocolCommands=createOperationalProtocolCommands({domain,getDefaultDueMinutes:async()=>30,isPrimaryOnline:async()=>false});
      const msActor={...actor,roles:["MS"],username:"ci"};
      const otherActor={id:999,label:"Other",roles:["S3"]};
      const outgoing=await intake.create({scope:active,actor:msActor,actorRole:"MS",requestKey:randomUUID(),
        payload:{...intakePayload,uebermittlungsart:{aus:true,kanalNr:"Funk"},infoTyp:"Information",information:"Ausgehend "+randomUUID(),
          massnahmen:[],ergehtAn:[],ergehtAnText:"Externe Stelle"}});
      const editCommand={scope:active,nr:outgoing.nr,actor:msActor,expectedRevision:0};
      const locked=await protocolCommands.acquire(editCommand);
      assert.equal(locked.lock.userId,String(msActor.id));
      await assert.rejects(protocolCommands.acquire({...editCommand,actor:otherActor}),{status:423});
      await assert.rejects(protocolCommands.release({...editCommand,actor:otherActor}),{status:423});
      await protocolCommands.release(editCommand);
      assert.equal((await protocolCommands.acquire({...editCommand,actor:otherActor})).lock.userId,"999");
      await protocolCommands.releaseForActor({scope:active,actor:otherActor});
      await protocolCommands.edit({...editCommand,payload:{massnahmen:[{massnahme:"Prüfen",verantwortlich:"S3"}]}});
      const createdRoleTasks=await tasks.list({scenarioId:active.id,roleId:"S3"});
      assert.ok(createdRoleTasks.some(task=>task.protocol_id===outgoing.id));
      await assert.rejects(protocolCommands.edit({...editCommand,payload:{information:"Veraltet"}}),{status:409});
      await protocolCommands.recordPrint({scope:active,actor:msActor,id:outgoing.id,revision:1,attemptId:randomUUID(),success:true,pageCount:1,mode:"single",recipients:["S3"]});
      // Einzeldruck zur Vorlage beim LtStb sperrt die Inhaltsfelder nicht; erst der Mehrkopien-Druck
      await protocolCommands.recordPrint({scope:active,actor:msActor,id:outgoing.id,revision:1,attemptId:randomUUID(),success:true,pageCount:2,mode:"bundle",recipients:["S3","Archiv"]});
      await assert.rejects(protocolCommands.edit({...editCommand,expectedRevision:1,payload:{information:"Nach Druck"}}),{status:409,message:"CORE_LOCKED"});
      await protocolCommands.edit({...editCommand,expectedRevision:1,payload:{anmerkungen:"Hinweis",directCommunication:{role:"FAKE"},createdBy:"FAKE"}});
      await assert.rejects(protocolCommands.finalize({...editCommand,expectedRevision:2}),{status:409,message:"CONFIRM_REQUIRED"});
      await assert.rejects(protocolCommands.finalize({...editCommand,actor:otherActor}),{status:403});
      const finalized=await protocolCommands.finalize({...editCommand,expectedRevision:2,manualLtStbConfirm:true});
      assert.equal(finalized.item.DuMeBest,true);
      assert.equal(finalized.item.msManualLtStbConfirmation.by,msActor.label);
      assert.equal(finalized.item.directCommunication,undefined);
      assert.equal(finalized.item.revision,4);
      assert.ok(finalized.item.history.some(h=>h.action==="ms_manual_ltstb_confirm"));
      assert.ok(finalized.item.history.some(h=>h.action==="ms_done"));
      await assert.rejects(protocolCommands.edit({...editCommand,expectedRevision:4,payload:{anmerkungen:"Final"}}),{status:409,message:"FINALIZED"});

      // Verwerfen: nichts wird gelöscht, danach lehnt auch die Datenbankschicht jede Änderung ab.
      const toDiscard=await intake.create({scope:active,actor:msActor,actorRole:"MS",requestKey:randomUUID(),
        payload:{...intakePayload,information:"Zu verwerfen "+randomUUID(),massnahmen:[{massnahme:"Prüfen",verantwortlich:"S3"}]}});
      const discardCommand={scope:active,nr:toDiscard.nr,actor:{id:77,label:"Huber",roles:["LTSTB"]},expectedRevision:0,reason:"doppelt"};
      const discardedItem=(await protocolCommands.discard(discardCommand)).item;
      assert.equal(discardedItem.discarded.byRole,"LTSTB");
      assert.equal(discardedItem.DuMeBest,false);
      assert.equal(discardedItem.history.at(-1).action,"discard");
      assert.match(discardedItem.information,/^Zu verwerfen/);
      await assert.rejects(protocolCommands.discard({...discardCommand,expectedRevision:1}),{status:409,message:"DISCARDED"});
      const [discardedRow]=await domain.snapshot((_state,read)=>read.protocol.listByGz({numbers:[toDiscard.nr]}));
      assert.equal(discardedRow.status,"discarded");
      const {protocolInputFromRow}=await import("../services/operationalProtocolCommands.mjs");
      await assert.rejects(domain.atomic({scope:active},tx=>tx.protocol.revise({id:discardedRow.id,expectedRevision:1,actor,input:protocolInputFromRow(discardedRow)})),
        {status:409,message:"DISCARDED"});
      // Eine schon vorhandene Aufgabe lässt sich erledigen, ohne die gesperrte Meldung zu ändern.
      const orphan=(await tasks.list({scenarioId:active.id,roleId:"S3"})).find(task=>task.protocol_id===toDiscard.id);
      assert.ok(orphan);
      await taskCommands.changeStatus({scope:active,roleId:"S3",actor,taskId:orphan.id,expectedRevision:orphan.revision,toStatus:"Erledigt"});
      assert.deepEqual(await domain.snapshot((_state,read)=>read.protocolEntry({nr:toDiscard.nr})),discardedItem);
      const oneEntry=await domain.snapshot((_state,read)=>read.protocolEntry({nr:outgoing.nr}));
      assert.deepEqual(oneEntry,finalized.item);

      // The future Core ETB worker can consume committed SQL sources with
      // no file access, even if the old JSON journals are entirely absent.
      const {DEFAULT_ETB_RULES}=await import("../utils/etbAutomation.mjs");
      rollbackNext=true;
      await assert.rejects(domain.etb.sync({scope:active,policy:DEFAULT_ETB_RULES,version:1}),/injected before commit/);
      assert.equal(await transaction(owner=>count(owner,"public.einfo_etb_candidates")),0);
      await assert.rejects(domain.etb.sync({scope:{...active,generation:randomUUID()},policy:DEFAULT_ETB_RULES,version:1}),{status:409});

      const {messagesBefore,taskCountBefore}=await domain.snapshot(async(state,read)=>{
        assert.equal(state.scenario_id,active.id);
        return {messagesBefore:(await read.protocol.list()).length,taskCountBefore:(await read.tasks.list({roleId:"S5"})).length};
      });
      const atomicRequest=randomUUID();
      const atomicCommand=()=>domain.atomic({scope:active,roleIds:["S5"]},async tx=>{
        const {entry}=await tx.protocol.create({actor,requestKey:atomicRequest,input});
        const {task}=await tx.tasks.ensureFromProtocol({actor,taskId:randomUUID(),roleId:"S5",
          input:{...taskInput,originProtocolId:entry.id,protocolIds:[],roleLabel:"S5",responsibleId:"S5"}});
        return {entry,task};
      });
      rollbackNext=true;
      await assert.rejects(atomicCommand(),/injected before commit/);
      assert.equal((await protocol.list({scenarioId:active.id})).length,messagesBefore);
      assert.equal((await tasks.list({scenarioId:active.id,roleId:"S5"})).length,taskCountBefore);
      const committed=await atomicCommand();
      assert.equal(committed.task.protocol_id,committed.entry.id);
      const replayed=await atomicCommand();assert.equal(replayed.task.id,committed.task.id);
      await assert.rejects(domain.atomic({scope:active},async tx=>{
        await tx.protocol.create({actor,requestKey:randomUUID(),input});
        try{await tx.tasks.ensureFromProtocol({actor,taskId:randomUUID(),roleId:"S5",input:taskInput});}catch{}
      }),/Rollenboard-Sperre/);
      assert.equal((await protocol.list({scenarioId:active.id})).length,messagesBefore+1);
      const importedId=randomUUID(),independentId=randomUUID();
      await incidents.create({scope:active,actor,id:importedId,input:{...incidentInput,origin:"import",details:{externalId:"CI-EXT",ort:"FF CI",location:"CI-Straße"}}});
      await incidents.create({scope:active,actor,id:independentId,input:{...incidentInput,cardKind:"area",areaColor:"#112233",sortOrder:0}});
      observedQueries=0;
      let closedRead;
      const projected=await domain.snapshot(async(_state,read)=>{
        closedRead=read;
        const board=await read.board();
        const rows=await read.incidents.list();
        assert.ok(rows.some(row=>row.id===importedId));
        return board;
      });
      const snapshotQueries=observedQueries;observedQueries=null;
      assert.ok(snapshotQueries<=5,"Identische Snapshot-Abfragen müssen gecacht werden: "+snapshotQueries);
      assert.throws(()=>closedRead.incidents.list(),{status:409});
      assert.equal(projected.columns.neu.items[0].id,independentId);
      assert.equal(projected.columns.neu.items[0].areaColor,"#112233");
      assert.match(projected.columns.neu.items[0].humanId,/^B-/);
      const imported=projected.columns.neu.items.find(c=>c.id===importedId);
      assert.match(imported.humanId,/^E-/);assert.equal(imported.externalId,"CI-EXT");assert.equal(imported.createdBy,null);
      assert.equal(imported.location,"CI-Straße");
      const movingId=randomUUID();
      const moving=(await incidents.create({scope:active,actor,id:movingId,input:{...incidentInput,title:"Verschieben"}})).incident;
      const commandMove={scope:active,actor,id:moving.id,expectedRevision:0,fromColumnId:"neu",toColumnId:"in-bearbeitung",toIndex:0};
      rollbackNext=true;
      await assert.rejects(incidents.move(commandMove),/injected before commit/);
      assert.equal((await incidents.list({scenarioId:active.id})).find(row=>row.id===movingId).column_id,"neu");
      const moved=await incidents.move(commandMove);
      assert.ok(moved.status_since>=moving.status_since);
      assert.equal((await incidents.list({scenarioId:active.id})).filter(row=>row.column_id==="in-bearbeitung")[0].id,movingId);
      await assert.rejects(incidents.move(commandMove),{status:409});
      const reordered=await incidents.move({...commandMove,expectedRevision:1,fromColumnId:"in-bearbeitung",toIndex:999});
      assert.equal((await incidents.list({scenarioId:active.id})).filter(row=>row.column_id==="in-bearbeitung").at(-1).id,movingId);
      assert.equal(reordered.revision,2);
      assert.equal(reordered.status_since.getTime(),moved.status_since.getTime());
      assert.equal((await incidents.history({scenarioId:active.id,id:movingId})).at(-1).action,"reorder");
      const {createOperationalBoardCommands}=await import("../services/operationalBoardCommands.mjs");
      const boardCommands=createOperationalBoardCommands({domain});
      const boardCommand={scope:active,actor,payload:{title:"Abschnitt CI",cardKind:"section",areaColor:"#abc",ort:"CI",columnId:"neu"}};
      rollbackNext=true;
      await assert.rejects(boardCommands.create(boardCommand),/injected before commit/);
      const sectionCard=(await boardCommands.create(boardCommand)).card;
      assert.equal(sectionCard.cardKind,"section");assert.equal(sectionCard.areaColor,"#aabbcc");
      const childCard=(await boardCommands.create({scope:active,actor,payload:{title:"T1, Kindkarte",areaCardId:sectionCard.id,
        typ:"CI",latitude:46.6,longitude:14.3,location:"CI Straße"}})).card;
      assert.equal(childCard.content,"Kindkarte");assert.equal(childCard.areaColor,"#aabbcc");
      const patchSection={scope:active,actor,id:sectionCard.id,expectedRevision:0,payload:{areaColor:"#123456"}};
      assert.equal((await boardCommands.edit(patchSection)).card.areaColor,"#123456");
      await assert.rejects(boardCommands.edit(patchSection),{status:409});
      const refreshedChild=await domain.atomic({scope:active,board:true},tx=>tx.incidents.item({id:childCard.id}));
      assert.equal(refreshedChild.areaColor,"#123456");
      const childPatch={scope:active,actor,id:childCard.id,expectedRevision:0,payload:{latitude:null,longitude:null,manualPersonnel:4}};
      const editedChild=(await boardCommands.edit(childPatch)).card;
      assert.equal(editedChild.revision,1);assert.equal(editedChild.latitude,null);assert.equal(editedChild.manualPersonnel,4);
      const closedChild=(await boardCommands.move({scope:active,actor,id:childCard.id,from:"neu",to:"erledigt",toIndex:0,expectedRevision:1})).card;
      assert.equal(closedChild.everPersonnel,4);
      const templates=[{id:"template-ci",label:"Template CI",ort:"CI",mannschaft:3}];
      assert.equal((await units.registerTemplates({scope:active,actor,templates})).length,1);
      assert.equal((await units.registerTemplates({scope:active,actor,templates})).length,0);
      await resources.setUnitAvailability({scope:active,actor,unitId:"template-ci",available:false,reason:"Wartung"});
      assert.equal((await units.registerTemplates({scope:active,actor,templates:[{...templates[0],mannschaft:4}]})).length,1);
      const resourceView=await domain.snapshot((_state,read)=>read.resourceView());
      const journalRows=await domain.snapshot((_state,read)=>read.operationalJournalRows());
      assert.ok(journalRows.some(row=>row.family==="incident"));
      assert.ok(journalRows.some(row=>row.family==="task"));
      assert.ok(journalRows.some(row=>row.family==="unit"));
      assert.equal(resourceView.vehicles.find(row=>row.id==="template-ci").mannschaft,4);
      assert.equal(resourceView.vehicles.find(row=>row.id==="template-ci").available,false);
      const extraCommand={scope:active,actor,unitId:"extra-ci",input:{label:"Extra CI",organization:"CI",crew:2,status:"available",origin:"extra"}};
      await units.register(extraCommand);
      await assert.rejects(units.register({...extraCommand,unitId:"extra-duplicate"}),{status:409});
      const cloneCommand={scope:active,actor,unitId:"clone-ci",input:{label:"Clone CI",organization:"CI",crew:1,status:"available",origin:"clone",cloneOf:"extra-ci"}};
      await assert.rejects(units.register({...cloneCommand,input:{...cloneCommand.input,cloneOf:"not-present"}}),{status:409});
      await units.register(cloneCommand);
      await units.transfer({scope:active,actor,unitIds:["clone-ci"],targetId:sectionCard.id,expectedSources:{"clone-ci":null}});
      const releaseClone={scope:active,actor,unitIds:["clone-ci"],targetId:null,expectedSources:{"clone-ci":sectionCard.id}};
      rollbackNext=true;
      await assert.rejects(units.transfer(releaseClone),/injected before commit/);
      assert.ok((await units.list({scenarioId:active.id})).some(row=>row.unit_id==="clone-ci"));
      await units.transfer(releaseClone);
      assert.ok(!(await units.list({scenarioId:active.id})).some(row=>row.unit_id==="clone-ci"));
      assert.ok(!(await resources.list({scenarioId:active.id})).some(row=>row.unit_id==="clone-ci"));
      assert.ok((await incidents.list({scenarioId:active.id})).find(row=>row.id===sectionCard.id).ever_unit_ids.includes("clone-ci"));
      await assert.rejects(units.register(cloneCommand),{status:409});
      const cloneClose={...cloneCommand,unitId:"clone-close"};
      await units.register(cloneClose);
      await units.transfer({scope:active,actor,unitIds:["clone-close"],targetId:sectionCard.id,expectedSources:{"clone-close":null}});
      const sectionBeforeClose=(await incidents.list({scenarioId:active.id})).find(row=>row.id===sectionCard.id);
      await boardCommands.move({scope:active,actor,id:sectionCard.id,from:"in-bearbeitung",to:"erledigt",expectedRevision:sectionBeforeClose.revision});
      assert.ok(!(await units.list({scenarioId:active.id})).some(row=>row.unit_id==="clone-close"));
      assert.ok((await units.list({scenarioId:active.id})).some(row=>row.unit_id==="extra-ci"));

      const assignmentCard=(await boardCommands.create({scope:active,actor,payload:{title:"Zuweisungs-API",columnId:"neu"}})).card;
      const assignment={scope:active,actor,id:assignmentCard.id,payload:{vehicleId:"extra-ci"}};
      const assigned=await boardCommands.assign(assignment);
      assert.deepEqual(assigned.card.assignedVehicles,["extra-ci"]);
      assert.deepEqual((await boardCommands.assign(assignment)).card.assignedVehicles,["extra-ci"]);
      await assert.rejects(boardCommands.unassign({...assignment,id:sectionCard.id}),{status:409});
      const unassigned=await boardCommands.unassign(assignment);
      assert.deepEqual(unassigned.card.assignedVehicles,[]);

      const archivedCompleted=await boardCommands.archiveCompleted({scope:active,actor});
      assert.ok(archivedCompleted.incidentIds.includes(childCard.id));

      const boardReset=await incidents.archive({scope:active,actor,completedOnly:false});
      assert.ok(boardReset.incidentIds.includes(incidentCreate.id));
      assert.deepEqual(await incidents.list({scenarioId:active.id}),[]);
      assert.ok((await units.list({scenarioId:active.id})).every(row=>row.incident_id===null));
      assert.equal((await incidents.history({scenarioId:active.id,id:incidentCreate.id})).at(-1).action,"archive-board");
      const releaseAudit=await transaction(c=>c.query("SELECT actor_id,entity_id,snapshot FROM public.operational_audit WHERE scenario_id=$1 AND action='archive-release'",[active.id]));
      assert.ok(releaseAudit.rows.some(row=>row.actor_id===String(actor.id)&&row.entity_id==="unit-1"&&row.snapshot.from===incidentCreate.id&&row.snapshot.to===null));
      assert.equal((await incidents.archive({scope:active,actor,completedOnly:false})).count,0);
      rollbackNext=true;
      await assert.rejects(scenarios.end(active),/injected before commit/);
      assert.equal((await scenarios.read()).active,true);
      assert.equal(await transaction(owner=>count(owner,"public.einfo_etb")),1);
      let started, release;
      const writing=new Promise(resolve=>{started=resolve;});
      const gate=new Promise(resolve=>{release=resolve;});
      const activeWrite=scenarios.withActive(active,async()=>{started();await gate;});
      await writing;
      let ended=false;
      const ending=scenarios.end(active).then(result=>{ended=true;return result;});
      try{
        await new Promise(resolve=>setTimeout(resolve,50));
        assert.equal(ended,false,"lifecycle end must await in-flight domain write");
      }finally{release();}
      await activeWrite;
      assert.equal((await ending).active,false);
      assert.equal((await scenarios.end(active)).status,"ended");
      const lifecycle=(await transaction(owner=>owner.query("SELECT nr,lifecycle_key,sender FROM public.einfo_etb WHERE scenario_id=$1 ORDER BY nr",[active.id]))).rows;
      assert.deepEqual(lifecycle.map(x=>[x.nr,x.lifecycle_key,x.sender]),[[1,"start","S3 – CI"],[2,"end","S3 – CI"]]);
      await assert.rejects(useNumber("gz"),{status:409});
      await assert.rejects(scenarios.start(active),{status:409});
      await assert.rejects(scenarios.start({...active,id:"ap4-gen-"+randomUUID()}),{status:409});
      assert.equal(await transaction(async owner=>(await owner.query("SELECT count(*)::int AS n FROM public.operational_audit WHERE entity_type='scenario'")).rows[0].n),2);
      // Vorgabe 06.12.2026: nach Stabsende Board-Schreibzugriffe weiter möglich, Journale/Aufgaben nicht.
      assert.equal(await scenarios.withBoard(active,({scenario})=>scenario.status),"ended");
      await assert.rejects(scenarios.withOperational(active,()=>assert.fail()),{status:409,code:"EINFO_WORKSPACE_ENDED"});
      await assert.rejects(scenarios.withActive(active,()=>assert.fail()),{status:409,code:"EINFO_WORKSPACE_ENDED"});
      await assert.rejects(scenarios.withBoard({...active,generation:randomUUID()},()=>assert.fail()),{status:409});
      const normalParams={id:"normal-"+randomUUID(),title:"Normalbetrieb",stab:"CI",actor};
      rollbackNext=true;
      await assert.rejects(scenarios.prepareNormal(normalParams),/injected before commit/);
      assert.equal((await scenarios.read()).status,"ended");
      const normal=await scenarios.prepareNormal(normalParams);
      assert.equal(normal.status,"planned");assert.equal(normal.active,false);assert.equal(normal.generation,null);
      assert.equal((await scenarios.prepareNormal(normalParams)).scenario_id,normalParams.id);
      await assert.rejects(scenarios.prepareNormal({...normalParams,id:"other-normal"}),{status:409});
      const normalScope={id:normalParams.id,generation:null};
      await assert.rejects(scenarios.withActive(normalScope,()=>assert.fail()),{status:400});
      await assert.rejects(scenarios.withOperational(active,()=>assert.fail()),{status:409});
      const normalMessage=(await protocol.create({...create,scope:normalScope,requestKey:randomUUID()})).entry;
      assert.equal(normalMessage.gz,1);
      assert.equal(await transaction(owner=>count(owner,"public.einfo_etb")),2);
      const nextStart={...startParams,id:"next-"+randomUUID(),generation:randomUUID()};
      assert.equal((await scenarios.start(nextStart)).active,true);
      await assert.rejects(protocol.create({...create,scope:normalScope,requestKey:randomUUID()}),{status:409});
      await assert.rejects(scenarios.prepareNormal(normalParams),{status:409});
      assert.equal((await protocol.history({scenarioId:normalParams.id,id:normalMessage.id})).length,1);
      const initialSetup=createOperationalInitialSetup({dataDir:payloadDir,transaction:fn=>registry.coreTransaction(async c=>{
        const result=await fn(c);
        if(rollbackNext){rollbackNext=false;throw Error("injected before commit");}
        return result;
      })});
      const resetCommand={requestId:randomUUID(),expectedScope:{id:nextStart.id,generation:nextStart.generation},
        newWorkspace:{id:"reset-"+randomUUID(),title:"Normalbetrieb",stab:"CI"},actor};
      await assert.rejects(initialSetup.reset(resetCommand),{status:409});
      await registry.withCoreDbClient(async c=>{
        assert.equal((await c.query("SELECT scenario_id FROM public.scenario_state WHERE singleton")).rows[0].scenario_id,nextStart.id);
        await assert.rejects(c.query("DELETE FROM public.incident_history WHERE false"),{code:"42501"});
        await assert.rejects(c.query("UPDATE public.operational_audit SET snapshot='{}' WHERE false"),{code:"42501"});
        await assert.rejects(c.query("DELETE FROM public.scenarios WHERE false"),{code:"42501"});
      });
      const runtimeDomain=createOperationalDomain({transaction:registry.coreTransaction,dataDir:payloadDir});
      await runtimeDomain.snapshot(async(state,read)=>{
        assert.equal(state.scenario_id,nextStart.id);
        await Promise.all([read.board(),read.protocolEntries(),read.resourceView(),read.taskBoards({roleIds:["S3"]})]);
      });
      const runtimeScope={id:nextStart.id,generation:nextStart.generation};
      // Lage-Chat: the number of SQL statements per question must not depend on
      // the number of messages. All rows are rolled back afterwards.
      {
        const {readAiOperationalData}=await import("../services/aiOperationalContext.mjs");
        const aiRoles=["S2","S3","S4"].map(id=>({id,apps:{einsatzboard:"edit",aufgabenboard:"edit",protokoll:"edit"}}));
        const rolledBack=Error("CI: Meldungen des Zähltests verwerfen");
        await assert.rejects(registry.coreTransaction(async client=>{
          let statements=0;
          const counting=new Proxy(client,{get:(target,key)=>key==="query"?(...args)=>{
            // The isolation level is fixed by the surrounding test transaction.
            if(/^SET TRANSACTION/.test(args[0]))return {rows:[]};
            statements++;return target.query(...args);
          }:Reflect.get(target,key)});
          const aiDomain=createOperationalDomain({transaction:fn=>fn(counting),dataDir:payloadDir});
          const measure=async()=>{
            statements=0;
            const data=await readAiOperationalData({domain:aiDomain,role:"S3",question:"Überblick",loadRoles:async()=>aiRoles,isAnyRoleOnline:async()=>true});
            assert.equal(data.status,"ok");
            return {statements,messages:data.messages.length};
          };
          const add=async count=>{
            for(let i=0;i<count;i++)await aiDomain.atomic({scope:runtimeScope},tx=>tx.protocol.create({actor,requestKey:randomUUID(),
              input:{eventAt:"2026-12-04T11:00:00Z",sender:"POL",messageType:"Info",direction:"ein",channel:"Funk",content:"CI Zähltest "+i,details:{},recipients:[{id:"S3",label:"S3"}],actions:[],status:"open"}}));
          };
          await add(10);const small=await measure();
          await add(240);const large=await measure();
          assert.equal(large.messages-small.messages,240);
          assert.equal(large.statements,small.statements);
          assert.ok(large.statements<=15,"SQL-Anweisungen je Frage: "+large.statements);
          throw rolledBack;
        }),error=>error===rolledBack||assert.ifError(error));
      }
      let finishChecklistChecks;
      {
      // Checklist templates use only the disposable Config database. Test the
      // real runtime grants, role isolation, token and transaction boundaries.
      const {createChecklistRepository,START_CHECKLIST}=await import("../services/checklistRepository.mjs");
      const {createOperationalChecklistCommands}=await import("../services/operationalChecklistCommands.mjs");
      const {createOperationalLifecycleCommands}=await import("../services/operationalLifecycleCommands.mjs");
      const checkRepo=createChecklistRepository({read:registry.withConfigDbClient,transaction:registry.configTransaction});
      const checkActor={id:"ci-checklist",label:"CI Checklisten",roles:["LTSTB"]};
      const readCheck=role=>checkRepo.get(role);
      const saveCheck=async(role,items)=>checkRepo.update(role,{revision:(await readCheck(role)).revision,items},checkActor.id);
      const configBefore=Object.fromEntries(await Promise.all(["S4","S6","EL"].map(async role=>[role,await readCheck(role)])));
      assert.ok(Object.values(configBefore).every(v=>v.items.length===0));
      const once={incident_type:"Hochwasser",title:"CI Versorgung",description:"Fiktiv; Ä\nprüfen",task_type:"Auftrag",due_minutes:25,sort_order:2};
      const jsonInput=(items,mode="merge")=>({format:"json",mode,text:JSON.stringify({items})});
      const importCheck=async(role,input)=>checkRepo.importRole(role,{...input,token:(await checkRepo.preview(role,input)).token,confirmReplace:true},checkActor.id);
      const generic=await saveCheck("S6",[{incident_type:START_CHECKLIST,title:"CI Kontakt"}]);
      const firstImport=jsonInput([{...once,role_id:"S6"}]);
      const firstPreview=await checkRepo.preview("S4",firstImport);
      assert.equal(firstPreview.rows[0].status,"neu");
      assert.deepEqual(await readCheck("S4"),configBefore.S4);
      const firstSave=await checkRepo.importRole("S4",{...firstImport,token:firstPreview.token},checkActor.id);
      assert.equal(firstSave.items[0].role_id,"S4");
      assert.deepEqual(await readCheck("S6"),generic);
      await assert.rejects(checkRepo.importRole("S4",{...firstImport,token:firstPreview.token},checkActor.id),{status:409});
      const edited=await importCheck("S4",jsonInput([{...once,due_minutes:55},{title:"CI zusätzlicher Eintrag"}]));
      assert.equal(edited.items.find(i=>i.title===once.title).id,firstSave.items[0].id);
      assert.equal(edited.items.find(i=>i.title===once.title).due_minutes,55);
      const csv=(await checkRepo.exportRole("S4","csv")).text;
      assert.equal(csv.charCodeAt(0),0xfeff);
      const csvInput={text:csv,format:"csv",mode:"merge"};
      assert.ok((await checkRepo.preview("S4",csvInput)).rows.every(r=>r.status==="unverändert"));
      const invalid=jsonInput([once,{...once,title:"CI Fehler",repeat_minutes:1}]);
      const bad=await checkRepo.preview("S4",invalid);
      assert.equal(bad.errors,1);
      await assert.rejects(checkRepo.importRole("S4",{...invalid,token:bad.token},checkActor.id),{status:400});
      assert.deepEqual(await readCheck("S4"),edited);
      const replace=jsonInput([once],"replace"),replacePreview=await checkRepo.preview("S4",replace);
      assert.equal(replacePreview.removed,1);
      await assert.rejects(checkRepo.importRole("S4",{...replace,token:replacePreview.token},checkActor.id),{status:400});
      const brokenRepo=createChecklistRepository({read:registry.withConfigDbClient,transaction:fn=>registry.configTransaction(async client=>{
        await fn(client);throw Error("injected checklist import rollback");
      })});
      await assert.rejects(brokenRepo.importRole("S4",{...replace,token:replacePreview.token,confirmReplace:true},checkActor.id),/injected checklist import rollback/);
      assert.deepEqual(await readCheck("S4"),edited);
      const replaced=await checkRepo.importRole("S4",{...replace,token:replacePreview.token,confirmReplace:true},checkActor.id);
      assert.equal(replaced.items.length,1);
      assert.deepEqual(await readCheck("S6"),generic);
      await assert.rejects(readCheck("MS"),{status:400});
      await registry.withConfigDbClient(async c=>{
        const audit=(await c.query("SELECT action,metadata FROM public.system_audit WHERE actor_id=$1 AND action LIKE 'checklist.%'",[checkActor.id])).rows;
        assert.equal(audit.filter(a=>a.action==="checklist.import").length,3);
        assert.ok(audit.every(a=>!JSON.stringify(a.metadata).includes(once.description)&&["S4","S6"].includes(a.metadata.role)));
      });
      // Core issuance/completion uses the actual runtime transaction and the
      // same repository used by the HTTP and confirmed AI commands.
      const repeat={incident_type:"Hochwasser",title:"CI Serie",due_minutes:60,repeat_minutes:30,sort_order:0};
      const endRepeat={...repeat,title:"CI nach Stabsende",sort_order:1};
      const deleted={...repeat,title:"CI löschen",sort_order:2};
      const disabled={...repeat,title:"CI deaktivieren",sort_order:3};
      const orphan={...repeat,title:"CI verwaist",sort_order:4};
      const aiRepeat={...repeat,title:"CI KI Serie",sort_order:6};
      const nextEvent={incident_type:"Sturm und Unwetter",title:"CI andere Einsatzart",sort_order:5};
      const templates=await saveCheck("EL",[repeat,endRepeat,deleted,disabled,orphan,nextEvent,aiRepeat,{...repeat,title:"CI inaktiv",active:false}]);
      const templateId=title=>templates.items.find(i=>i.title===title).id;
      await registry.configTransaction(c=>c.query("UPDATE public.checklist_items SET incident_type='CI entfernte Einsatzart' WHERE id=$1",[templateId(orphan.title)]));
      assert.ok((await readCheck("EL")).items.some(i=>i.incident_type==="CI entfernte Einsatzart"));
      assert.deepEqual(await checkRepo.activeFor("CI entfernte Einsatzart"),generic.items);
      const check=createOperationalChecklistCommands({domain:runtimeDomain,repository:checkRepo,getDefaultDueMinutes:async()=>15});
      const checkTasks=createOperationalTaskCommands({domain:runtimeDomain,checklist:check,getDefaultDueMinutes:async()=>15});
      const lifecycleCheck=createOperationalLifecycleCommands({domain:runtimeDomain,checklist:check,loadTemplates:async()=>[],loadEtbPolicy:async()=>null,loadDisasterCategories:async()=>["Hochwasser","Sturm und Unwetter"]});
      const checklistRows=role=>runtimeDomain.snapshot(async(_state,read)=>(await read.taskBoards({roleIds:[role]}))[role].items.filter(i=>i.meta?.checklist));
      await assert.rejects(check.issue({scope:active}),{status:409});
      await lifecycleCheck.updateSettings({scope:runtimeScope,actor:checkActor,patch:{ausgangslage:"CI Ausgangslage",artDesEreignisses:"Unbekannt"}});
      assert.equal((await runtimeDomain.lifecycle.read()).event_type,null);
      const etbBefore=(await registry.withCoreDbClient(c=>c.query("SELECT count(*)::int AS n FROM public.einfo_etb WHERE scenario_id=$1",[runtimeScope.id]))).rows[0].n;
      await assert.rejects(lifecycleCheck.updateSettings({scope:runtimeScope,actor:checkActor,patch:{artDesEreignisses:"Brand"}}),{status:400});
      const issued=await lifecycleCheck.updateSettings({scope:runtimeScope,actor:checkActor,patch:{artDesEreignisses:"Hochwasser"}});
      assert.equal(issued.issued,7);
      assert.equal(issued.config.ausgangslage,"CI Ausgangslage");
      assert.equal(issued.config.artDesEreignisses,"Hochwasser");
      const started=(await runtimeDomain.lifecycle.read()).started_at;
      const [onceTask]=await checklistRows("S4"),[genericTask]=await checklistRows("S6");
      assert.equal(onceTask.title,once.title);
      assert.equal(onceTask.type,"Auftrag");
      assert.equal(onceTask.status,"Neu");
      assert.equal(Date.parse(onceTask.dueAt),new Date(started).getTime()+25*60000);
      assert.equal(Date.parse(genericTask.dueAt),new Date(started).getTime()+15*60000);
      assert.equal(genericTask.createdBy,"Checkliste");
      assert.deepEqual((await checklistRows("EL")).map(i=>i.title),[repeat.title,endRepeat.title,deleted.title,disabled.title,aiRepeat.title]);
      assert.deepEqual(await check.issue({scope:runtimeScope}),{issued:0});
      await assert.rejects(checkTasks.create({scope:runtimeScope,roleId:"EL",actor:checkActor,payload:{title:"CI gefälscht",clientId:"checklist:fake"}}),{status:400});
      const rowFor=async(title,series=1)=>(await checklistRows("EL")).find(i=>i.title===title&&i.meta.checklist.series===series);
      const first=await rowFor(repeat.title);
      const change=(task,toStatus,service=checkTasks)=>service.changeStatus({scope:runtimeScope,roleId:"EL",taskId:task.id,expectedRevision:task.revision,actor:checkActor,toStatus});
      const rollbackDomain=createOperationalDomain({dataDir:payloadDir,transaction:fn=>registry.coreTransaction(async c=>{
        await fn(c);throw Error("injected checklist completion rollback");
      })});
      const brokenTasks=createOperationalTaskCommands({domain:rollbackDomain,checklist:check,getDefaultDueMinutes:async()=>15});
      await assert.rejects(change(first,"Erledigt",brokenTasks),/injected checklist completion rollback/);
      assert.equal((await rowFor(repeat.title)).status,"Neu");
      assert.equal(await rowFor(repeat.title,2),undefined);
      const requests=await Promise.allSettled([change(first,"Erledigt"),change(first,"Erledigt")]);
      assert.equal(requests.filter(r=>r.status==="fulfilled").length,1);
      assert.equal(requests.find(r=>r.status==="rejected").reason.status,409);
      const successor=await rowFor(repeat.title,2);
      assert.equal(successor.status,"Neu");
      assert.equal(Date.parse(successor.dueAt),Date.parse(first.dueAt)+30*60000);
      assert.equal(successor.meta.checklist.repeatMinutes,30);
      const historical=await rowFor(repeat.title);
      await change(historical,"In Bearbeitung");
      assert.equal((await rowFor(repeat.title)).meta.checklist.stopped,true);
      await change(await rowFor(repeat.title),"Erledigt");
      assert.equal((await rowFor(repeat.title,2)).id,successor.id);
      await checkTasks.stopRepeat({scope:runtimeScope,roleId:"EL",taskId:successor.id,actor:checkActor,expectedRevision:successor.revision});
      const stopped=await rowFor(repeat.title,2);
      assert.equal(stopped.meta.checklist.stopped,true);
      await checkTasks.reorder({scope:runtimeScope,roleId:"EL",taskId:stopped.id,actor:checkActor,expectedRevision:stopped.revision,toStatus:"Erledigt"});
      assert.equal(await rowFor(repeat.title,3),undefined);
      const aiFirst=await rowFor(aiRepeat.title);
      await checkTasks.reorder({scope:runtimeScope,roleId:"EL",taskId:aiFirst.id,actor:checkActor,expectedRevision:aiFirst.revision,toStatus:"Erledigt"});
      const aiSecond=await rowFor(aiRepeat.title,2);
      assert.ok(aiSecond);
      const {createAiActionCommands}=await import("../services/aiActionCommands.mjs");
      const checkAi=createAiActionCommands({domain:runtimeDomain,checklist:check,authorize:async()=>{},getDefaultDueMinutes:async()=>15});
      const aiArgs={scope:runtimeScope,actor:{...checkActor,roles:["EL"]},role:"EL"};
      const proposal=await checkAi.prepare({...aiArgs,input:{action:"task.status",parameters:{id:aiSecond.id,status:"Erledigt"}}});
      assert.equal((await checkAi.resolve({...aiArgs,id:proposal.id,confirm:true})).status,"confirmed");
      assert.ok((await checkAi.resolve({...aiArgs,id:proposal.id,confirm:true})).replayed);
      const aiThird=await rowFor(aiRepeat.title,3);
      assert.ok(aiThird);
      assert.equal(await rowFor(aiRepeat.title,4),undefined);
      await checkTasks.stopRepeat({scope:runtimeScope,roleId:"EL",taskId:aiThird.id,actor:checkActor,expectedRevision:aiThird.revision});
      const history=(await registry.withCoreDbClient(c=>c.query("SELECT action,actor_id,snapshot FROM public.task_history WHERE task_id=$1 ORDER BY revision",[first.id]))).rows;
      assert.equal(history[0].actor_id,"system:checklist");
      assert.equal(history[0].snapshot.details.meta.checklist.series,1);
      assert.equal(history.at(-1).snapshot.details.meta.checklist.stopped,true);
      const deleteTask=await rowFor(deleted.title);
      await checkTasks.remove({scope:runtimeScope,roleId:"EL",taskId:deleteTask.id,actor:checkActor,expectedRevision:deleteTask.revision});
      assert.equal(await rowFor(deleted.title),undefined);
      const configEL=await readCheck("EL");
      await saveCheck("EL",configEL.items.map(i=>i.id===templateId(disabled.title)?{...i,active:false}:i));
      await change(await rowFor(disabled.title),"Erledigt");
      assert.equal(await rowFor(disabled.title,2),undefined);
      const switched=await lifecycleCheck.updateSettings({scope:runtimeScope,actor:checkActor,patch:{artDesEreignisses:"Sturm und Unwetter"}});
      assert.equal(switched.issued,1);
      assert.ok(await rowFor(nextEvent.title));
      assert.ok(await rowFor(repeat.title));
      assert.equal((await lifecycleCheck.updateSettings({scope:runtimeScope,actor:checkActor,patch:{artDesEreignisses:"Hochwasser"}})).issued,0);
      assert.equal(await rowFor(deleted.title),undefined);
      assert.equal((await registry.withCoreDbClient(c=>c.query("SELECT count(*)::int AS n FROM public.einfo_etb WHERE scenario_id=$1",[runtimeScope.id]))).rows[0].n,etbBefore);
      const checkAfterEnd=await rowFor(endRepeat.title);
      finishChecklistChecks=async()=>{
        await assert.rejects(check.issue({scope:runtimeScope}),{status:409});
        await change(checkAfterEnd,"Erledigt");
        assert.equal(await rowFor(endRepeat.title,2),undefined);
        for(const role of ["S4","S6","EL"])await saveCheck(role,configBefore[role].items);
      };
      }


      const runtimeCard=randomUUID();
      await assert.rejects(runtimeDomain.atomic({scope:runtimeScope,board:true},async tx=>{
        assert.ok(Array.isArray(await tx.incidents.list()));
        assert.ok(Array.isArray(await tx.resources.groups()));
        const created=await tx.incidents.create({id:runtimeCard,actor,input:{title:"Runtime",columnId:"neu",sortOrder:0}});
        assert.equal(created.incident.id,runtimeCard);
        throw Error("runtime rollback probe");
      }),/runtime rollback probe/);
      assert.ok(!(await runtimeDomain.snapshot((_state,r)=>r.incidents.list())).some(row=>row.id===runtimeCard));
      const {createOperationalChatbot}=await import("../services/operationalChatbot.mjs");
      const chatbot=createOperationalChatbot({getOnlineRoles:async()=>["S2"]});
      const simSnapshot=await runtimeDomain.snapshot((state,read)=>chatbot.read(read,state));
      assert.deepEqual(simSnapshot.roles.active,["S2"]);
      await runtimeDomain.atomic({scope:runtimeScope,board:true},tx=>tx.incidents.create({id:randomUUID(),actor,input:{title:"CI Einsatzstelle",columnId:"neu",sortOrder:0}}));
      const {createAiActionCommands}=await import("../services/aiActionCommands.mjs");
      const aiCommands=createAiActionCommands({domain:runtimeDomain,authorize:async()=>{}});
      const aiActor={id:"ci-ai-user",label:"CI KI",roles:["S3"]};
      const aiArgs={scope:runtimeScope,actor:aiActor,role:"S3"};
      const aiTitle="CI bestätigte Aufgabe "+randomUUID();
      const aiProposal=await aiCommands.prepare({...aiArgs,input:{action:"task.create",parameters:{title:aiTitle}}});
      const aiCount=()=>runtimeDomain.snapshot(async(_state,read)=>(await read.tasks.list({roleId:"S3"})).filter(t=>t.title===aiTitle).length);
      assert.equal(await aiCount(),0);
      const aiResolve=()=>aiCommands.resolve({...aiArgs,id:aiProposal.id,confirm:true});
      const aiStart=performance.now();
      const aiResults=await Promise.all(Array.from({length:20},aiResolve));
      console.log("AI load: 20 concurrent confirmation requests in",Math.round(performance.now()-aiStart),"ms");
      assert.equal(aiResults.filter(r=>r.replayed).length,19);
      assert.equal(await aiCount(),1);
      assert.equal(new Set(aiResults.map(r=>r.result.item.id)).size,1);
      const protocolProposal=await aiCommands.prepare({...aiArgs,input:{action:"protocol.create",parameters:{
        datum:"2026-12-10",zeit:"12:00",direction:"intern",messageType:"Info",sender:"CI",content:"CI KI Meldung "+randomUUID()}}});
      const protocolAction=await aiCommands.resolve({...aiArgs,id:protocolProposal.id,confirm:true});
      assert.ok(protocolAction.result.nr>0);
      assert.equal((await aiCommands.resolve({...aiArgs,id:protocolProposal.id,confirm:true})).result.nr,protocolAction.result.nr);
      const etbProposal=await aiCommands.prepare({...aiArgs,input:{action:"etb.create",parameters:{direction:"intern",information:"CI KI ETB"}}});
      const etbAction=await aiCommands.resolve({...aiArgs,id:etbProposal.id,confirm:true});
      assert.ok(etbAction.result.entry.nr>0);
      assert.equal((await aiCommands.resolve({...aiArgs,id:etbProposal.id,confirm:true})).result.entry.nr,etbAction.result.entry.nr);
      const {createAiMemoryRepository}=await import("../services/aiMemoryRepository.mjs");
      const memory=createAiMemoryRepository({transaction:registry.coreTransaction});
      const storeKnowledge=async(scopeKind,subject)=>{
        const proposal=await aiCommands.prepare({...aiArgs,input:{action:"memory.store",parameters:{scope:scopeKind,subject,content:"CI Information"}}});
        return (await aiCommands.resolve({...aiArgs,id:proposal.id,confirm:true})).result.knowledge;
      };
      const privateKnowledge=await storeKnowledge("user","CI Dauerwissen");
      const incidentKnowledge=await storeKnowledge("incident","CI Einsatzwissen");
      const privateSearch=await memory.list({...aiArgs,query:"CI"});
      assert.ok(privateSearch.some(r=>r.id===privateKnowledge.id));
      assert.ok(privateSearch.some(r=>r.id===incidentKnowledge.id));
      const otherSearch=await memory.list({...aiArgs,actor:{...aiActor,id:"other"},query:"CI"});
      assert.ok(!otherSearch.some(r=>r.id===privateKnowledge.id));
      assert.ok((await memory.list({scope:runtimeScope,sharedOnly:true,query:"CI"})).some(r=>r.id===incidentKnowledge.id));
      assert.ok(!(await memory.list({scope:runtimeScope,sharedOnly:true,query:"CI"})).some(r=>r.id===privateKnowledge.id));
      const roleKnowledge=await storeKnowledge("role","CI Rollenwissen");
      const roleBatch=await memory.forRoles({roles:["S3","S2"],query:"CI"});
      assert.ok(roleBatch.S3.some(r=>r.id===roleKnowledge.id));
      assert.ok(!roleBatch.S2.some(r=>r.id===roleKnowledge.id));
      assert.ok(!roleBatch.S3.some(r=>r.id===privateKnowledge.id));
      const {createAiConversationRepository}=await import("../services/aiConversationRepository.mjs");
      const conversationRepository=createAiConversationRepository({transaction:registry.coreTransaction});
      const chatTurn={conversationId:randomUUID(),turnId:randomUUID(),actorId:aiActor.id,actorLabel:aiActor.label,role:"S3",question:"CI Frage",answer:"CI Antwort"};
      assert.equal((await conversationRepository.store({scope:runtimeScope,input:chatTurn})).replayed,false);
      assert.equal((await conversationRepository.store({scope:runtimeScope,input:chatTurn})).replayed,true);
      const {createAiFeedbackRepository}=await import("../services/aiFeedbackRepository.mjs");
      const feedback=createAiFeedbackRepository({transaction:registry.coreTransaction});
      const rating={actorId:aiActor.id,role:"S3",suggestionId:"ci-rating",analysisId:"ci-analysis",helpful:true,title:"CI Rückmeldung",correctedTitle:"Korrigiert"};
      await feedback.store({scope:runtimeScope,eventType:"CI-event",input:rating});
      assert.ok((await feedback.forAnalysis({scope:runtimeScope,eventType:"CI-event",learning:false})).some(r=>r.suggestion_id===rating.suggestionId));
      assert.ok(!(await feedback.forAnalysis({scope:{id:otherScenario},eventType:"CI-event",learning:false})).some(r=>r.suggestion_id===rating.suggestionId));
      assert.ok((await feedback.forAnalysis({scope:{id:otherScenario},eventType:"CI-event",learning:true})).some(r=>r.suggestion_id===rating.suggestionId));
      await scenarios.end(nextStart);
      await finishChecklistChecks();

      // Vorgabe 06.12.2026: Board nach Stabsende weiter schreibbar, Journale/Aufgaben/Ablage nicht.
      assert.equal(await runtimeDomain.atomic({scope:runtimeScope,board:true},async tx=>(await tx.incidents.list()).length>0),true);
      await assert.rejects(runtimeDomain.atomic({scope:runtimeScope},tx=>tx.protocolLocks.releaseForActor({actor:{id:"x",label:"x"}})),{status:409,code:"EINFO_WORKSPACE_ENDED"});
      // Vorgabe 07.12.2026: Aufgaben bleiben auch nach Stabsende anleg- und bearbeitbar.
      const endedTasks=createOperationalTaskCommands({domain:runtimeDomain,getDefaultDueMinutes:async()=>60});
      const endedActor={id:"ended-task-actor",label:"S2"};
      const endedTask=await endedTasks.create({scope:runtimeScope,roleId:"S2",payload:{title:"Nach Stabsende"},actor:endedActor});
      assert.equal(endedTask.item.title,"Nach Stabsende");
      await endedTasks.edit({scope:runtimeScope,roleId:"S2",taskId:endedTask.item.id,payload:{title:"Nach Stabsende geändert"},actor:endedActor});
      await endedTasks.changeStatus({scope:runtimeScope,roleId:"S2",taskId:endedTask.item.id,toStatus:"Erledigt",actor:endedActor});
      // Board-Reset wie Neuinstallation: Einsatzdaten weg, Geschäftsbuch bleibt.
      const gzBefore=await transaction(owner=>count(owner,"public.protocol_entries"));
      // „Board zurücksetzen“ löst Einsatzbezüge ohne neue Revision; die Kennung der Meldungsliste muss das erfassen.
      await transaction(owner=>owner.query(`UPDATE public.protocol_entries SET incident_id=(SELECT id FROM public.incidents WHERE scenario_id=$1 LIMIT 1)
        WHERE id=(SELECT id FROM public.protocol_entries WHERE scenario_id=$1 ORDER BY gz LIMIT 1)`,[runtimeScope.id]));
      const listVersion=()=>runtimeDomain.snapshot(async(_state,read)=>({version:JSON.stringify(await read.protocolVersion()),
        related:(await read.protocolEntries()).filter(item=>item.relatedIncidentId).length}));
      const beforePurge=await listVersion();
      assert.ok(beforePurge.related>0);
      const purged=await runtimeDomain.atomic({scope:runtimeScope,board:true},tx=>tx.incidents.purge({}));
      const afterPurge=await listVersion();
      assert.equal(afterPurge.related,0);
      assert.notEqual(afterPurge.version,beforePurge.version);
      assert.ok(Number(purged.counts.incidents)>0);
      for(const table of ["incidents","incident_sections","incident_assignments","unit_assignments","vehicle_positions","group_status","unit_status"])
        assert.equal(await transaction(owner=>owner.query(`SELECT count(*)::int AS n FROM public.${table} WHERE scenario_id=$1`,[runtimeScope.id]).then(r=>r.rows[0].n)),0,table);
      assert.equal(await transaction(owner=>owner.query("SELECT next_incident::int AS n FROM public.scenario_sequences WHERE scenario_id=$1",[runtimeScope.id]).then(r=>r.rows[0].n)),1);
      assert.equal(await transaction(owner=>count(owner,"public.protocol_entries")),gzBefore);
      await transaction(async owner=>{
        await owner.query("INSERT INTO public.scenarios(id,title,stab,exercise,status) VALUES($1,'Test','Stab',true,'planned'),($2,'Other','Stab',true,'planned')",[scenarioId,otherScenario]);
        await owner.query("INSERT INTO public.tasks(id,scenario_id,role_id,role_label,title,status) VALUES($1,$2,'S3','S3','Test','open')",[taskId,scenarioId]);
      });
      const payloads=createOperationalPayloads({dataDir:payloadDir,transaction,maxBytes:1024});
      const parent={kind:"task",id:taskId};
      const publish=(bytes,extra={})=>payloads.publish({scenarioId,parent,originalName:"test.txt",source:Readable.from([Buffer.from(bytes)]),requestId:randomUUID(),...extra});
      const requestId=randomUUID();
      rollbackNext=true;
      await assert.rejects(publish("first",{requestId}),/injected before commit/);
      assert.equal(await transaction(owner=>count(owner,"public.attachment_references")),0);
      const first=await publish("first",{requestId});
      assert.equal(first.id,requestId);
      assert.equal((await publish("first",{requestId})).id,first.id);
      const contenders=await Promise.allSettled(["second A","second B"].map(bytes=>publish(bytes,{previousId:first.id})));
      assert.equal(contenders.filter(x=>x.status==="fulfilled").length,1);
      assert.equal(contenders.find(x=>x.status==="rejected").reason.status,409);
      const second=contenders.find(x=>x.status==="fulfilled").value;
      assert.equal(second.version,2);
      assert.equal(second.storage_key,first.storage_key);
      assert.deepEqual((await payloads.list({scenarioId,parent})).map(file=>file.id),[second.id]);
      await assert.rejects(payloads.remove({scenarioId,parent,id:first.id}),{status:409});
      assert.deepEqual(await payloads.remove({scenarioId,parent,id:second.id,actor,roleId:"S3"}),{removed:true});
      assert.deepEqual(await payloads.remove({scenarioId,parent,id:second.id,actor,roleId:"S3"}),{removed:false});
      assert.deepEqual(await payloads.list({scenarioId,parent}),[]);
      await assert.rejects(payloads.openVerified({scenarioId,parent,id:second.id}),{status:404});
      // The composite FK rejects binding a file to an entity in another scenario.
      await assert.rejects(publish("wrong scenario",{scenarioId:otherScenario}),{code:"23503"});
      const emptyBackupId=randomUUID(),expiresAt=new Date(Date.now()+60_000);
      assert.deepEqual(await payloads.pinScenario({scenarioId:otherScenario,backupId:emptyBackupId,expiresAt}),[]);
      await assert.rejects(payloads.pinScenario({scenarioId,backupId:emptyBackupId,expiresAt}),{status:409});
      const backupId=randomUUID();
      const manifest=await payloads.pinScenario({scenarioId,backupId,expiresAt:new Date(Date.now()+60_000)});
      assert.deepEqual(manifest.map(x=>x.id),[first.id,second.id]);
      assert.equal(await transaction(owner=>count(owner,"public.attachment_backup_pins")),2);
      assert.equal(await transaction(owner=>count(owner,"public.attachment_references")),2);
      const opened=await payloads.openVerified({scenarioId,parent,id:first.id});
      try{assert.equal((await opened.handle.readFile()).toString(),"first");}
      finally{await opened.handle.close();}
      await registry.withCoreDbClient(async c=>{
        assert.equal(await count(c,"public.attachment_references"),2);
        await assert.rejects(c.query("UPDATE public.attachment_references SET sha256=sha256 WHERE false"),{code:"42501"});
        await assert.rejects(c.query("DELETE FROM public.attachment_references WHERE false"),{code:"42501"});
      });
      await assert.rejects(initialSetup.reset(resetCommand),{status:409});
      await transaction(c=>c.query("UPDATE public.attachment_backup_sets SET expires_at=clock_timestamp()-interval '1 minute'"));
      const payloadPath=path.join(payloadDir,first.storage_key,first.version+"-"+first.id);
      await fs.chmod(payloadPath,0o600);
      await fs.writeFile(payloadPath,"broken");
      await assert.rejects(initialSetup.reset(resetCommand),/Archivdatei beschädigt/);
      assert.equal(await transaction(c=>count(c,"public.attachment_references")),2);
      await fs.writeFile(payloadPath,"first");await fs.chmod(payloadPath,0o400);
      rollbackNext=true;
      await assert.rejects(initialSetup.reset(resetCommand),/injected before commit/);
      assert.equal(await transaction(c=>count(c,"public.attachment_references")),2);
      assert.equal((await scenarios.read()).scenario_id,nextStart.id);
      const receipt=await initialSetup.reset(resetCommand);
      const postResetKnowledge=await memory.list({scope:{id:resetCommand.newWorkspace.id},actor:aiActor,role:"S3",query:"CI"});
      assert.ok(postResetKnowledge.some(r=>r.id===privateKnowledge.id));
      assert.ok(!postResetKnowledge.some(r=>r.id===incidentKnowledge.id));
      assert.equal(await transaction(async c=>(await c.query("SELECT count(*)::int AS n FROM ai_memory.knowledge WHERE id=$1",[incidentKnowledge.id])).rows[0].n),0);

      assert.equal(await transaction(async c=>(await c.query("SELECT count(*)::int AS n FROM ai_memory.conversations WHERE turn_id=$1",[chatTurn.turnId])).rows[0].n),0);
      assert.ok((await feedback.forAnalysis({scope:{id:resetCommand.newWorkspace.id},eventType:"CI-event",learning:true})).some(r=>r.suggestion_id===rating.suggestionId));
      assert.equal(receipt.replayed,false);
      assert.equal(receipt.row_counts.attachment_references,2);
      assert.ok(receipt.row_counts.protocol_history>0);
      // inkl. Mehrkopien-Druck, der nach einem Einzeldruck die Inhaltsfelder der MS sperrt, und Druck aus der Kennungsprüfung
      assert.equal(receipt.row_counts.protocol_print_history,7);
      const zipPath=path.join(payloadDir,"archive","operational-core",receipt.archive_name);
      const manifestData=JSON.parse(execFileSync("unzip",["-p",zipPath,"manifest.json"],{encoding:"utf8"}));
      assert.equal(manifestData.format,"einfo-core-archive-v2");
      assert.equal(manifestData.requestId,resetCommand.requestId);
      for(const [relative,expected] of Object.entries(manifestData.files)){
        const content=execFileSync("unzip",["-p",zipPath,relative]);
        assert.equal(content.length,expected.bytes,relative);
        assert.equal(createHash("sha256").update(content).digest("hex"),expected.sha256,relative);
      }
      assert.equal(Object.keys(manifestData.files).length,Object.keys(manifestData.rowCounts).length+2);
      assert.equal(manifestData.rowCounts.attachment_references,2);
      const archivedPrints=execFileSync("unzip",["-p",zipPath,"tables/protocol_print_history.jsonl"],{encoding:"utf8"}).trim().split("\n").map(line=>JSON.parse(line));
      assert.equal(archivedPrints.length,7);
      assert.equal(archivedPrints.filter(row=>row.print_mode==="line").length,1);
      assert.ok(archivedPrints.filter(row=>Number(row.printed_revision)===0&&row.print_mode!=="line").length===3);
      assert.equal(archivedPrints.find(row=>row.id===attempt.attemptId).page_count,3);
      assert.equal(execFileSync("unzip",["-p",zipPath,"payloads/"+first.id],{encoding:"utf8"}),"first");
      assert.equal((await scenarios.read()).status,"planned");
      assert.equal((await scenarios.read()).scenario_id,resetCommand.newWorkspace.id);
      await transaction(async c=>{
        for(const table of OPERATIVE_TABLES)assert.equal(await count(c,"public."+table),["scenario_sequences","scenarios"].includes(table)?1:0,table);
        const seq=(await c.query("SELECT next_gz,next_incident FROM public.scenario_sequences")).rows[0];
        assert.deepEqual(seq,{next_gz:"1",next_incident:"1"});
      });
      assert.equal((await initialSetup.reset(resetCommand)).archive_name,receipt.archive_name);
      const oldReservations=await transaction(c=>c.query("SELECT kind,value FROM public.archived_scope_ids"));
      for(const [kind,value] of [["scenario",active.id],["generation",active.generation],["scenario",normalParams.id],["scenario",nextStart.id],["generation",nextStart.generation]]){
        assert.ok(oldReservations.rows.some(row=>row.kind===kind&&row.value===value),kind+":"+value);
      }
      await assert.rejects(initialSetup.reset({...resetCommand,requestId:randomUUID(),
        expectedScope:{id:resetCommand.newWorkspace.id,generation:null},newWorkspace:{...resetCommand.newWorkspace,id:active.id}}),{status:409});
      await assert.rejects(scenarios.start({...startParams,id:"old-generation-"+randomUUID(),generation:active.generation}),{status:409});
      await assert.rejects(initialSetup.reset({...resetCommand,newWorkspace:{...resetCommand.newWorkspace,title:"Anders"}}),{status:409});
      // The Stabsstart variant archives the current normal workspace AND
      // commits active scenario, ETB boundary and fresh sequences together.
      const startCommand={requestId:randomUUID(),expectedScope:{id:resetCommand.newWorkspace.id,generation:null},
        newWorkspace:{id:"staff-"+randomUUID(),title:"Hochwasser",stab:"CI"},actor,templates:[{id:"fresh-template",label:"LF",ort:"CI",mannschaft:4}],
        start:{generation:randomUUID(),exercise:false,eventType:"Hochwasser",initialSituation:"Test",weather:{description:"Regen"},details:{bbox:[14,46,15,47]}}};
      rollbackNext=true;
      await assert.rejects(initialSetup.resetAndStart(startCommand),/injected before commit/);
      assert.equal((await scenarios.read()).scenario_id,resetCommand.newWorkspace.id);
      assert.equal((await scenarios.read()).active,false);
      await assert.rejects(initialSetup.resetAndStart({...startCommand,requestId:randomUUID(),start:{...startCommand.start,generation:active.generation}}),{status:409});
      const startReceipt=await initialSetup.resetAndStart(startCommand);
      assert.equal(startReceipt.active,true);
      assert.equal(startReceipt.new_generation,startCommand.start.generation);
      assert.equal((await scenarios.read()).active,true);
      assert.equal((await scenarios.read()).generation,startCommand.start.generation);
      await transaction(async c=>{
        const rows=(await c.query("SELECT id,scenario_id,lifecycle_key,nr FROM public.einfo_etb")).rows;
        assert.equal(rows.length,1);assert.equal(rows[0].id,startCommand.start.generation);
        assert.equal(rows[0].scenario_id,startCommand.newWorkspace.id);assert.equal(rows[0].lifecycle_key,"start");
        assert.equal(await count(c,"public.initialsetup_history"),2);
      });
      assert.equal((await initialSetup.resetAndStart(startCommand)).archive_name,startReceipt.archive_name);
      await assert.rejects(initialSetup.resetAndStart({...startCommand,start:{...startCommand.start,details:{changed:true}}}),{status:409});
      const lastScope={id:startCommand.newWorkspace.id,generation:startCommand.start.generation};
      assert.equal((await units.list({scenarioId:lastScope.id}))[0].unit_id,"fresh-template");
      // Scenario edits must not rewrite the captured business context or
      // silently resurrect a stale workspace.
      const newInput={...input,messageType:"Lage",details:{businessContext:{scenarioId:lastScope.id,einsatztitel:"gefälscht"} }};
      const lastProtocol=(await protocol.create({scope:lastScope,actor,requestKey:randomUUID(),input:newInput})).entry;
      assert.deepEqual(lastProtocol.details.businessContext,{scenarioId:lastScope.id,einsatztitel:"Hochwasser",stab:"CI"});
      const patch={scope:lastScope,actor,patch:{einsatztitel:"Neue Lage",bbox:[14,46,16,48],geografischerBereich:"CI"}};
      await assert.rejects(scenarios.updateSettings({...patch,scope:active}),{status:409});
      await assert.rejects(scenarios.updateSettings({...patch,patch:{bbox:[15,46,14,47]}}),{status:400});
      rollbackNext=true;
      await assert.rejects(scenarios.updateSettings(patch),/injected before commit/);
      assert.equal((await scenarios.read()).title,"Hochwasser");
      const changed=await scenarios.updateSettings(patch);
      assert.equal(changed.title,"Neue Lage");assert.deepEqual(changed.details.bbox,[14,46,16,48]);
      await protocol.revise({scope:lastScope,id:lastProtocol.id,expectedRevision:0,actor,input:{...newInput,content:"Aktualisierte Lage"}});
      await domain.snapshot(async(state,read)=>{
        const item=await read.protocolEntry({nr:Number(lastProtocol.gz)});
        assert.equal(item.businessContext.einsatztitel,"Hochwasser");
        assert.ok(item.history.every(h=>h.after.businessContext.einsatztitel==="Hochwasser"));
        assert.equal((await read.lifecycleJournal()).length,1);
      });
      const etbPolicy={version:1,rules:Object.fromEntries(Object.keys(DEFAULT_ETB_RULES).map(k=>[k,"auto"]))};
      rollbackNext=true;
      await assert.rejects(scenarios.end({...lastScope,actor,etbPolicy}),/injected before commit/);
      assert.equal((await scenarios.read()).active,true);
      assert.equal(await transaction(c=>count(c,"public.einfo_etb")),1);
      const regionalEvent={key:"regional:"+randomUUID(),rule:"regional.pegel",scenarioId:lastScope.id,
        generation:lastScope.generation,eventTime:new Date().toISOString(),direction:"intern",sender:"eHYD",
        information:"Pegel gestiegen",regional:{kind:"worse",after:{source:"pegel",provider:"eHYD",name:"Testpegel",value:123,unit:"cm"}}};
      const pending={...regionalEvent,key:"regional:"+randomUUID()};
      assert.equal(await domain.etb.publishRegional(lastScope,[regionalEvent,pending]),2);
      assert.equal(await domain.etb.publishRegional(lastScope,[regionalEvent,pending]),0);
      assert.equal(await transaction(c=>count(c,"public.einfo_etb")),1);
      const accept={scenarioId:lastScope.id,sourceKey:regionalEvent.key,decision:"accept",notes:"Kontrollieren"};
      rollbackNext=true;
      await assert.rejects(sqlEtb.decide(accept,etbUser,lastScope),/injected before commit/);
      const decisions=await Promise.allSettled([sqlEtb.decide(accept,etbUser,lastScope),sqlEtb.decide(accept,etbUser,lastScope)]);
      assert.equal(decisions.filter(result=>result.status==="fulfilled").length,1);
      assert.equal(decisions.find(result=>result.status==="rejected").reason.status,409);
      const accepted=decisions.find(result=>result.status==="fulfilled").value.entry;
      assert.equal(accepted.regional.after.value,123);
      await sqlEtb.edit(accepted.id,{scenarioId:lastScope.id,revision:0,information:"Fachlich ergänzt",sender:"eHYD",
        direction:"intern",eventTime:regionalEvent.eventTime},etbUser,lastScope);
      const stored=(await sqlEtb.list()).entries.find(row=>row.id===accepted.id);
      assert.equal(stored.regional.after.value,123);
      await assert.rejects(transaction(c=>c.query("UPDATE public.einfo_etb SET request_payload='{}' WHERE id=$1",[accepted.id])),
        {code:"23514"});
      await scenarios.end({...lastScope,actor,etbPolicy});
      await transaction(async c=>{
        const rows=(await c.query("SELECT nr,lifecycle_key,source_mode FROM public.einfo_etb ORDER BY nr")).rows;
        assert.equal(rows.at(-1).lifecycle_key,"end");
        assert.equal(rows.filter(r=>r.source_mode==="auto").length,2);
        const remaining=(await c.query("SELECT status,payload FROM public.einfo_etb_candidates WHERE source_key=$1",[pending.key])).rows[0];
        assert.equal(remaining.status,"ignored");
        assert.equal(remaining.payload.regional,undefined);
      });
      await domain.snapshot(async(state,read)=>{
        assert.equal(state.active,false);
        assert.deepEqual((await read.lifecycleJournal()).map(r=>r.action),["start","end"]);
      });
      await assert.rejects(scenarios.updateSettings(patch),{status:409});
      await assert.rejects(scenarios.prepareNormal({...normalParams,id:active.id}),{status:409});
      assert.equal((await initialSetup.resetAndStart(startCommand)).active,false);
      await assert.rejects(initialSetup.resetAndStart({...startCommand,requestId:randomUUID(),
        expectedScope:{id:startCommand.newWorkspace.id,generation:startCommand.start.generation},
        newWorkspace:{...startCommand.newWorkspace,id:"reused-"+randomUUID()}}),{status:409});
      await assert.rejects(scenarios.start({...nextStart,generation:randomUUID()}),{status:409});
      await registry.withCoreDbClient(async c=>{
        assert.ok((await count(c,"public.initialsetup_history"))>0);
        await assert.rejects(c.query("DELETE FROM public.initialsetup_history WHERE false"),{code:"42501"});
        await assert.rejects(c.query("DELETE FROM public.manual_archive_history WHERE false"),{code:"42501"});
        await assert.rejects(c.query("UPDATE public.manual_archive_history SET actor_label='x' WHERE false"),{code:"42501"});
        await assert.rejects(c.query("SELECT public.lock_operational_archive($1,$2)",["foreign-workspace",null]),{code:"P0001"});
      });
    }finally{await fs.rm(payloadDir,{recursive:true,force:true});}
    // Config owns mailbox settings and credentials; Core owns the operational mail index.
    const {createConfigMailboxStore}=await import("../services/configMailboxStore.mjs");
    const {sanitizeMailboxConfig,publicMailboxConfig}=await import("../services/mailboxService.js");
    const mailbox=createConfigMailboxStore({transaction:registry.configTransaction,coreRead:registry.withCoreDbClient,coreWrite:registry.coreTransaction,env});
    const mailboxConfig=await mailbox.getConfig();
    assert.equal(mailboxConfig.pollSeconds,60);
    const config=await mailbox.saveConfig(old=>sanitizeMailboxConfig({pollSeconds:90,mailboxes:{
      S2:{imap:{host:"imap.example.test",user:"s2",pass:"ci-imap-secret"},smtp:{host:"smtp.example.test",pass:"ci-smtp-secret"}},
      MS:{imap:{host:"imap.example.test",user:"ms",pass:"ci-ms-secret"},smtp:{}}
    }},old),1);
    assert.equal(config.revision,1);
    assert.equal((await mailbox.getConfig()).mailboxes.S2.imap.pass,"ci-imap-secret");
    assert.equal(publicMailboxConfig(config).mailboxes.S2.imap.pass,"");
    await registry.withConfigDbClient(async c=>{
      const settings=(await c.query("SELECT settings FROM public.mailboxes WHERE role_key='S2'")).rows[0].settings;
      assert.equal(Object.hasOwn(settings.imap,"pass"),false);
      const secret=(await c.query("SELECT ciphertext FROM public.encrypted_module_secrets WHERE module='mailbox' AND name='S2'")).rows[0].ciphertext;
      assert.equal(secret.includes(Buffer.from("ci-imap-secret")),false);
      const audit=(await c.query("SELECT actor_id,metadata FROM public.system_audit WHERE action='mailbox.update' ORDER BY recorded_at DESC LIMIT 1")).rows[0];
      assert.equal(audit.actor_id,"1");
      assert.equal(audit.metadata.revision,1);
      assert.equal(JSON.stringify(audit.metadata).includes("ci-imap-secret"),false);
    });
    const id=randomUUID(),index=await mailbox.readIndex("S2"),stale=await mailbox.readIndex("S2");
    index.uidValidity="7";index.lastUid=12;
    index.messages.push({id,date:new Date().toISOString(),folder:"inbox",attachments:[{n:0,filename:"test.txt",size:7},{n:1,filename:"test2.txt",size:8}]});
    index.pending.set(id,{body:{text:"CI mail",html:""},attachments:new Map([[0,Buffer.from("payload")],[1,Buffer.from("payload2")]])});
    await mailbox.writeIndex("S2",index);
    assert.equal((await mailbox.readBody("S2",id)).text,"CI mail");
    assert.equal((await mailbox.readAttachment("S2",id,0)).toString(),"payload");
    const attachments=await mailbox.readAttachments("S2",id,[1,0]);
    assert.equal(attachments.get(1).toString(),"payload2");
    assert.equal(attachments.get(0).toString(),"payload");
    assert.equal((await mailbox.readBodies("S2",[id])).get(id).text,"CI mail");
    assert.equal((await mailbox.readIndex("S2")).lastUid,12);
    await assert.rejects(mailbox.readAttachment("MS",id,0),{status:404});
    await assert.rejects(mailbox.writeIndex("S2",stale),{status:409});
    const {createFilesService}=await import("../services/filesService.js");
    const {createConfigFilesStore}=await import("../services/configFilesStore.mjs");
    const files=createFilesService({dataDir:"",hasRole:(user,role)=>user.role===role,
      store:createConfigFilesStore({transaction:registry.configTransaction}),coreRead:registry.withCoreDbClient});
    const filingUser={id:"ci-mail",role:"S2"};
    const filed=await files.addMailAttachment("",{filename:"mail-test.txt",content:attachments.get(0)},filingUser);
    await mailbox.deleteMessages("S2",index,"inbox",[id],"1");
    await assert.rejects(mailbox.readAttachment("S2",id,0),{status:404});
    assert.deepEqual((await files.fileFor(filed.path,filingUser)).content,Buffer.from("payload"));
    await files.remove(filed.path,filingUser);
    await registry.withCoreDbClient(async c=>{
      const row=(await c.query("SELECT role_key,folder,actor_id,message_ids FROM public.mailbox_deletion_audit")).rows[0];
      assert.deepEqual(row,{role_key:"S2",folder:"inbox",actor_id:"1",message_ids:[id]});
      await assert.rejects(c.query("DELETE FROM public.mailbox_deletion_audit WHERE false"),{code:"42501"});
    });
    await mailbox.saveConfig(old=>sanitizeMailboxConfig({mailboxes:{}},old),1);
    assert.deepEqual((await mailbox.getConfig()).mailboxes,{});

    // Identity now runs using the restricted application role, never the owner.
    const withIdentityOwner=async fn=>{
      const c=await connectOwner("einfo_config");
      try{return await fn(c);}finally{await c.end();}
    };
    const identity=createConfigIdentityStore({read:registry.withConfigDbClient,transaction:registry.configTransaction});
    await assert.rejects(identity.setupMaster("invalid",{username:"",password:"test"}),{code:"MISSING"});
    await assert.rejects(identity.setupMaster("invalid",null),{code:"MISSING"});
    assert.equal(await identity.hasMaster(),false);
    const adminInput={username:"LocalAdmin",password:"ci-only-admin"};
    const attempts=await Promise.allSettled([identity.setupMaster("ci-master",adminInput),identity.setupMaster("ci-master",adminInput)]);
    assert.equal(attempts.filter(r=>r.status==="fulfilled").length,1);
    assert.equal(attempts.find(r=>r.status==="rejected").reason.code,"MASTER_EXISTS");
    const adminUser=attempts.find(r=>r.status==="fulfilled").value;
    assert.deepEqual(adminUser.roles,["Admin"]);
    assert.equal(typeof adminUser.id,"number");
    assert.equal(adminUser.password_hash,undefined);
    identity.lock();
    await assert.rejects(identity.list(),{code:"MASTER_LOCKED"});
    await assert.rejects(identity.unlock("wrong"),{code:"MASTER_INVALID"});
    assert.equal(await identity.unlock("ci-master"),true);
    assert.equal((await identity.authenticate("LOCALADMIN","ci-only-admin")).id,adminUser.id);
    assert.equal(await identity.authenticate("LocalAdmin","wrong"),null);
    await assert.rejects(identity.recoverEmpty("ci-master",adminInput),{code:"USER_RECOVERY_NOT_EMPTY"});
    await assert.rejects(identity.create({username:"MissingActor",password:"ci-password",roles:["MS"]}),{code:"ACTOR_REQUIRED"});
    await assert.rejects(identity.create({username:"UnknownRole",password:"ci-password",roles:["Unknown"]},adminUser.id),{code:"ROLE_UNKNOWN"});
    const user=await identity.create({username:"TestUser",displayName:"CI",password:"ci-password",roles:["ms","LtStb","MS"]},adminUser.id);
    assert.deepEqual(user.roles,["MS","LtStb"]);
    await assert.rejects(identity.create({username:"testuser",password:"different",roles:["MS"]},adminUser.id),{code:"USERNAME_EXISTS"});
    assert.equal((await identity.list()).length,2);
    const session=await identity.createSession(user,60000);
    assert.equal((await identity.touchSession(session.token,60000)).user.id,user.id);
    assert.equal((await identity.readSession(session.token)).user.id,user.id);
    assert.deepEqual(await identity.onlineRoles(60000),["LtStb","MS"]);
    await withIdentityOwner(async c=>{
      const stored=(await c.query("SELECT token_digest FROM public.user_sessions")).rows[0];
      assert.notEqual(stored.token_digest,session.token);
      assert.match(stored.token_digest,/^[0-9a-f]{64}$/);
      assert.equal(JSON.stringify((await c.query("SELECT password_hash FROM public.users")).rows).includes("ci-password"),false);
    });
    const edited=await identity.update(user.id,{roles:["S2"],password:"changed-ci-password"},adminUser.id);
    assert.equal(edited.revision,user.revision+1);
    assert.equal(await identity.touchSession(session.token,60000),null);
    assert.equal(await identity.readSession(session.token),null);
    await assert.rejects(identity.createSession(user,60000),{code:"AUTH_INVALID"});
    assert.equal(await identity.authenticate("TestUser","ci-password"),null);
    assert.equal((await identity.authenticate("TestUser","changed-ci-password")).id,user.id);
    // Jede erfolgreiche Anmeldung zählt, abgewiesene (veraltete Revision) nicht.
    assert.deepEqual((await identity.loginCounts()).map(r=>[r.username,r.count]),[["TestUser",1]]);
    const session2=await identity.createSession(edited,60000);
    const expired=await identity.createSession(edited,60000);
    const expiredDigest=createHash("sha256").update(expired.token).digest("hex");
    await withIdentityOwner(c=>c.query("UPDATE public.user_sessions SET created_at=clock_timestamp()-interval '2 hours',last_seen_at=clock_timestamp()-interval '2 hours',expires_at=clock_timestamp()-interval '1 hour' WHERE token_digest=$1",[expiredDigest]));
    assert.equal(await identity.readSession(expired.token),null);
    assert.ok((await identity.pruneExpiredSessions()).some(row=>row.token_digest===expiredDigest));
    assert.equal(await identity.revokeSession(session2.token),true);
    assert.deepEqual(await identity.onlineRoles(60000),[]);
    const initialPolicy=await identity.getSessionPolicy();
    assert.deepEqual(initialPolicy,{idleMinutes:15,sweepSeconds:60,revision:0});
    await assert.rejects(identity.saveSessionPolicy({...initialPolicy,idleMinutes:0},adminUser.id),{status:400});
    const live=await identity.createSession(edited);
    const liveDigest=createHash("sha256").update(live.token).digest("hex");
    await withIdentityOwner(c=>c.query("UPDATE public.user_sessions SET created_at=clock_timestamp()-interval '3 minutes',last_seen_at=clock_timestamp()-interval '2 minutes' WHERE token_digest=$1",[liveDigest]));
    const shortened=await identity.saveSessionPolicy({...initialPolicy,idleMinutes:1,sweepSeconds:5},adminUser.id);
    assert.equal(shortened.policy.revision,1);
    assert.ok(shortened.expired.some(row=>row.token_digest===liveDigest));
    assert.equal(await identity.readSession(live.token),null);
    await assert.rejects(identity.saveSessionPolicy(initialPolicy,adminUser.id),{status:409});
    const newSession=await identity.createSession(edited);
    assert.ok(new Date(newSession.session.expires_at)-new Date(newSession.session.last_seen_at)<=60001);
    await identity.revokeSession(newSession.token);
    await identity.saveSessionPolicy({...shortened.policy,idleMinutes:15,sweepSeconds:60},adminUser.id);

    await identity.setFetcher({username:"fetcher",password:"ci-fetcher-secret"},adminUser.id);
    assert.equal((await identity.getFetcher()).creds.password,"ci-fetcher-secret");
    identity.lock();
    await assert.rejects(identity.getFetcher(),{code:"MASTER_LOCKED"});
    await identity.unlock("ci-master");
    assert.equal((await identity.getFetcher()).creds.username,"fetcher");
    await identity.remove(user.id,adminUser.id);
    assert.equal(await identity.getById(user.id),null);
    const recreated=await identity.create({username:"TestUser",password:"new-password",roles:["MS"]},adminUser.id);
    assert.notEqual(recreated.id,user.id);
    assert.deepEqual(await identity.loginCounts(),[]);
    await Promise.all(Array.from({length:5},()=>identity.createSession(recreated,60000)));
    assert.deepEqual((await identity.loginCounts()).map(r=>r.count),[5]);
    await identity.resetLoginCounts(adminUser.id);
    assert.deepEqual(await identity.loginCounts(),[]);
    await identity.revokeAll();
    assert.deepEqual(await identity.onlineRoles(60000),[]);
    await withIdentityOwner(async c=>{
      const audited=(await c.query("SELECT actor_id,action,metadata FROM public.system_audit WHERE action LIKE 'identity.%'")).rows;
      assert.ok(audited.every(r=>r.actor_id===String(adminUser.id)));
      assert.equal(JSON.stringify(audited).includes("password"),false);
    });
    await chatbot.withConfigDbClient(async c=>{
      for(const table of ["users","user_master","user_sessions"])await assert.rejects(c.query("SELECT * FROM public."+table),{code:"42501"});
    });
    // The same installer entry point must preserve changed defaults.
    await assert.rejects(provisionDatabaseArchitecture({admin,connectOwner,suppliedBootstrap:preSecretBootstrap}),/Config-Schlüssel fehlt bei vorhandenen Secrets/);
    assert.deepEqual(await provisionDatabaseArchitecture({admin,connectOwner,suppliedBootstrap:env}),env);
    await registry.withConfigDbClient(async c=>{
      assert.equal((await c.query("SELECT crew FROM public.unit_templates WHERE id='KLFA-1'")).rows[0].crew,0);
      assert.equal((await c.query("SELECT settings->'colors'->>'col_new' AS color FROM public.module_settings WHERE module='uiTheme'")).rows[0].color,"#123456");
    });
  } finally {
    await registry?.pauseAndDrain();
    await chatbot?.pauseAndDrain();
    // Only clean up objects proven to have been created by a successful
    // provision invocation. A failed/partial cluster is disposable in CI.
    if(env){
      for(const role of [...DATABASE_ROLES].reverse())await admin.query(`DROP DATABASE "${databaseName(role)}"`);
      for(const prefix of ["CORE","GEO","CONFIG","CHATBOT_GEO","CHATBOT_CONFIG","IMPORT","BACKUP_CORE","BACKUP_CONFIG","BACKUP_GEO"]){
        await admin.query(`DROP ROLE "${env[`EINFO_DB_${prefix}_USER`]}"`);
      }
    }
    await admin.end();
  }
});
