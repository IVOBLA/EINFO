# Inventar: Adminpanel-Hoverhelp

Automatisch erzeugt mit `node client/scripts/checkAdminHelp.mjs --inventory`. Nicht von Hand bearbeiten –
Texte stehen in `client/src/components/admin/adminHelpControls.js` und `adminHelpPanels.js`.

| Kennzahl | Wert |
|---|---|
| Bedienelemente im Adminpanel | 605 |
| davon mit Hoverhelp | 605 (100 %) |
| Hilfetexte (Controls) | 613 |
| Panels mit ausführlicher Hilfe | 69 |

## Panels

| helpId | Titel | Bedienelemente |
|---|---|---|
| `ki-benchmark` | KI-Modellbenchmark (optionales Zusatzmodul) | 44 |
| `workplaces` | Stabsstellenspezifische Arbeitsansichten | 8 |
| `master-unlock` | Master entsperren | 2 |
| `master-setup` | Master-Key initial setzen | 4 |
| `roles` | Rollen | 3 |
| `rights` | Rechte pro Rolle | 4 |
| `session-policy` | Sitzungseinstellungen | 2 |
| `users` | Benutzer | 10 |
| `import` | Import-Einstellungen | 4 |
| `operational-policy` | Einsatzparameter | 6 |
| `catalog-unitTemplates` | Fahrzeugstammdaten | 7 |
| `checklists` | Checklisten | 19 |
| `catalog-incidentTypes` | Einsatzarten | 4 |
| `catalog-disasterCategories` | Katastrophenkategorien | 4 |
| `catalog-groupLocations` | Feuerwehr- und Gruppenstandorte | 6 |
| `catalog-weatherCategories` | Wetter-Einsatzkategorien | 4 |
| `contacts` | Kontakte verwalten | 17 |
| `fetcher` | Fetcher-Zugangsdaten (global) | 2 |
| `apisched` | Zeitgesteuerte API-Calls | 12 |
| `printcopies` | Druckanzahl | 3 |
| `autoprint` | Auto-Druck (Protokoll) | 11 |
| `etb-rules` | ETB-Regelwerk | 24 |
| `mailboxes` | E-Mail-Postfächer (je Stabsstelle) | 28 |
| `mail-inbox` | Automatische Mail-Auswertung | 12 |
| `mail-rules` | Auswerteregeln | 9 |
| `smtp` | E-Mail / SMTP (Systemmails) | 10 |
| `mailsched` | Zeitgesteuerter Mailversand | 13 |
| `speech` | Spracheingabe (Browser lokal / Whisper) | 18 |
| `scanner` | Meldezettel-Scan | 11 |
| `textinput` | Texteingabe (Wortvorschläge / Rechtschreibung) | 3 |
| `thesaurus` | Textbausteine (Thesaurus) | 4 |
| `chatbot` | Chatbot & Worker | 5 |
| `chatbot-behavior` | KI-Kontextparameter | 11 |
| `worker` | Worker-Intervall | 1 |
| `ai-geo-memory` | Geografisches KI-Gedächtnis | 14 |
| `ai-feedback` | Lernen aus Rückmeldungen | 5 |
| `ai-memory` | KI-Gedächtnis | 14 |
| `ai-actions` | KI-Aktionen | 3 |
| `analysis` | KI-Analyse | 3 |
| `llm` | KI-Modell-Verwaltung | 65 |
| `scenario-templates` | Szenariovorlagen | 6 |
| `knowledge` | Wissensbasis (RAG) | 5 |
| `filter` | Hybrid-Filter | 31 |
| `websearch` | Websuche | 1 |
| `assetproxy` | Asset-Proxy & Lagekarte | 7 |
| `postgis` | PostGIS (Geo-Datenbank) | 30 |
| `lagekartestart` | Lagekarte – Startansicht | 4 |
| `weatherarea` | Wetter-Gebiet | 10 |
| `weathersettings` | Wetter-Einstellungen | 21 |
| `pegelsource` | Pegel – Datenquelle | 2 |
| `pegelsettings` | Pegel – Einstellungen | 1 |
| `dji` | DJI Live (extern) | 3 |
| `theme` | UI Theme (Farben & Wasserzeichen) | 11 |
| `backup` | Sicherung | 0 |
| `backup-schedules` | Automatische Sicherungspläne | 3 |
| `backup-intervals` | Intervalle und Aufbewahrung | 7 |
| `backup-disaster` | Notfallwiederherstellung | 4 |
| `backup-bootstrap` | Recovery-Bootstrap | 0 |
| `backup-external` | Externe Sicherung einrichten | 20 |
| `backup-ssh` | SSH-Schlüsselverwaltung (Schritt 2) | 6 |
| `backup-hostkey` | Identität des Zielservers (Schritt 3) | 3 |
| `backup-gpg` | GPG-Verschlüsselung (Schritt 4, optional) | 4 |
| `backup-inventory` | Vorhandene Sicherungen | 12 |
| `backup-manual` | Manuelle Sicherung | 2 |
| `backup-restore` | Rücksicherung | 11 |
| `maintenance` | Wartung | 3 |
| `initialsetup` | Initialsetup | 0 |
| `archive` | Archivierung | 0 |
| `reset` | Einsatzboard zurücksetzen | 1 |

## Bedienelemente

