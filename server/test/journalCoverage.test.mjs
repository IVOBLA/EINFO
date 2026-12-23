import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { listJournals } from "../utils/journalDownloads.mjs";
import { journalContract, assertJournalCoverage } from "../../e2e/support/journal-integrity.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const families = new Set(["protocol.csv","Geschaeftsbuch.csv","Einsatztagebuch.csv","Lage_log.csv","Aufg_log_<ROLLE>.csv","contacts_audit.csv","Einsatz_upload_log.csv"]);

// Every new journal writer using the shared audit primitives requires a
// documented contract, and a real action case in the journal integration suite.
// This guards new writer modules even if they have not been wired to downloads.
const writerFamilies = {
  "server/utils/einsatztagebuch.mjs": ["Einsatztagebuch.csv"],
  "server/auditLog.mjs": ["Lage_log.csv","Aufg_log_<ROLLE>.csv","contacts_audit.csv","Einsatz_upload_log.csv"],
  "server/server.js": ["Lage_log.csv","protocol.csv"],
  "server/routes/contacts.js": ["contacts_audit.csv"],
  "server/utils/tasksService.mjs": ["Aufg_log_<ROLLE>.csv"],
  "server/utils/protocolCsv.mjs": ["protocol.csv"],
  "server/utils/boardTransaction.mjs": ["Lage_log.csv"],
};
// SQL-only journals have independent content tests, not CSV downloads.
const sqlWriterContracts={
  "server/services/operationalDemo.mjs":{tables:["system_audit"],test:"server/test/operationalServerCutoverIntegration.test.mjs"},
  "server/services/operationalEtbRepository.mjs":{tables:["einfo_etb","einfo_etb_candidates"],test:"server/test/databaseArchitectureIntegration.test.mjs"},
  "server/services/operationalScenarios.mjs":{tables:["operational_audit","einfo_etb"],test:"server/test/databaseArchitectureIntegration.test.mjs"},
  "server/services/operationalInitialSetup.mjs":{tables:["operational_audit"],test:"server/test/operationalServerCutoverIntegration.test.mjs"},
  "server/services/operationalRepository.mjs":{tables:["operational_audit"],test:"server/test/databaseArchitectureIntegration.test.mjs"},
  "server/services/operationalTasks.mjs":{tables:["task_history"],test:"server/test/databaseArchitectureIntegration.test.mjs"},
  "server/services/operationalIncidents.mjs":{tables:["incident_history"],test:"server/test/databaseArchitectureIntegration.test.mjs"},
  "server/services/operationalProtocol.mjs":{tables:["protocol_history","protocol_print_history","operational_audit"],test:"server/test/databaseArchitectureIntegration.test.mjs"},
  "server/services/lagekarteStart.js":{tables:["system_audit"],test:"server/test/databaseArchitectureIntegration.test.mjs"},
  "server/services/contactJournal.mjs":{tables:["system_audit"],test:"server/test/operationalServerCutoverIntegration.test.mjs"},
  "server/services/contactsDb.js":{tables:["system_audit"],test:"server/test/databaseArchitectureIntegration.test.mjs"},
  "server/services/configRoles.mjs":{tables:["system_audit"],test:"server/test/databaseArchitectureIntegration.test.mjs"},
  "server/services/scenarioTemplateStore.mjs":{tables:["system_audit"],test:"server/test/databaseArchitectureIntegration.test.mjs"},
  "server/services/weather/weatherConfigStore.js":{tables:["system_audit"],test:"server/test/databaseArchitectureIntegration.test.mjs"},
  "server/services/mailConfigStore.js":{tables:["system_audit"],test:"server/test/databaseArchitectureIntegration.test.mjs"},
  "server/services/configFilesStore.mjs":{tables:["system_audit"],test:"server/test/databaseArchitectureIntegration.test.mjs"},
  "server/services/configMailInboxStore.mjs":{tables:["system_audit"],test:"server/test/databaseArchitectureIntegration.test.mjs"},
  "server/services/configMailRulesStore.mjs":{tables:["system_audit"],test:"server/test/mailRules.test.mjs"},
  "server/services/configMailboxStore.mjs":{tables:["system_audit","mailbox_deletion_audit"],test:"server/test/databaseArchitectureIntegration.test.mjs"},
  "server/services/configIdentityStore.mjs":{tables:["system_audit"],test:"server/test/databaseArchitectureIntegration.test.mjs"},
  "server/services/configModuleStore.mjs":{tables:["system_audit"],test:"server/test/databaseArchitectureIntegration.test.mjs"},
  "server/services/aiSettingsTransfer.mjs":{tables:["system_audit"],test:"server/test/databaseArchitectureIntegration.test.mjs"},
  "server/services/checklistRepository.mjs":{tables:["system_audit"],test:"server/test/checklistRepository.test.mjs"},
  "server/services/configCatalogAdmin.mjs":{tables:["system_audit"],test:"server/test/databaseArchitectureIntegration.test.mjs"},
  "server/services/configCatalogs.mjs":{tables:["system_audit"],test:"server/test/databaseArchitectureIntegration.test.mjs"},
  "server/services/uiThemeDb.mjs":{tables:["system_audit"],test:"server/test/databaseArchitectureIntegration.test.mjs"},
  "server/services/databaseAudit.mjs":{tables:["system_audit"],test:"server/test/databaseAudit.test.mjs"},
  // The installer inserts rule defaults, not an ETB entry.
  "server/db/migrations.mjs":{tables:["einfo_etb_rules"],test:"server/test/databaseMigrations.test.mjs"},
};
function* files(dir) {
  for(const entry of fs.readdirSync(dir,{withFileTypes:true})) {
    if (["node_modules","dist","data","test","tests","logs","archive","coverage"].includes(entry.name)) continue;
    const file=path.join(dir,entry.name);
    if(entry.isDirectory()) yield* files(file);
    else if(entry.isFile() && /\.(?:m?js|cjs)$/.test(entry.name)) yield file;
  }
}
test("Jeder neue CSV-Journal-Schreiber benötigt eine registrierte Testzuordnung", () => {
  const missing = [];
  for(const dir of ["server","chatbot/server"]) {
    for(const file of files(path.join(root,dir))) {
      const relative=path.relative(root,file).split(path.sep).join("/");
      const content=fs.readFileSync(file,"utf8");
      if (!/\b(?:appendCsvRow|appendHistoryEntriesToCsv|commitBoardPair|ensureCreateRowInCsv|rewriteCsvFromJson)\s*\(|\bINSERT\s+INTO\s+(?:public\.)?(?:[a-z_]*(?:journal|audit|etb)[a-z_]*|protocol_history|protocol_print_history|incident_history|task_history|initialsetup_history)\b/i.test(content)) continue;
      if (writerFamilies[relative]) {
        for(const name of writerFamilies[relative]) assert.ok(families.has(name),relative+": "+name);
      } else if (sqlWriterContracts[relative]) {
        const contract=sqlWriterContracts[relative];
        const sqlTables=[...content.matchAll(/\bINSERT\s+INTO\s+(?:public\.)?((?:[a-z_]*(?:journal|audit|etb)[a-z_]*|protocol_history|protocol_print_history|incident_history|task_history|initialsetup_history))\b/gi)].map(m=>m[1].toLowerCase());
        assert.deepEqual([...new Set(sqlTables)].sort(),[...contract.tables].sort(),relative);
        assert.ok(fs.statSync(path.join(root,contract.test)).isFile(),relative+": content test missing");
        assert.doesNotMatch(content,/\b(?:appendCsvRow|appendHistoryEntriesToCsv|commitBoardPair|ensureCreateRowInCsv|rewriteCsvFromJson)\s*\(/);
      } else missing.push(relative);
    }
  }
  assert.deepEqual(missing,[],"Neue Journal-Schreiber: Vertrag und echtes Inhaltsszenario ergänzen");
});

test("Jedes verfügbare oder geplante Download-Journal hat einen unabhängigen Prüfvertrag", async () => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"einfo-journal-contract-"));
  try {
    fs.writeFileSync(path.join(dir,"Aufg_log_S1.csv"),"");
    const records=listJournals(new Map([["Aufg_log_S1.csv",""]]));
    assertJournalCoverage(records.map(x=>x.filename),families);
    for(const name of ["protocol.csv","Geschaeftsbuch.csv","Einsatztagebuch.csv","Lage_log.csv","Aufg_log_S1.csv","contacts_audit.csv","Einsatz_upload_log.csv"])
      assert.ok(records.some(j=>j.filename===name),name+" fehlt");
    assert.throws(()=>journalContract("neues_Journal.csv"),/Prüfvertrag/);
  } finally { fs.rmSync(dir,{recursive:true,force:true}); }
});