| Datei | Element | Hilfe-Schlüssel |
|---|---|---|
| pages/User_AdminPanel.jsx | button:button | `admin.navToggle` |
| pages/User_AdminPanel.jsx | button:button | `admin.navArea` |
| pages/User_AdminPanel.jsx | button:button | `admin.navSection` |
| pages/User_AdminPanel.jsx | input:text | `assetproxy.overrideHost` |
| pages/User_AdminPanel.jsx | select | `assetproxy.overrideModeNew` |
| pages/User_AdminPanel.jsx | button:button | `assetproxy.overrideAdd` |
| pages/User_AdminPanel.jsx | button:button | `admin.printBlank` |
| pages/User_AdminPanel.jsx | button:button | `admin.expandAll` |
| pages/User_AdminPanel.jsx | button:button | `admin.collapseAll` |
| pages/User_AdminPanel.jsx | input | `master-unlock.key` |
| pages/User_AdminPanel.jsx | button | `master-unlock.submit` |
| pages/User_AdminPanel.jsx | input | `master-setup.key` |
| pages/User_AdminPanel.jsx | input | `master-setup.adminUser` |
| pages/User_AdminPanel.jsx | input | `master-setup.adminPass` |
| pages/User_AdminPanel.jsx | button | `master-setup.submit` |
| pages/User_AdminPanel.jsx | button:button | `roles.remove` |
| pages/User_AdminPanel.jsx | input | `roles.newName` |
| pages/User_AdminPanel.jsx | button:button | `roles.add` |
| pages/User_AdminPanel.jsx | select | dynamisch: `app==="kachelkontakt"?"rights.tileContact":"rights.level"` |
| pages/User_AdminPanel.jsx | input:checkbox | `rights.passive` |
| pages/User_AdminPanel.jsx | button:button | `rights.resetSkkm` |
| pages/User_AdminPanel.jsx | input | `users.newUsername` |
| pages/User_AdminPanel.jsx | input | `users.newPassword` |
| pages/User_AdminPanel.jsx | input | `users.newDisplayName` |
| pages/User_AdminPanel.jsx | select | `users.newRoles` |
| pages/User_AdminPanel.jsx | button | `users.create` |
| pages/User_AdminPanel.jsx | select | `users.editRoles` |
| pages/User_AdminPanel.jsx | input | `users.editDisplayName` |
| pages/User_AdminPanel.jsx | input:password | `users.editPassword` |
| pages/User_AdminPanel.jsx | button | `users.edit` |
| pages/User_AdminPanel.jsx | button | `users.delete` |
| pages/User_AdminPanel.jsx | input:checkbox | `import.autoEnabled` |
| pages/User_AdminPanel.jsx | input:number | `import.interval` |
| pages/User_AdminPanel.jsx | input:checkbox | `import.demoMode` |
| pages/User_AdminPanel.jsx | button:button | `import.operationalDemo` |
| pages/User_AdminPanel.jsx | input | `fetcher.username` |
| pages/User_AdminPanel.jsx | input:password | `fetcher.password` |
| pages/User_AdminPanel.jsx | button:button | `apisched.edit` |
| pages/User_AdminPanel.jsx | button:button | `apisched.resetLastRun` |
| pages/User_AdminPanel.jsx | button:button | `apisched.delete` |
| pages/User_AdminPanel.jsx | input | `apisched.label` |
| pages/User_AdminPanel.jsx | input:text | `apisched.url` |
| pages/User_AdminPanel.jsx | select | `apisched.method` |
| pages/User_AdminPanel.jsx | textarea | `apisched.body` |
| pages/User_AdminPanel.jsx | select | `apisched.mode` |
| pages/User_AdminPanel.jsx | input:time | `apisched.time` |
| pages/User_AdminPanel.jsx | input:number | `apisched.interval` |
| pages/User_AdminPanel.jsx | input:checkbox | `apisched.enabled` |
| pages/User_AdminPanel.jsx | button:button | `apisched.new` |
| pages/User_AdminPanel.jsx | input:checkbox | `autoprint.enabled` |
| pages/User_AdminPanel.jsx | select | `autoprint.printer` |
| pages/User_AdminPanel.jsx | button:button | `autoprint.testPdf` |
| pages/User_AdminPanel.jsx | input:number | `autoprint.interval` |
| pages/User_AdminPanel.jsx | select | `autoprint.scope` |
| pages/User_AdminPanel.jsx | input:checkbox | `autoprint.lineEnabled` |
| pages/User_AdminPanel.jsx | select | `autoprint.linePrinter` |
| pages/User_AdminPanel.jsx | button:button | `autoprint.testLine` |
| pages/User_AdminPanel.jsx | input:number | `autoprint.lineCols` |
| pages/User_AdminPanel.jsx | input:number | `autoprint.linePoll` |
| pages/User_AdminPanel.jsx | button:button | `autoprint.refreshPrinters` |
| pages/User_AdminPanel.jsx | input:text | `smtp.host` |
| pages/User_AdminPanel.jsx | input:number | `smtp.port` |
| pages/User_AdminPanel.jsx | input:checkbox | `smtp.starttls` |
| pages/User_AdminPanel.jsx | input:checkbox | `smtp.secure` |
| pages/User_AdminPanel.jsx | input:text | `smtp.user` |
| pages/User_AdminPanel.jsx | input:password | `smtp.pass` |
| pages/User_AdminPanel.jsx | input:text | `smtp.from` |
| pages/User_AdminPanel.jsx | input:text | `smtp.replyTo` |
| pages/User_AdminPanel.jsx | input:email | `smtp.testAddr` |
| pages/User_AdminPanel.jsx | button | `smtp.testSend` |
| pages/User_AdminPanel.jsx | button:button | `mailsched.edit` |
| pages/User_AdminPanel.jsx | button:button | `mailsched.resetLastSent` |
| pages/User_AdminPanel.jsx | button:button | `mailsched.delete` |
| pages/User_AdminPanel.jsx | input | `mailsched.label` |
| pages/User_AdminPanel.jsx | input:email | `mailsched.to` |
| pages/User_AdminPanel.jsx | input | `mailsched.subject` |
| pages/User_AdminPanel.jsx | textarea | `mailsched.text` |
| pages/User_AdminPanel.jsx | select | `mailsched.mode` |
| pages/User_AdminPanel.jsx | input:time | `mailsched.time` |
| pages/User_AdminPanel.jsx | input:number | `mailsched.interval` |
| pages/User_AdminPanel.jsx | input | `mailsched.attachment` |
| pages/User_AdminPanel.jsx | input:checkbox | `mailsched.enabled` |
| pages/User_AdminPanel.jsx | button:button | `mailsched.new` |
| pages/User_AdminPanel.jsx | button:button | `chatbot.refresh` |
| pages/User_AdminPanel.jsx | button:button | `chatbot.chatbotStart` |
| pages/User_AdminPanel.jsx | button:button | `chatbot.chatbotStop` |
| pages/User_AdminPanel.jsx | button:button | `chatbot.workerStart` |
| pages/User_AdminPanel.jsx | button:button | `chatbot.workerStop` |
| pages/User_AdminPanel.jsx | input:number | `worker.interval` |
| pages/User_AdminPanel.jsx | input:checkbox | `analysis.enabled` |
| pages/User_AdminPanel.jsx | input:checkbox | `analysis.useRag` |
| pages/User_AdminPanel.jsx | input:number | `analysis.interval` |
| pages/User_AdminPanel.jsx | input:file | `knowledge.upload` |
| pages/User_AdminPanel.jsx | input:text | `knowledge.subfolder` |
| pages/User_AdminPanel.jsx | button:button | `knowledge.ingest` |
| pages/User_AdminPanel.jsx | button:button | `knowledge.refresh` |
| pages/User_AdminPanel.jsx | button:button | `knowledge.delete` |
| pages/User_AdminPanel.jsx | input:radio | `assetproxy.mode` |
| pages/User_AdminPanel.jsx | select | `assetproxy.overrideMode` |
| pages/User_AdminPanel.jsx | button:button | `assetproxy.overrideRemove` |
| pages/User_AdminPanel.jsx | input:text | `assetproxy.lagekarteUrl` |
| pages/User_AdminPanel.jsx | select | `postgis.schema` |
| pages/User_AdminPanel.jsx | input:number | `postgis.statementTimeout` |
| pages/User_AdminPanel.jsx | input:number | `postgis.maxRows` |
| pages/User_AdminPanel.jsx | input:checkbox | `postgis.logSql` |
| pages/User_AdminPanel.jsx | input:checkbox | `postgis.logResponse` |
| pages/User_AdminPanel.jsx | input:checkbox | `postgis.logErrors` |
| pages/User_AdminPanel.jsx | input:checkbox | `postgis.persistLogs` |
| pages/User_AdminPanel.jsx | input:checkbox | `postgis.maskSensitive` |
| pages/User_AdminPanel.jsx | input:number | `postgis.okTtl` |
| pages/User_AdminPanel.jsx | input:number | `postgis.failTtl` |
| pages/User_AdminPanel.jsx | input:number | `postgis.queryTimeout` |
| pages/User_AdminPanel.jsx | button:button | `postgis.test` |
| pages/User_AdminPanel.jsx | button:button | `postgis.health` |
| pages/User_AdminPanel.jsx | button:button | `postgis.cacheReset` |
| pages/User_AdminPanel.jsx | textarea | `postgis.sql` |
| pages/User_AdminPanel.jsx | button:button | `postgis.sqlRun` |
| pages/User_AdminPanel.jsx | button:button | `postgis.logsLoad` |
| pages/User_AdminPanel.jsx | input:checkbox | `postgis.logsLive` |
| pages/User_AdminPanel.jsx | button:button | `postgis.logsCopyAll` |
| pages/User_AdminPanel.jsx | button:button | `postgis.logCopy` |
| pages/User_AdminPanel.jsx | summary | `postgis.logParams` |
| pages/User_AdminPanel.jsx | summary | `postgis.logResponseDetail` |
| pages/User_AdminPanel.jsx | select | `postgis.table` |
| pages/User_AdminPanel.jsx | button:button | `postgis.tablesLoad` |
| pages/User_AdminPanel.jsx | button:button | `postgis.tableReload` |
| pages/User_AdminPanel.jsx | input:text | `postgis.cell` |
| pages/User_AdminPanel.jsx | button:button | `postgis.rowDelete` |
| pages/User_AdminPanel.jsx | input:text | `postgis.newCell` |
| pages/User_AdminPanel.jsx | button:button | `postgis.newCancel` |
| pages/User_AdminPanel.jsx | button:button | `postgis.newRow` |
| pages/User_AdminPanel.jsx | button:button | `dji.toggle` |
| pages/User_AdminPanel.jsx | button:button | `dji.openTab` |
| pages/User_AdminPanel.jsx | button:button | `dji.open` |
| pages/User_AdminPanel.jsx | button:button | `dji.openTab` |
| pages/User_AdminPanel.jsx | input:color | `theme.colorPick` |
| pages/User_AdminPanel.jsx | input:text | `theme.colorText` |
| pages/User_AdminPanel.jsx | input:text | `theme.wmImage` |
| pages/User_AdminPanel.jsx | input:range | `theme.wmOpacity` |
| pages/User_AdminPanel.jsx | input:number | `theme.wmSize` |
| pages/User_AdminPanel.jsx | input:number | `theme.wmMax` |
| pages/User_AdminPanel.jsx | input:number | `theme.wmPosX` |
| pages/User_AdminPanel.jsx | input:number | `theme.wmPosY` |
| pages/User_AdminPanel.jsx | input:checkbox | `theme.wmGray` |
| pages/User_AdminPanel.jsx | button:button | `theme.defaults` |
| pages/User_AdminPanel.jsx | button:button | `theme.preview` |
| pages/User_AdminPanel.jsx | button:button | `maintenance.initialsetup` |
| pages/User_AdminPanel.jsx | button:button | `maintenance.archive` |
| pages/User_AdminPanel.jsx | button:button | `maintenance.logs` |
| pages/User_AdminPanel.jsx | button:button | `reset.board` |
| components/admin/AdminSave.jsx | button:button | `admin.resetAll` |
| components/admin/AdminSave.jsx | button:button | `admin.saveAll` |
| components/admin/AdminSave.jsx | button:button | `admin.resetAll` |
| components/admin/AdminSave.jsx | button:button | `admin.saveAll` |
| components/admin/AdminSave.jsx | button:button | `admin.sectionToggle` |
| components/BackupPanel.jsx | summary | `admin.sectionToggle` |
| components/BackupPanel.jsx | input:number | `backup-intervals.normalMinutes` |
| components/BackupPanel.jsx | input:number | `backup-intervals.activeMinutes` |
| components/BackupPanel.jsx | input:time | `backup-intervals.at` |
| components/BackupPanel.jsx | input:number | `backup-intervals.keep` |
| components/BackupPanel.jsx | input:checkbox | `backup-intervals.onStart` |
| components/BackupPanel.jsx | input:checkbox | `backup-intervals.onEnd` |
| components/BackupPanel.jsx | a | `backup-inventory.remoteDownload` |
| components/BackupPanel.jsx | button:button | `backup-inventory.deleteExternal` |
| components/BackupPanel.jsx | a | `backup-inventory.journal` |
| components/BackupPanel.jsx | a | `backup-inventory.journal` |
| components/BackupPanel.jsx | a | `backup-inventory.journal` |
| components/BackupPanel.jsx | a | `backup-inventory.journal` |
| components/BackupPanel.jsx | button:button | `backup-inventory.restore` |
| components/BackupPanel.jsx | a | `backup-inventory.download` |
| components/BackupPanel.jsx | button:button | `backup-inventory.sendExternal` |
| components/BackupPanel.jsx | button:button | `backup-inventory.deleteLocal` |
| components/BackupPanel.jsx | button:button | `backup-inventory.deleteExternal` |
| components/BackupPanel.jsx | a | `backup-inventory.download` |
| components/BackupPanel.jsx | button:button | `backup-inventory.sendExternal` |
| components/BackupPanel.jsx | button:button | `backup-inventory.deleteLocal` |
| components/BackupPanel.jsx | button:button | `backup-inventory.deleteExternal` |
| components/BackupPanel.jsx | button:button | `backup-inventory.fileRestore` |
| components/BackupPanel.jsx | a | `backup-inventory.download` |
| components/BackupPanel.jsx | button:button | `backup-inventory.restore` |
| components/BackupPanel.jsx | button:button | `backup-inventory.sendExternal` |
| components/BackupPanel.jsx | button:button | `backup-inventory.deleteExternal` |
| components/BackupPanel.jsx | button:button | `backup-inventory.deleteLocal` |
| components/BackupPanel.jsx | input:checkbox | `backup-schedules.autoInternal` |
| components/BackupPanel.jsx | input:checkbox | `backup-schedules.autoExternal` |
| components/BackupPanel.jsx | input:checkbox | `backup-schedules.planEnabled` |
| components/BackupPanel.jsx | input:number | `backup-intervals.keepLocal` |
| components/BackupPanel.jsx | input:checkbox | `backup-disaster.privateKeys` |
| components/BackupPanel.jsx | input:date | `backup-disaster.lastTest` |
| components/BackupPanel.jsx | button:button | `backup-disaster.save` |
| components/BackupPanel.jsx | a | `backup-disaster.guide` |
| components/BackupPanel.jsx | input | `backup-external.host` |
| components/BackupPanel.jsx | input:number | `backup-external.port` |
| components/BackupPanel.jsx | input | `backup-external.user` |
| components/BackupPanel.jsx | input | `backup-external.remoteDir` |
| components/BackupPanel.jsx | button:button | `backup-ssh.copy` |
| components/BackupPanel.jsx | a | `backup-ssh.download` |
| components/BackupPanel.jsx | button:button | `backup-ssh.create` |
| components/BackupPanel.jsx | summary | `backup-ssh.details` |
| components/BackupPanel.jsx | input | `backup-ssh.keyFile` |
| components/BackupPanel.jsx | textarea | `backup-ssh.publicKey` |
| components/BackupPanel.jsx | button:button | `backup-hostkey.fetch` |
| components/BackupPanel.jsx | summary | `backup-hostkey.details` |
| components/BackupPanel.jsx | button:button | `backup-hostkey.confirm` |
| components/BackupPanel.jsx | input:checkbox | `backup-gpg.enabled` |
| components/BackupPanel.jsx | summary | `backup-gpg.details` |
| components/BackupPanel.jsx | input:file | `backup-gpg.file` |
| components/BackupPanel.jsx | button:button | `backup-gpg.import` |
| components/BackupPanel.jsx | button:button | `backup-external.test` |
| components/BackupPanel.jsx | input:checkbox | `backup-external.autoWizard` |
| components/BackupPanel.jsx | a | `backup-external.toSchedules` |
| components/BackupPanel.jsx | select | `backup-inventory.type` |
| components/BackupPanel.jsx | select | `backup-inventory.location` |
| components/BackupPanel.jsx | select | `backup-inventory.order` |
| components/BackupPanel.jsx | button:button | `backup-inventory.remote` |
| components/BackupPanel.jsx | a | `backup-inventory.download` |
| components/BackupPanel.jsx | select | `backup-manual.type` |
| components/BackupPanel.jsx | button:button | `backup-manual.start` |
| components/BackupPanel.jsx | select | `backup-restore.target` |
| components/BackupPanel.jsx | button:button | `backup-restore.otherFile` |
| components/BackupPanel.jsx | button:button | `backup-restore.refresh` |
| components/BackupPanel.jsx | input:file | `backup-restore.file` |
| components/BackupPanel.jsx | input:checkbox | `backup-restore.trusted` |
| components/BackupPanel.jsx | input | `backup-restore.sha` |
| components/BackupPanel.jsx | input | `backup-restore.confirm` |
| components/BackupPanel.jsx | button:button | `backup-restore.start` |
| components/BackupPanel.jsx | button:button | `backup-restore.recheck` |
| components/BackupPanel.jsx | input:file | `backup-restore.pcFile` |
| components/BackupPanel.jsx | button:button | `backup-restore.pcUpload` |
| components/ChatbotBehaviorAdminPanel.jsx | input:number | dynamisch: ``chatbot-behavior.${key}`` |
| components/BenchmarkAdminPanel.jsx | button:button | `llm.benchmarkSwitch` |
| components/BenchmarkAdminPanel.jsx | button:button | `ki-benchmark.previewProfile` |
| components/BenchmarkAdminPanel.jsx | button:button | `ki-benchmark.confirmProfile` |
| components/BenchmarkAdminPanel.jsx | summary | `ki-benchmark.identity` |
| components/BenchmarkAdminPanel.jsx | button:button | `ki-benchmark.poll` |
| components/BenchmarkAdminPanel.jsx | button:button | `ki-benchmark.pause` |
| components/BenchmarkAdminPanel.jsx | button:button | `ki-benchmark.abort` |
| components/BenchmarkAdminPanel.jsx | select | `ki-benchmark.mode` |
| components/BenchmarkAdminPanel.jsx | select | `ki-benchmark.sweep` |
| components/BenchmarkAdminPanel.jsx | input | `ki-benchmark.model` |
| components/BenchmarkAdminPanel.jsx | input | `ki-benchmark.server` |
| components/BenchmarkAdminPanel.jsx | input:number | `ki-benchmark.repetitions` |
| components/BenchmarkAdminPanel.jsx | button:button | `ki-benchmark.prepare` |
| components/BenchmarkAdminPanel.jsx | button:button | `ki-benchmark.start` |
| components/BenchmarkAdminPanel.jsx | button:button | `ki-benchmark.prevReview` |
| components/BenchmarkAdminPanel.jsx | button:button | `ki-benchmark.nextReview` |
| components/BenchmarkAdminPanel.jsx | select | `ki-benchmark.reviewFacts` |
| components/BenchmarkAdminPanel.jsx | select | `ki-benchmark.reviewContext` |
| components/BenchmarkAdminPanel.jsx | textarea | `ki-benchmark.reviewNote` |
| components/BenchmarkAdminPanel.jsx | button:button | `ki-benchmark.saveReview` |
| components/BenchmarkAdminPanel.jsx | button:button | `ki-benchmark.refresh` |
| components/BenchmarkAdminPanel.jsx | select | `ki-benchmark.filter` |
| components/BenchmarkAdminPanel.jsx | summary | `ki-benchmark.standard` |
| components/BenchmarkAdminPanel.jsx | button:button | `ki-benchmark.edit` |
| components/BenchmarkAdminPanel.jsx | button:button | `ki-benchmark.enabled` |
| components/BenchmarkAdminPanel.jsx | select | `ki-benchmark.task` |
| components/BenchmarkAdminPanel.jsx | input | `ki-benchmark.group` |
| components/BenchmarkAdminPanel.jsx | textarea | `ki-benchmark.prompt` |
| components/BenchmarkAdminPanel.jsx | textarea | `ki-benchmark.criterion` |
| components/BenchmarkAdminPanel.jsx | textarea | `ki-benchmark.facts` |
| components/BenchmarkAdminPanel.jsx | textarea | `ki-benchmark.context` |
| components/BenchmarkAdminPanel.jsx | input:checkbox | `ki-benchmark.mandatory` |
| components/BenchmarkAdminPanel.jsx | input:file | `ki-benchmark.image` |
| components/BenchmarkAdminPanel.jsx | textarea | `ki-benchmark.reference` |
| components/BenchmarkAdminPanel.jsx | input:checkbox | `ki-benchmark.realScan` |
| components/BenchmarkAdminPanel.jsx | input:checkbox | `ki-benchmark.privacy` |
| components/BenchmarkAdminPanel.jsx | input:checkbox | `ki-benchmark.confirmReference` |
| components/BenchmarkAdminPanel.jsx | button:button | `ki-benchmark.save` |
| components/BenchmarkAdminPanel.jsx | button:button | `ki-benchmark.cancel` |
| components/BenchmarkAdminPanel.jsx | button:button | `ki-benchmark.retry` |
| components/BenchmarkAdminPanel.jsx | button:button | `ki-benchmark.comparison` |
| components/BenchmarkAdminPanel.jsx | a | `ki-benchmark.csv` |
| components/BenchmarkAdminPanel.jsx | a | `ki-benchmark.json` |
| components/BenchmarkAdminPanel.jsx | a | `ki-benchmark.pdf` |
| components/BenchmarkAdminPanel.jsx | button:button | `ki-benchmark.review` |
| components/AiActionsAdminPanel.jsx | input:checkbox | `ai-actions.enabled` |
| components/AiActionsAdminPanel.jsx | input:checkbox | `ai-actions.role` |
| components/AiActionsAdminPanel.jsx | button:button | `ai-actions.history` |
| components/AiMemoryAdminPanel.jsx | input | `ai-memory.query` |
| components/AiMemoryAdminPanel.jsx | select | `ai-memory.filter` |
| components/AiMemoryAdminPanel.jsx | button:button | `ai-memory.search` |
| components/AiMemoryAdminPanel.jsx | button:button | `ai-memory.new` |
| components/AiMemoryAdminPanel.jsx | button:button | `ai-memory.select` |
| components/AiMemoryAdminPanel.jsx | select | `ai-memory.scope` |
| components/AiMemoryAdminPanel.jsx | select | `ai-memory.target` |
| components/AiMemoryAdminPanel.jsx | input | `ai-memory.subject` |
| components/AiMemoryAdminPanel.jsx | textarea | `ai-memory.content` |
| components/AiMemoryAdminPanel.jsx | input:date | `ai-memory.until` |
| components/AiMemoryAdminPanel.jsx | input:checkbox | `ai-memory.verified` |
| components/AiMemoryAdminPanel.jsx | button:button | `ai-memory.save` |
| components/AiMemoryAdminPanel.jsx | button:button | `ai-memory.forget` |
| components/AiMemoryAdminPanel.jsx | button:button | `ai-memory.history` |
| components/AiFeedbackAdminPanel.jsx | input:checkbox | `ai-feedback.enabled` |
| components/AiFeedbackAdminPanel.jsx | input | `ai-feedback.query` |
| components/AiFeedbackAdminPanel.jsx | select | `ai-feedback.role` |
| components/AiFeedbackAdminPanel.jsx | button:button | `ai-feedback.search` |
| components/AiFeedbackAdminPanel.jsx | button:button | `ai-feedback.remove` |
| components/AiGeoMemoryAdminPanel.jsx | input | `ai-geo-memory.query` |
| components/AiGeoMemoryAdminPanel.jsx | button:button | `ai-geo-memory.search` |
| components/AiGeoMemoryAdminPanel.jsx | button:button | `ai-geo-memory.new` |
| components/AiGeoMemoryAdminPanel.jsx | button:button | `ai-geo-memory.select` |
| components/AiGeoMemoryAdminPanel.jsx | input | `ai-geo-memory.subject` |
| components/AiGeoMemoryAdminPanel.jsx | textarea | `ai-geo-memory.content` |
| components/AiGeoMemoryAdminPanel.jsx | input | `ai-geo-memory.address` |
| components/AiGeoMemoryAdminPanel.jsx | input:number | `ai-geo-memory.latitude` |
| components/AiGeoMemoryAdminPanel.jsx | input:number | `ai-geo-memory.longitude` |
| components/AiGeoMemoryAdminPanel.jsx | input:date | `ai-geo-memory.until` |
| components/AiGeoMemoryAdminPanel.jsx | input:checkbox | `ai-geo-memory.verified` |
| components/AiGeoMemoryAdminPanel.jsx | button:button | `ai-geo-memory.save` |
| components/AiGeoMemoryAdminPanel.jsx | button:button | `ai-geo-memory.forget` |
| components/AiGeoMemoryAdminPanel.jsx | button:button | `ai-geo-memory.history` |
| components/ConfigCatalogAdminPanel.jsx | input | dynamisch: `({id:"catalog.unitId",label:"catalog.unitLabel",ort:"catalog.unitOrt",mannschaft:"catalog.unitCrew"})[field]` |
| components/ConfigCatalogAdminPanel.jsx | input | `catalog.name` |
| components/ConfigCatalogAdminPanel.jsx | input:number | dynamisch: `field==="lat"?"catalog.lat":"catalog.lon"` |
| components/ConfigCatalogAdminPanel.jsx | button:button | `catalog.remove` |
| components/ConfigCatalogAdminPanel.jsx | button:button | `catalog.add` |
| components/ConfigCatalogAdminPanel.jsx | button:button | `catalog.reload` |
| components/ChecklistAdminPanel.jsx | select | `checklists.role` |
| components/ChecklistAdminPanel.jsx | select | `checklists.incidentType` |
| components/ChecklistAdminPanel.jsx | button:button | `checklists.reload` |
| components/ChecklistAdminPanel.jsx | select | `checklists.categoryAssign` |
| components/ChecklistAdminPanel.jsx | input | `checklists.title` |
| components/ChecklistAdminPanel.jsx | textarea | `checklists.description` |
| components/ChecklistAdminPanel.jsx | input | `checklists.taskType` |
| components/ChecklistAdminPanel.jsx | input:number | `checklists.due` |
| components/ChecklistAdminPanel.jsx | input:number | `checklists.repeat` |
| components/ChecklistAdminPanel.jsx | input:number | `checklists.order` |
| components/ChecklistAdminPanel.jsx | input:checkbox | `checklists.active` |
| components/ChecklistAdminPanel.jsx | button:button | `checklists.remove` |
| components/ChecklistAdminPanel.jsx | button:button | `checklists.add` |
| components/ChecklistAdminPanel.jsx | select | `checklists.exportFormat` |
| components/ChecklistAdminPanel.jsx | button:button | `checklists.export` |
| components/ChecklistAdminPanel.jsx | input:file | `checklists.importFile` |
| components/ChecklistAdminPanel.jsx | select | `checklists.importMode` |
| components/ChecklistAdminPanel.jsx | button:button | `checklists.preview` |
| components/ChecklistAdminPanel.jsx | button:button | `checklists.import` |
| components/EtbRulesAdminPanel.jsx | select | `etb-rules.mode` |
| components/EtbRulesAdminPanel.jsx | button:button | `etb-rules.save` |
| components/EtbRulesAdminPanel.jsx | button:button | `etb-rules.reload` |
| components/ExperimentalScenarioAdminPanel.jsx | textarea | `scenario-templates.experimentalText` |
| components/ExperimentalScenarioAdminPanel.jsx | summary | `scenario-templates.experimental` |
| components/FilteringRulesPanel.jsx | input:number | `filter.factorWeight` |
| components/FilteringRulesPanel.jsx | button:button | `filter.factorRemove` |
| components/FilteringRulesPanel.jsx | input:text | `filter.factorName` |
| components/FilteringRulesPanel.jsx | input:text | `filter.factorKeywords` |
| components/FilteringRulesPanel.jsx | input:number | `filter.factorWeight` |
| components/FilteringRulesPanel.jsx | button:button | `filter.factorAdd` |
| components/FilteringRulesPanel.jsx | button:button | `filter.factorCancel` |
| components/FilteringRulesPanel.jsx | button:button | `filter.factorShow` |
| components/FilteringRulesPanel.jsx | button:button | `filter.reloadAi` |
| components/FilteringRulesPanel.jsx | button:button | `filter.modeRules` |
| components/FilteringRulesPanel.jsx | button:button | `filter.modeLlm` |
| components/FilteringRulesPanel.jsx | select | `filter.llmModel` |
| components/FilteringRulesPanel.jsx | input:number | `filter.llmTemperature` |
| components/FilteringRulesPanel.jsx | input:number | `filter.llmMaxTokens` |
| components/FilteringRulesPanel.jsx | input:number | `filter.llmTimeout` |
| components/FilteringRulesPanel.jsx | button:button | `filter.edit` |
| components/FilteringRulesPanel.jsx | input:checkbox | `filter.ruleEnabled` |
| components/FilteringRulesPanel.jsx | input:number | `filter.r1Max` |
| components/FilteringRulesPanel.jsx | input:checkbox | `filter.ruleEnabled` |
| components/FilteringRulesPanel.jsx | input:number | `filter.r2Max` |
| components/FilteringRulesPanel.jsx | input:number | `filter.r2Min` |
| components/FilteringRulesPanel.jsx | input:checkbox | `filter.ruleEnabled` |
| components/FilteringRulesPanel.jsx | input:number | `filter.r3Horizon` |
| components/FilteringRulesPanel.jsx | input:checkbox | `filter.ruleEnabled` |
| components/FilteringRulesPanel.jsx | input:checkbox | `filter.ruleEnabled` |
| components/FilteringRulesPanel.jsx | input:number | `filter.r5MaxCritical` |
| components/FilteringRulesPanel.jsx | input:number | `filter.r5Fallback` |
| components/FilteringRulesPanel.jsx | input:number | `filter.r5Min` |
| components/FilteringRulesPanel.jsx | button | `filter.scenarioEdit` |
| components/FilteringRulesPanel.jsx | select | `filter.scenarioType` |
| components/FilteringRulesPanel.jsx | input:text | `filter.scenarioArea` |
| components/FilteringRulesPanel.jsx | input:text | `filter.scenarioWeather` |
| components/FilteringRulesPanel.jsx | button:button | `filter.resetLearned` |
| components/FilteringRulesPanel.jsx | button:button | `filter.refresh` |
| components/FilteringRulesPanel.jsx | button:button | `filter.help` |
| components/FilteringRulesPanel.jsx | button:button | `filter.helpClose` |
| components/FilteringRulesPanel.jsx | button:button | `filter.helpClose` |
| components/LagekarteStartAdminPanel.jsx | input:radio | `lagekartestart.mode` |
| components/LagekarteStartAdminPanel.jsx | input | `lagekartestart.bbox` |
| components/LagekarteStartAdminPanel.jsx | input:number | `lagekartestart.maxZoom` |
| components/LagekarteStartAdminPanel.jsx | input:checkbox | `lagekartestart.linkMetadata` |
| components/LLMModelManager.jsx | button:button | `llm.gpuRefresh` |
| components/LLMModelManager.jsx | select | `llm.gpuInterval` |
| components/LLMModelManager.jsx | select | `llm.gpuRange` |
| components/LLMModelManager.jsx | button:button | `llm.gpuClear` |
| components/LLMModelManager.jsx | input:text | `llm.globalModel` |
| components/LLMModelManager.jsx | button:button | `llm.serverTest` |
| components/LLMModelManager.jsx | input:text | `llm.serverLabel` |
| components/LLMModelManager.jsx | input:text | `llm.serverUrl` |
| components/LLMModelManager.jsx | button:button | `llm.serverTest` |
| components/LLMModelManager.jsx | button:button | `llm.serverRemove` |
| components/LLMModelManager.jsx | button:button | `llm.serverAdd` |
| components/LLMModelManager.jsx | select | `llm.embeddingServer` |
| components/LLMModelManager.jsx | summary | `llm.task` |
| components/LLMModelManager.jsx | select | `llm.server` |
| components/LLMModelManager.jsx | input:text | `llm.model` |
| components/LLMModelManager.jsx | input:number | `llm.temperature` |
| components/LLMModelManager.jsx | input:number | `llm.maxTokens` |
| components/LLMModelManager.jsx | input:number | `llm.timeout` |
| components/LLMModelManager.jsx | input:number | `llm.numGpu` |
| components/LLMModelManager.jsx | input:number | `llm.numCtx` |
| components/LLMModelManager.jsx | input:number | `llm.topP` |
| components/LLMModelManager.jsx | input:number | `llm.topK` |
| components/LLMModelManager.jsx | input:number | `llm.repeatPenalty` |
| components/LLMModelManager.jsx | input:checkbox | `llm.think` |
| components/LLMModelManager.jsx | input:checkbox | `llm.bboxEnabled` |
| components/LLMModelManager.jsx | select | `llm.bboxMode` |
| components/LLMModelManager.jsx | input:checkbox | `llm.bboxDocType` |
| components/LLMModelManager.jsx | button:button | `llm.ragDefaults` |
| components/LLMModelManager.jsx | input:checkbox | `llm.ragEnabled` |
| components/LLMModelManager.jsx | input:number | `llm.ragKnowledgeTopK` |
| components/LLMModelManager.jsx | input:number | `llm.ragKnowledgeMaxChars` |
| components/LLMModelManager.jsx | input:number | `llm.ragScore` |
| components/LLMModelManager.jsx | input:number | `llm.ragSessionTopK` |
| components/LLMModelManager.jsx | input:number | `llm.ragSessionMaxChars` |
| components/LLMModelManager.jsx | input:number | `llm.ragDisasterMax` |
| components/LLMModelManager.jsx | input:number | `llm.ragTotalMax` |
| components/LLMModelManager.jsx | button:button | `llm.testDraft` |
| components/LLMModelManager.jsx | select | `llm.modelsServer` |
| components/LLMModelManager.jsx | button:button | `llm.testInstalled` |
| components/LLMModelManager.jsx | button:button | `llm.testClose` |
| components/LLMModelManager.jsx | select | `llm.testTaskType` |
| components/LLMModelManager.jsx | input:text | `llm.testQuestion` |
| components/LLMModelManager.jsx | button:button | `llm.testRun` |
| components/LLMModelManager.jsx | button:button | `llm.testPrompts` |
| components/LLMModelManager.jsx | button:button | `llm.testPromptsReset` |
| components/LLMModelManager.jsx | textarea | `llm.testSystemPrompt` |
| components/LLMModelManager.jsx | textarea | `llm.testUserPrompt` |
| components/LLMModelManager.jsx | summary | `llm.testDebug` |
| components/LLMModelManager.jsx | summary | `llm.rawRequest` |
| components/LLMModelManager.jsx | summary | `llm.rawResponse` |
| components/LLMModelManager.jsx | button:button | `llm.templatesLoad` |
| components/LLMModelManager.jsx | select | `llm.templateSelect` |
| components/LLMModelManager.jsx | textarea | `llm.templateContent` |
| components/LLMModelManager.jsx | button:button | `llm.reload` |
| components/MailboxAdminPanel.jsx | button:button | `mailboxes.templateToggle` |
| components/MailboxAdminPanel.jsx | button:button | `mailboxes.templateRemove` |
| components/MailboxAdminPanel.jsx | input | `mailboxes.templateTo` |
| components/MailboxAdminPanel.jsx | input | `mailboxes.templateCc` |
| components/MailboxAdminPanel.jsx | input | `mailboxes.templateSubject` |
| components/MailboxAdminPanel.jsx | select | `mailboxes.templateInfoTyp` |
| components/MailboxAdminPanel.jsx | input:number | `mailboxes.pollSeconds` |
| components/MailboxAdminPanel.jsx | input:checkbox | `mailboxes.enabled` |
| components/MailboxAdminPanel.jsx | button:button | `mailboxes.test` |
| components/MailboxAdminPanel.jsx | button:button | `mailboxes.remove` |
| components/MailboxAdminPanel.jsx | input | `mailboxes.address` |
| components/MailboxAdminPanel.jsx | input | `mailboxes.displayName` |
| components/MailboxAdminPanel.jsx | input:checkbox | `mailboxes.confirmBeforeSend` |
| components/MailboxAdminPanel.jsx | input | `mailboxes.imapHost` |
| components/MailboxAdminPanel.jsx | input:number | `mailboxes.imapPort` |
| components/MailboxAdminPanel.jsx | input:checkbox | `mailboxes.imapSecure` |
| components/MailboxAdminPanel.jsx | input | `mailboxes.imapUser` |
| components/MailboxAdminPanel.jsx | input:password | `mailboxes.imapPass` |
| components/MailboxAdminPanel.jsx | input | `mailboxes.imapMailbox` |
| components/MailboxAdminPanel.jsx | input | `mailboxes.imapSent` |
| components/MailboxAdminPanel.jsx | input | `mailboxes.smtpHost` |
| components/MailboxAdminPanel.jsx | input:number | `mailboxes.smtpPort` |
| components/MailboxAdminPanel.jsx | input:checkbox | `mailboxes.smtpSecure` |
| components/MailboxAdminPanel.jsx | input:checkbox | `mailboxes.smtpStarttls` |
| components/MailboxAdminPanel.jsx | input | `mailboxes.smtpUser` |
| components/MailboxAdminPanel.jsx | input:password | `mailboxes.smtpPass` |
| components/MailboxAdminPanel.jsx | select | `mailboxes.newRole` |
| components/MailboxAdminPanel.jsx | button:button | `mailboxes.add` |
| components/MailInboxAdminPanel.jsx | input:checkbox | `mail-inbox.enabled` |
| components/MailInboxAdminPanel.jsx | select | `mail-inbox.mode` |
| components/MailInboxAdminPanel.jsx | input:number | dynamisch: ``mail-inbox.${k}`` |
| components/MailInboxAdminPanel.jsx | textarea | `mail-inbox.allowed` |
| components/MailInboxAdminPanel.jsx | input:checkbox | `mail-inbox.deleteAfterRead` |
| components/MailInboxAdminPanel.jsx | input | `mail-inbox.server` |
| components/MailInboxAdminPanel.jsx | input:password | `mail-inbox.pass` |
| components/MailInboxAdminPanel.jsx | input:checkbox | `mail-inbox.clearPassword` |
| components/MailInboxAdminPanel.jsx | input:checkbox | `mail-inbox.secure` |
| components/MailInboxAdminPanel.jsx | input:checkbox | `mail-inbox.rejectUnauthorized` |
| components/MailRulesAdminPanel.jsx | input:number | `mail-rules.minScore` |
| components/MailRulesAdminPanel.jsx | input | `mail-rules.name` |
| components/MailRulesAdminPanel.jsx | textarea | `mail-rules.pattern` |
| components/MailRulesAdminPanel.jsx | input:checkbox | `mail-rules.field` |
| components/MailRulesAdminPanel.jsx | input:number | `mail-rules.weight` |
| components/MailRulesAdminPanel.jsx | button:button | `mail-rules.remove` |
| components/MailRulesAdminPanel.jsx | button:button | `mail-rules.add` |
| components/MailRulesAdminPanel.jsx | textarea | `mail-rules.sample` |
| components/MailRulesAdminPanel.jsx | input | `mail-rules.sample` |
| components/MailRulesAdminPanel.jsx | button:button | `mail-rules.probe` |
| components/OperationalPolicyAdminPanel.jsx | input:number | dynamisch: ``operational-policy.${key}`` |
| components/OperationalPolicyAdminPanel.jsx | input:checkbox | `operational-policy.fetcherIdle` |
| components/OperationalPolicyAdminPanel.jsx | input:number | `operational-policy.fetcherIdleMinutes` |
| components/WorkplaceAdminPanel.jsx | input:number | `workplaces.durationWarning` |
| components/WorkplaceAdminPanel.jsx | input:number | `workplaces.durationCritical` |
| components/WorkplaceAdminPanel.jsx | summary | `workplaces.roleSection` |
| components/WorkplaceAdminPanel.jsx | button:button | `workplaces.reset` |
| components/WorkplaceAdminPanel.jsx | input:checkbox | `workplaces.enabled` |
| components/WorkplaceAdminPanel.jsx | button:button | `workplaces.up` |
| components/WorkplaceAdminPanel.jsx | input:checkbox | `workplaces.remove` |
| components/WorkplaceAdminPanel.jsx | input:checkbox | `workplaces.add` |
| components/PegelSettingsAdminPanel.jsx | textarea | dynamisch: ``pegelsettings.${k}`` |
| components/PegelSettingsAdminPanel.jsx | input:checkbox | dynamisch: ``pegelsettings.${k}`` |
| components/PegelSettingsAdminPanel.jsx | input | dynamisch: ``pegelsettings.${k}`` |
| components/PegelSettingsAdminPanel.jsx | button:button | `pegelsettings.default` |
| components/PegelSourceAdminPanel.jsx | input:checkbox | `pegelsource.toggle` |
| components/PegelSourceAdminPanel.jsx | button:button | `pegelsource.reset` |
| components/PrintCopiesAdminPanel.jsx | input:radio | `printcopies.auto` |
| components/PrintCopiesAdminPanel.jsx | input:radio | `printcopies.fixed` |
| components/PrintCopiesAdminPanel.jsx | input:number | `printcopies.count` |
| components/RegionalEtbRulesAdmin.jsx | input:checkbox | `etb-rules.warnings` |
| components/RegionalEtbRulesAdmin.jsx | input:number | `etb-rules.maxAge` |
| components/RegionalEtbRulesAdmin.jsx | select | `etb-rules.source` |
| components/RegionalEtbRulesAdmin.jsx | select | `etb-rules.metric` |
| components/RegionalEtbRulesAdmin.jsx | select | `etb-rules.risk` |
| components/RegionalEtbRulesAdmin.jsx | input:number | dynamisch: ``etb-rules.${key}`` |
| components/RegionalEtbRulesAdmin.jsx | input:checkbox | `etb-rules.useConfigured` |
| components/RegionalEtbRulesAdmin.jsx | select | `etb-rules.pegelScope` |
| components/RegionalEtbRulesAdmin.jsx | select | `etb-rules.station` |
| components/RegionalEtbRulesAdmin.jsx | input:checkbox | `etb-rules.trend` |
| components/RegionalEtbRulesAdmin.jsx | button:button | `etb-rules.ruleRemove` |
| components/RegionalEtbRulesAdmin.jsx | button:button | `etb-rules.ruleAdd` |
| components/RegionalEtbRulesAdmin.jsx | input | `etb-rules.incidentType` |
| components/RegionalEtbRulesAdmin.jsx | input:checkbox | `etb-rules.incidentParam` |
| components/RegionalEtbRulesAdmin.jsx | button:button | `etb-rules.typeRemove` |
| components/RegionalEtbRulesAdmin.jsx | button:button | `etb-rules.regionalReset` |
| components/RegionalEtbRulesAdmin.jsx | button:button | `etb-rules.typeAdd` |
| components/RegionalEtbRulesAdmin.jsx | button:button | `etb-rules.regionalSave` |
| components/ScenarioTemplateAdminPanel.jsx | select | `scenario-templates.select` |
| components/ScenarioTemplateAdminPanel.jsx | button:button | `scenario-templates.refresh` |
| components/ScenarioTemplateAdminPanel.jsx | input:checkbox | `scenario-templates.remove` |
| components/ScenarioTemplateAdminPanel.jsx | textarea | `scenario-templates.text` |
| components/SessionPolicyAdminPanel.jsx | input:number | `session-policy.idleMinutes` |
| components/SessionPolicyAdminPanel.jsx | input:number | `session-policy.sweepSeconds` |
| components/SpeechAdminPanel.jsx | input:checkbox | `speech.whisperEnabled` |
| components/SpeechAdminPanel.jsx | button | `speech.restart` |
| components/SpeechAdminPanel.jsx | select | `speech.model` |
| components/SpeechAdminPanel.jsx | input:number | `speech.threads` |
| components/SpeechAdminPanel.jsx | input | `speech.language` |
| components/SpeechAdminPanel.jsx | input:number | `speech.maxSeconds` |
| components/SpeechAdminPanel.jsx | input:checkbox | `speech.live` |
| components/SpeechAdminPanel.jsx | input:number | `speech.liveSilenceMs` |
| components/SpeechAdminPanel.jsx | input:number | `speech.liveMaxSeconds` |
| components/SpeechAdminPanel.jsx | textarea | `speech.prompt` |
| components/SpeechAdminPanel.jsx | input:number | `speech.filesMaxMB` |
| components/SpeechAdminPanel.jsx | input:number | `speech.filesMaxMinutes` |
| components/SpeechAdminPanel.jsx | input:checkbox | `speech.requireLocal` |
| components/SpeechAdminPanel.jsx | input | `speech.browserLang` |
| components/SpeechAdminPanel.jsx | select | `speech.preferred` |
| components/SpeechAdminPanel.jsx | input:checkbox | `speech.roleBrowser` |
| components/SpeechAdminPanel.jsx | input:checkbox | `speech.roleWhisper` |
| components/SpeechAdminPanel.jsx | input:checkbox | `speech.roleFiles` |
| components/ScannerAdminPanel.jsx | input:checkbox | `scanner.enabled` |
| components/ScannerAdminPanel.jsx | input:checkbox | `scanner.printBlank` |
| components/ScannerAdminPanel.jsx | input:checkbox | `scanner.printEntries` |
| components/ScannerAdminPanel.jsx | input | `scanner.url` |
| components/ScannerAdminPanel.jsx | input:checkbox | `scanner.insecureTls` |
| components/ScannerAdminPanel.jsx | select | `scanner.source` |
| components/ScannerAdminPanel.jsx | select | `scanner.resolution` |
| components/ScannerAdminPanel.jsx | select | `scanner.colorMode` |
| components/ScannerAdminPanel.jsx | input:number | `scanner.timeout` |
| components/ScannerAdminPanel.jsx | button:button | `scanner.test` |
| components/ScannerAdminPanel.jsx | input:checkbox | `scanner.aiEnabled` |
| components/TextInputAdminPanel.jsx | input:checkbox | `textinput.wordlist` |
| components/TextInputAdminPanel.jsx | input:checkbox | `textinput.spellcheck` |
| components/TextInputAdminPanel.jsx | input | `textinput.lang` |
| components/ThesaurusAdminPanel.jsx | input | `thesaurus.kurz` |
| components/ThesaurusAdminPanel.jsx | textarea | `thesaurus.text` |
| components/ThesaurusAdminPanel.jsx | button:button | `thesaurus.remove` |
| components/ThesaurusAdminPanel.jsx | button:button | `thesaurus.add` |
| components/WeatherAdminPanel.jsx | input:text | `weatherarea.name` |
| components/WeatherAdminPanel.jsx | input:radio | `weatherarea.modeGemeinden` |
| components/WeatherAdminPanel.jsx | input:radio | `weatherarea.modeBbox` |
| components/WeatherAdminPanel.jsx | input:search | `weatherarea.filter` |
| components/WeatherAdminPanel.jsx | button:button | `weatherarea.clear` |
| components/WeatherAdminPanel.jsx | input:checkbox | `weatherarea.gemeinde` |
| components/WeatherAdminPanel.jsx | input:number | `weatherarea.margin` |
| components/WeatherAdminPanel.jsx | input:number | `weatherarea.bbox` |
| components/WeatherAdminPanel.jsx | input:number | `weatherarea.grid` |
| components/WeatherAdminPanel.jsx | button:button | `weatherarea.reset` |
| components/WeatherSettingsAdminPanel.jsx | input:checkbox | dynamisch: `"weathersettings." + p.split(".")[0]` |
| components/WeatherSettingsAdminPanel.jsx | select | dynamisch: `"weathersettings." + p.split(".")[0]` |
| components/WeatherSettingsAdminPanel.jsx | input:checkbox | dynamisch: `"weathersettings." + p.split(".")[0]` |
| components/WeatherSettingsAdminPanel.jsx | input | dynamisch: `"weathersettings." + p.split(".")[0]` |
| components/WeatherSettingsAdminPanel.jsx | button:button | `weathersettings.reset` |
| components/WeatherSettingsAdminPanel.jsx | button:button | `weathersettings.statusRefresh` |
| components/WeatherSettingsAdminPanel.jsx | button:button | `weathersettings.fetchNow` |
| components/WeatherSettingsAdminPanel.jsx | input | `weathersettings.sourceName` |
| components/WeatherSettingsAdminPanel.jsx | button:button | `weathersettings.sourceSample` |
| components/WeatherSettingsAdminPanel.jsx | select | `weathersettings.sourceLoad` |
| components/WeatherSettingsAdminPanel.jsx | textarea | `weathersettings.sourceDefinition` |
| components/WeatherSettingsAdminPanel.jsx | select | `weathersettings.sourceDelete` |
| components/WebSearchAdminPanel.jsx | textarea | `websearch.config` |
| pages/User_Contacts.jsx | input:search | `contacts.search` |
| pages/User_Contacts.jsx | input:checkbox | `contacts.activeOnly` |
| pages/User_Contacts.jsx | button:button | `contacts.refresh` |
| pages/User_Contacts.jsx | a | `contacts.export` |
| pages/User_Contacts.jsx | a | `contacts.export` |
| pages/User_Contacts.jsx | button:button | `contacts.import` |
| pages/User_Contacts.jsx | input:file | `contacts.importFile` |
| pages/User_Contacts.jsx | button:button | `contacts.new` |
| pages/User_Contacts.jsx | select | `contacts.filterFunction` |
| pages/User_Contacts.jsx | select | `contacts.filterOrganization` |
| pages/User_Contacts.jsx | button:button | `contacts.filterReset` |
| pages/User_Contacts.jsx | summary | `contacts.conflicts` |
| pages/User_Contacts.jsx | button:button | `contacts.view` |
| pages/User_Contacts.jsx | button:button | `contacts.edit` |
| pages/User_Contacts.jsx | button:button | `contacts.toggleActive` |
| pages/User_Contacts.jsx | button:button | `contacts.delete` |
| pages/User_Contacts.jsx | button:button | `contacts.prev` |
| pages/User_Contacts.jsx | button:button | `contacts.next` |
