// Manually authorized workload on an installed EINFO exercise workspace.
import { test, expect, request, chromium } from "@playwright/test";
import {verifyBrowserBudgets} from "../support/load-browser-budgets.mjs";
import os from "node:os";
import { performance } from "node:perf_hooks";
import {TargetError, approvedScope, discoverTarget, hostSample, label, pinnedScope, readDatabase, saveTargetReport, scopeHeader, serviceSqlErrors} from "../support/installed-load-target.mjs";
import { validateJournalCsv, PROTOCOL_COLUMNS, protocolRows, compareRows, checkUnchangedPrefix, withoutTimestamp, taskRow, verifyBusinessCsv, etbRows } from "../support/journal-integrity.mjs";

const MODE = process.env.EINFO_TARGET_PROFILE || "check";
const backupMode = process.env.EINFO_TARGET_BACKUP || "baseline";
const backupContext = process.env.EINFO_TARGET_CONTEXT || "";
const PROFILES = {
  check: {seconds: 0, records: 0, rate: 0, clients: 0, browsers: 0},
  normal: {seconds: 300, records: 150, rate: 23, clients: 10, browsers: 4},
  large: {seconds: 600, records: 500, rate: 45, clients: 20, browsers: 8},
  peak: {seconds: 900, records: 500, rate: 68, clients: 30, browsers: 8},
  endurance: {seconds: 18000, records: 250, rate: 23, clients: 10, browsers: 4},
};
const profile = PROFILES[MODE];
const {seconds, clients, rate, records} = profile;

const roleOrder = ["MS", "MS", "MS", "S1", "S2", "S3", "S4", "S5", "S6", "LTSTB"];
const taskRoles = ["S1", "S2", "S3", "S4", "S5"];
function percentile(values, p) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.ceil(sorted.length * p / 100) - 1] ?? null;
}
const p95 = (values) => values.length ? Math.round(percentile(values, 95)) : null;
const route = (role) => "/api/aufgaben?role=" + encodeURIComponent(role);
class HttpError extends Error {
  constructor(status, operation) {
    super(operation);
    this.status = status;
  }
}
const isOk = async (response, operation) => {
  if (response.ok()) return response;
  const status = response.status();
  await response.dispose();
  throw new HttpError(status, operation);
};
const now = () => performance.now();

test("Installierte EINFO-Instanz " + MODE + " @realistic", async () => {
  test.skip(!label, "Start über sudo bash script/loadtest.sh");
  if (MODE !== "check" && process.env.EINFO_TARGET_AUTHORIZED !== "1") throw Error("Schreibfreigabe fehlt");
  let stage = "Zielsystem ermitteln";
  let browser, user, target, scope;
  let createProtocolApi, listProtocols, sleep, uniq, operationalOptions, protocolOptions, taskOptions, cardOptions;
  const accounts = new Map(), contexts = [];
  let activeStaff = false;
  const ownedMessages = new Set(), ownedIncidents = new Set(), ownedTasks = new Set();
  const endpointStats = new Map();
  let measuring = false;
  const browserRequests = new Map(), requestIntervals = [];
  const safeError = (error, operation) => ({
    operation,
    status: error instanceof HttpError ? error.status : null,
    kind: error instanceof HttpError ? (error.status === 401 ? "session" : "http") :
      (/timeout/i.test(error.name + " " + error.message) ? "timeout" : "validation"),
  });
  const save = () => {
    result.http = Object.fromEntries([...endpointStats].map(([key, {times, outcomes}]) =>
      [key, {count: times.length, p50: percentile(times, 50), p95: p95(times), p99: percentile(times, 99), outcomes}]));
    // Journal helpers may include the compared row. Keep only the check name.
    const {integrityErrors, ...summary} = result;
    saveTargetReport("realistic-report", {...summary, integrityErrors: integrityErrors.map(error =>
      String(error).split(":")[0].replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi, "[ID]").slice(0, 100))});
  };
  const recordRequest = (method, url, outcome, elapsed) => {
    const key = method.toUpperCase() + " " + url.split("?")[0]
      .replace(/\b[0-9a-f]{8}-[0-9a-f-]{27}\b/gi, ":id")
      .replace(/\/\d+(?=\/|$)/g, "/:nr")
      .replace(/(\/print\/file\/).+$/, "$1:file");
    if (!endpointStats.has(key)) endpointStats.set(key, {times: [], outcomes: {}});
    const stat = endpointStats.get(key);
    stat.times.push(elapsed);
    requestIntervals.push({key, at: Date.now() - elapsed, elapsed});
    stat.outcomes[outcome] = (stat.outcomes[outcome] || 0) + 1;
  };
  const makeApi = (raw) => {
    const wrap = method => async (url, options = {}) => {
      if (!url.startsWith("/api/") || url.startsWith("//")) throw Error("Ungültige Lasttest-Route");
      if (method !== "get" && ![
        /^\/api\/user\/(?:login|logout)$/,
        /^\/api\/protocol(?:\/\d+(?:\/(?:finalize|print))?)?$/,
        /^\/api\/cards(?:\/[a-f0-9-]+\/move)?$/,
        /^\/api\/aufgaben(?:\/[a-f0-9-]+\/status)?\?role=S[1-5]$/,
        /^\/api\/admin\/backup\/database\/jobs(?:\/[a-f0-9-]+\/external)?$/
      ].some(pattern => pattern.test(url))) throw Error("Schreibroute außerhalb des Lasttestumfangs");
      if (method !== "get" && /^\/api\/(?:protocol(?:\/|$)|cards(?:\/|$)|aufgaben(?:[/?]|$))/.test(url)) {
        const headers = {...options.headers};
        if (headers[scopeHeader]) pinnedScope(headers[scopeHeader], scope);
        if (headers["X-EINFO-Operational-Scope"]) pinnedScope(headers["X-EINFO-Operational-Scope"], scope);
        options = {...options, headers: {[scopeHeader]: JSON.stringify(scope)}};
        const message = url.match(/^\/api\/protocol\/(\d+)(?:\/|$)/);
        const incident = url.match(/^\/api\/cards\/([^/?]+)/);
        const task = url.match(/^\/api\/aufgaben\/([^/?]+)/);
        if (message && !ownedMessages.has(Number(message[1])) ||
            incident && !ownedIncidents.has(incident[1]) || task && !ownedTasks.has(task[1]))
          throw Error("Fremde Entität für Schreibzugriff");
      }
      const at = now();
      let outcome = "transport";
      try {
        const response = await raw[method](url, {timeout: 30000, ...options, maxRedirects: 0});
        outcome = String(response.status());
        return response;
      } catch (error) {
        if (/timeout/i.test(error.name + " " + error.message)) outcome = "timeout";
        throw error;
      } finally {
        if (measuring) recordRequest(method, url, outcome, now() - at);
      }
    };
    return {get: wrap("get"), post: wrap("post"), put: wrap("put"), dispose: () => raw.dispose()};
  };
  const json = async (response, operation) => {
    await isOk(response, operation);
    try { return await response.json(); } finally { await response.dispose(); }
  };
  const login = async (api, role) => {
    const account = user(role);
    const identity = await json(await api.post("/api/user/login",
      {data: {username: account.username, password: account.password}}), "Anmeldung " + role);
    const roles = [identity.role, ...identity.roles].map(value => String(value?.id ?? value).toUpperCase());
    if (!roles.includes(role) || identity.username !== account.username || identity.displayName !== account.displayName ||
        (role !== "ADMIN" && roles.includes("ADMIN"))) throw Error("Rolle oder Testkonto stimmt nicht");
    accounts.set(role, identity);
  };
  test.setTimeout((seconds + 1800) * 1000);
  let started = 0;
  let end = 0;
  const planned = Math.floor(seconds * rate / 60);
  const result = {
    runId: label, mode: MODE, backupMode, backupContext, durationSeconds: seconds, requestedClients: clients,
    browserClients: Math.min(profile.browsers, clients), records, actionsPlanned: planned,
    actionsCompleted: 0, actionsFailed: 0, integrityErrors: [],
    errors: [], sampledHost: [], sampledSql: [], websocket: {}, operationCounts: {}, testedAt: new Date().toISOString(),
  };
  const sessions = [], viewers = [], getLat = [], postLat = [], pollLat = [];
  const byOperation=new Map();
  const measure=(name,t0)=>{if(!byOperation.has(name))byOperation.set(name,[]);byOperation.get(name).push(now()-t0);};
  let backupAdmin,backupProbe;
  const originalIds = new Set(), createdIds = new Set(), finalizedNrs = new Set();
  let journalAdmin,coreDb,configDb;
  const auditRows=async()=>(await configDb.query(`SELECT id,recorded_at,actor_id,action,target_role,result,correlation_id,metadata
    FROM public.system_audit ORDER BY recorded_at,id`)).rows;
  const originalByNr = new Map();
  const pendingEdit = [];
  const expectedProtocolActions = [], expectedTasks = new Map(taskRoles.map(role => [role, []]));
  const expectedContacts = [];
  const originalIncidents=new Map(), movedIncidents=new Map(), pendingIncidentMoves=[];
  let scenarioId;
  const etbSql=async()=>(await coreDb.query(`SELECT e.id,e.nr,e.registered_at,e.event_time,e.direction,e.address,
    e.sender,e.information,e.notes,e.gz,e.gz_id,e.correction_of,e.stab,e.event,e.incident_id,e.incident_label,
    e.source_key,e.source_mode,e.lifecycle_key,e.revision,c.status AS candidate_status,c.etb_nr AS candidate_nr,
    c.payload->>'rule' AS source_rule
    FROM public.einfo_etb e LEFT JOIN public.einfo_etb_candidates c
    ON c.scenario_id=e.scenario_id AND c.source_key=e.source_key
    WHERE e.scenario_id=$1 ORDER BY e.nr`,[scenarioId])).rows;
  const taskItems = new Map();
  const pendingFinalize = [], pendingPrint = [], taskQueues = new Map(taskRoles.map((key) => [key, []]));
  let polling = true;
  let pollingJobs = [];
  let ticker,sqlSampling=Promise.resolve();
  const queryMetrics=async()=>{
    const database=(await coreDb.query(`SELECT datname, xact_commit, xact_rollback, deadlocks,
      blks_hit, blks_read, temp_files, temp_bytes, blk_read_time, blk_write_time, numbackends,
      tup_inserted, tup_updated, tup_deleted, pg_database_size(datname)::text AS bytes, stats_reset
      FROM pg_stat_database WHERE datname IN ('einfo_core','einfo_config','einfo_geo')
      ORDER BY datname`)).rows;
    const activity=(await coreDb.query(`SELECT datname,
      count(*) FILTER (WHERE wait_event_type='Lock')::int AS lock_waiters,
      count(*) FILTER (WHERE state='active')::int AS active,
      COALESCE(max(EXTRACT(EPOCH FROM clock_timestamp()-query_start)*1000)
        FILTER (WHERE wait_event_type='Lock'),0)::float AS longest_lock_wait_ms
      FROM pg_stat_activity WHERE datname IN ('einfo_core','einfo_config','einfo_geo')
      AND pid<>pg_backend_pid() GROUP BY datname ORDER BY datname`)).rows;
    let fingerprints = [];
    const [{schema}] = (await coreDb.query(`SELECT max(n.nspname) AS schema
      FROM pg_extension e JOIN pg_namespace n ON n.oid=e.extnamespace WHERE e.extname='pg_stat_statements'`)).rows;
    if (schema && /^\w+$/.test(schema)) {
      fingerprints = (await coreDb.query(`SELECT d.datname,s.queryid::text AS queryid,
        sum(s.calls)::float AS calls,sum(s.rows)::float AS rows,sum(s.total_exec_time)::float AS total_exec_ms
        FROM "${schema}".pg_stat_statements s JOIN pg_database d ON d.oid=s.dbid
        WHERE d.datname IN ('einfo_core','einfo_config','einfo_geo') AND s.queryid IS NOT NULL
          AND s.userid <> (SELECT oid FROM pg_roles WHERE rolname=current_user)
        GROUP BY d.datname,s.queryid`)).rows;
    }
    result.pgStatStatementsAvailable = Boolean(schema);
    initialFingerprints ??= fingerprints;
    finalFingerprints = fingerprints;
    result.sampledSql.push({at:new Date().toISOString(),database,activity});
  };
  let initialFingerprints, finalFingerprints;
  const scheduleSqlSample=()=>{
    sqlSampling=sqlSampling.then(queryMetrics).catch(error=>{
      result.errors.push(safeError(error, "SQL-Messung"));
    });
    return sqlSampling;
  };

  function tick() {
    const freeMiB = Math.round(os.freemem() / (1024 * 1024));
    const sample = hostSample(target);
    const previous = result.sampledHost.at(-1);
    if (previous) {
      const deltas = sample.cpuTicks.slice(0, 8).map((ticks, index) => ticks - previous.cpuTicks[index]);
      const total = deltas.reduce((sum, ticks) => sum + ticks, 0);
      if (total > 0) {
        sample.ioWaitPercent = 100 * deltas[4] / total;
        sample.cpuBusyPercent = 100 * (total - deltas[3] - deltas[4]) / total;
      }
    }
    sample.ramUsedKiB = sample.memory.MemTotal - sample.memory.MemAvailable;
    sample.swapUsedKiB = sample.memory.SwapTotal - sample.memory.SwapFree;
    result.sampledHost.push({at: new Date().toISOString(), freeMiB, load1m: os.loadavg()[0], ...sample});
    result.hostMinFreeMiB = Math.min(result.hostMinFreeMiB ?? freeMiB, freeMiB);
    result.getP95Ms = p95(getLat);
    result.postP95Ms = p95(postLat);
    result.pollP95Ms = p95(pollLat);
    result.latencyByOperation=Object.fromEntries([...byOperation].map(([name,values])=>[name,{count:values.length,p50:Math.round(percentile(values,50)),p95:p95(values),p99:Math.round(percentile(values,99))}]));
    save();
  }
  async function createTask(role) {
    const api = sessions.find((session) => session.role === role).api;
    const title = uniq(label + "-Aufgabe");
    const response = await isOk(await api.post(route(role), await operationalOptions(api,{ title, desc: label, type: "Auftrag", status: "Neu" })), "Aufgabe anlegen " + role);
    const item = (await response.json()).item;
    await response.dispose();
    if (!item?.id) throw new Error("Aufgabe ohne ID angelegt");
    if (item.title !== title || item.desc !== label || item.status !== "Neu" || item.type !== "Auftrag")
      throw new Error("Aufgabe mit falschem Inhalt angelegt: " + item.id);
    ownedTasks.add(item.id);
    taskItems.set(item.id, item);
    expectedTasks.get(role).push(taskRow(role, user(role).displayName, "Angelegt", item, "", "Neu"));
    taskQueues.get(role).push(item.id);
  }
  async function operate(index) {
    // Multiplikation mit 37 streut die 100er-Aktionsverteilung reproduzierbar über die Zeit.
    // MS handles the protocol writes; other staff mostly read/poll or
    // occasionally change their tasks and S2 incident status.
    const slot = (index * 37) % 100;
    const msSessions=sessions.filter(session=>session.role==="MS");
    const ms=msSessions[index%msSessions.length].api;
    const general = sessions[index % sessions.length].api;
    const role = taskRoles[index % taskRoles.length];
    let name; const actionStart=now();
    if (slot < 14) {
      name = "protocol_create_MS";
      const t0 = now();
      const information = uniq(label + "-Meldung") + ' – "Änderung"; Journal';
      const entry = await createProtocolApi(ms, { information });
      postLat.push(now() - t0);
      if (!entry.ok || !entry.id || !Number.isSafeInteger(Number(entry.nr))) throw new HttpError(entry.status, name);
      ownedMessages.add(Number(entry.nr));
      createdIds.add(entry.id);
      expectedProtocolActions.push({ id: entry.id, nr: Number(entry.nr), action: "create", information });
      pendingFinalize.push(Number(entry.nr));
      pendingEdit.push(Number(entry.nr));
    } else if (slot < 18) {
      name = "protocol_edit_MS";
      const nr = pendingEdit.shift();
      if (!nr) return await operateRead(general, "protocol_read_fallback");
      const information = uniq(label + "-Bearbeitung");
      await json(await ms.put("/api/protocol/" + nr, await protocolOptions(ms, nr, {information})), "Meldung bearbeiten");
      expectedProtocolActions.push({nr, action: "update", information});
    } else if (slot < 34) {
      name = "protocol_finalize_MS";
      if (!pendingFinalize.length) return await operateRead(general, "protocol_read_fallback");
      const nr = pendingFinalize.shift();
      const editIndex = pendingEdit.indexOf(nr);
      if (editIndex >= 0) pendingEdit.splice(editIndex, 1);
      await (await isOk(await ms.post("/api/protocol/" + nr + "/finalize", await protocolOptions(ms,nr,{manualLtStbConfirm:true})), "Protokoll finalisieren " + nr)).dispose();
      finalizedNrs.add(nr);
      expectedProtocolActions.push({ nr, action: "ms_done" });
      pendingPrint.push(nr);
    } else if (slot < 49) {
      name = "protocol_pdf_MS";
      if (!pendingPrint.length) return await operateRead(general, "protocol_read_fallback");
      const nr = pendingPrint.shift();
      const response = await isOk(await ms.post("/api/protocol/" + nr + "/print", {
        ...await protocolOptions(ms,nr,{recipients:["S2"],data:{nr}}),timeout:60000
      }), "PDF-Druck " + nr);
      const printed=await response.json();await response.dispose();
      if (!printed.file || !printed.fileUrl?.startsWith("/api/protocol/" + nr + "/print/file/"))
        throw new Error("PDF-Beleg fehlt");
      const pdf = await isOk(await ms.get(printed.fileUrl), "PDF-Download");
      try { expect((await pdf.body()).subarray(0, 5).toString("ascii")).toBe("%PDF-"); }
      finally { await pdf.dispose(); }
      expectedProtocolActions.push({ nr, action: "print" });
    } else if (slot < 62) {
      return await operateRead(sessions.find(s => s.role !== "MS" && s.api === general)?.api ??
        sessions.find(s => s.role === "LTSTB").api, "protocol_read");
    } else if (slot < 67) {
      name = "task_create";
      await createTask(role);
    } else if (slot < 75) {
      name = "task_status";
      if (!taskQueues.get(role).length) await createTask(role);
      const id = taskQueues.get(role).shift();
      const api = sessions.find((session) => session.role === role).api;
      await (await isOk(await api.post("/api/aufgaben/" + encodeURIComponent(id) + "/status?role=" + role, await taskOptions(api,role,id,{status:"In Bearbeitung"})), "Aufgabenstatus " + role)).dispose();
      expectedTasks.get(role).push(taskRow(role, user(role).displayName, "Status geändert", taskItems.get(id), "Neu", "In Bearbeitung"));
    } else if(slot<79){
      const id=pendingIncidentMoves.shift();
      if(!id)return await operateRead(general,"board_read");
      name="incident_move";
      const api=sessions.find(session=>session.role==="S2").api;
      const response=await isOk(await api.post("/api/cards/"+id+"/move",await cardOptions(api,id,
        {from:"neu",to:"in-bearbeitung",toIndex:0})),"Einsatzstatus "+id);
      await response.dispose();
      movedIncidents.set(id,"in-bearbeitung");
    } else if(slot<87){
      return await operateRead(general,"board_read");
    } else if(slot<94){
      const taskSession=sessions.find(session=>session.role===role);
      return await operateRead(taskSession.api,"task_read");
    } else {
      return await operateRead(general, "contacts_read");
    }
    measure(name+(name.startsWith("task_")?":"+role:""),actionStart);
    result.operationCounts[name] = (result.operationCounts[name] || 0) + 1;
  }
  async function operateRead(api, name) {
    const session=sessions.find(s=>s.api===api);
    const endpoint=name.startsWith("contacts")?"/api/contacts?limit=25":name==="board_read"?"/api/board":
      name==="task_read"?route(session.role):"/api/protocol";
    const t0 = now();
    const response = await isOk(await api.get(endpoint, { timeout: 30000 }), "GET " + endpoint);
    if (endpoint.startsWith("/api/contacts")) {
      const data = await response.json();
      expectedContacts.push([user(session.role).displayName, session.role, "read_list", "", "ok",
        "count=" + (data.hasMore ? 26 : data.items.length) + ";activeOnly=false;q=empty"]);
    }
    await response.dispose(); // Playwright hält sonst bei vielen Einträgen jede Antwort im RAM
    if (endpoint === "/api/protocol") getLat.push(now() - t0);
    measure(name+":"+sessions.find(s=>s.api===api)?.role,t0);
    result.operationCounts[name] = (result.operationCounts[name] || 0) + 1;
  }
  const download=async(id,name,optional=false)=>{
    const response=await journalAdmin.get("/api/protokolle/"+encodeURIComponent(id)+"/download");
    if (optional && response.status() === 404) { await response.dispose(); return []; }
    await isOk(response, "Journal " + name);
    try { return validateJournalCsv(await response.text(), name); } finally { await response.dispose(); }
  };
  try {
    target = await discoverTarget();
    process.env.E2E_NO_SERVER = "1";
    stage = "Testkonten und Rollen prüfen";
    ({user} = await import("../support/credentials.mjs"));
    ({createProtocolApi, listProtocols, sleep, uniq, operationalOptions, protocolOptions, taskOptions, cardOptions} =
      await import("../support/helpers.mjs"));
    const keys = [...new Set(["ADMIN", ...roleOrder])];
    expect(new Set(keys.map(key => user(key).username)).size).toBe(keys.length);
    for (const role of keys) {
      expect(user(role).username).toMatch(/^lasttest[-_.]/i);
      expect(user(role).displayName).toMatch(/^Lasttest[-_ .]/i);
    }
    const standalone = async () => {
      const api = makeApi(await request.newContext({baseURL: target.url}));
      contexts.push(api);
      return api;
    };
    journalAdmin = await standalone();
    await login(journalAdmin, "ADMIN");
    for (const role of keys.filter(role => role !== "ADMIN")) {
      const api = await standalone();
      await login(api, role);
      await json(await api.get("/api/user/me"), "Sitzungsprüfung " + role);
      await (await api.post("/api/user/logout")).dispose();
    }
    stage = "Datenbankidentitäten, Schemaversionen und Übungszustand prüfen";
    const dbStatus = await json(await journalAdmin.get("/api/admin/backup/database/status"), "Datenbankstatus");
    result.databases = [];
    for (const role of ["core", "config", "geo"]) {
      const db = readDatabase(target, role);
      const [identity] = (await db.query("SELECT logical_role, installation_id, schema_version FROM einfo_meta.database_identity WHERE singleton")).rows;
      expect(identity.installation_id === target.installationId && identity.logical_role === role &&
        dbStatus.databases.some(d => d.role === role && d.ready && d.schemaVersion === identity.schema_version)).toBe(true);
      result.databases.push({role, schemaVersion: identity.schema_version});
    }
    coreDb = readDatabase(target, "core");
    configDb = readDatabase(target, "config");
    await readDatabase(target, "geo").query("SELECT postgis_version()");
    const status = await json(await journalAdmin.get("/api/operational/status"), "Stabsstatus");
    scope = await approvedScope(coreDb, status, backupContext);
    scenarioId = scope.id;
    activeStaff = status.active;
    result.activeExercise = activeStaff;
    const windowState = await json(await journalAdmin.get("/api/user/master/state"), "Installationsstatus");
    expect(windowState.hasMaster).toBe(true);
    const checkScope = async () => {
      const response = await journalAdmin.get("/api/operational/status");
      const header = response.headers()[scopeHeader];
      const current = await json(response, "Stabsstatus");
      pinnedScope(header, scope);
      if (current.active !== activeStaff) throw Error("Übungszustand geändert");
    };
    stage = "Backup-Konfiguration prüfen";
    const backupStatus = await json(await journalAdmin.get("/api/admin/backup"), "Backup-Konfiguration");
    result.externalBackupConfigured = backupStatus.config?.external?.enabled === true &&
      Boolean(backupStatus.config.external.host);
    if (["external", "both"].includes(backupMode) && !result.externalBackupConfigured)
      throw Error("Externe Backup-Konfiguration fehlt");
    stage = "Automatischen Papierdruck prüfen";
    const printConfig = await json(await journalAdmin.get("/api/protocol/auto-print-config"), "Druckkonfiguration");
    if (printConfig.enabled || printConfig.lineEnabled) throw new TargetError("Automatischer Papierdruck ist aktiv");
    stage = "Chromium prüfen";
    browser = await chromium.launch({channel: "chrome"});
    if (MODE === "check") { result.preflightPassed = true; return; }
    expect(process.env.EINFO_TARGET_AUTHORIZED).toBe("1");
    stage = "Arbeitsplätze anmelden";
    const browsedRoles = ["MS", "S1", "S2", "S3", "S4", "S5", "S6", "LTSTB"].slice(0, result.browserClients);
    const remainingBrowserRoles = new Set(browsedRoles);
    for (let i = 0; i < clients; i++) {
      const role = roleOrder[i % roleOrder.length];
      if (remainingBrowserRoles.delete(role)) {
        const context = await browser.newContext({baseURL: target.url, locale: "de-AT", timezoneId: "Europe/Vienna", serviceWorkers: "block"});
        await context.route("**/*", route => {
          const req = route.request();
          return new URL(req.url()).origin === target.url && ["GET", "HEAD"].includes(req.method()) ? route.continue() : route.abort();
        });
        const api = makeApi(context.request);
        const page = await context.newPage();
        viewers.push({key: role, context, page, api});
        sessions.push({role, api, kind: "browser"});
        await login(api, role);
      } else {
        const api = await standalone();
        sessions.push({role, api, kind: "api"});
        await login(api, role);
      }
    }
    expect(sessions.length,"Konfigurierte Anzahl Stabsarbeitsplätze").toBe(clients);
    expect(viewers.length,"Browser-Arbeitsplätze innerhalb der Clientanzahl").toBe(result.browserClients);
    result.actualClients=sessions.length;
    result.apiOnlyClients=sessions.filter(s=>s.kind==="api").length;
    result.controlClients=backupMode !== "baseline" ? 2 : 1;
    result.clientsByRole=Object.fromEntries([...new Set(roleOrder)].map(role=>[role,sessions.filter(s=>s.role===role).length]));
    stage = "Ausgangsbestand prüfen und synthetische Daten anlegen";
    const ms = sessions.find(s => s.role === "MS").api;
    const s2 = sessions.find(s => s.role === "S2").api;
    const getBoard = async () => {
      const response = await s2.get("/api/board");
      const header = response.headers()[scopeHeader];
      const board = await json(response, "Einsatzbestand");
      pinnedScope(header, scope);
      return board.columns;
    };
    const before = await listProtocols(ms);
    const taskBefore = new Map(await Promise.all(taskRoles.map(async role => {
      const session = sessions.find(s => s.role === role);
      const data = await json(await session.api.get(route(role)), "Aufgaben-Ausgangsbestand");
      return [role, new Map(data.items.map(item => [item.id, JSON.stringify(item)]))];
    })));
    for (const entry of before) {
      originalIds.add(entry.id);
      originalByNr.set(Number(entry.nr), entry);
    }
    const priorCards = Object.values(await getBoard()).flatMap(column => column.items || []);
    // Moving a card updates neighbouring sort positions in the same board.
    // Require a fresh board so even indirect writes are confined to this run.
    if (priorCards.length) throw Error("Vorhandene Einsatzstellen verhindern sichere Board-Schreibzugriffe");
    for (let i = 0; i < records; i++) {
      await checkScope();
      const entry = await createProtocolApi(ms, {information: `${label}-Ausgangsmeldung-${i + 1}`,
        headers: {[scopeHeader]: JSON.stringify(scope)}});
      if (!entry.ok || !entry.id || !Number.isSafeInteger(Number(entry.nr))) throw new HttpError(entry.status, "Ausgangsmeldung");
      ownedMessages.add(Number(entry.nr));
      createdIds.add(entry.id);
      pendingFinalize.push(Number(entry.nr));
      const {card} = await json(await s2.post("/api/cards", {data: {
        title: `${label}-Ausgangseinsatz-${i + 1}`, columnId: "neu"
      }}), "Ausgangseinsatz");
      ownedIncidents.add(card.id);
      originalIncidents.set(card.id, "neu");
      pendingIncidentMoves.push(card.id);
    }
    result.initialIncidents = originalIncidents.size;
    stage = "Browser-Budgets";
    result.browserBudgets = {};
    await verifyBrowserBudgets(viewers.find(viewer => viewer.key === "S2"),
      label + "-Ausgangsmeldung-" + records, result.browserBudgets);
    const writers = sessions.filter(session => session.role === "MS").slice(0, 3);
    const concurrent = await Promise.all(writers.map(async ({api}, index) => {
      await sleep(index * 500);
      await checkScope();
      const at = now();
      const entry = await createProtocolApi(api, {information: uniq(label + "-Parallelmeldung"),
        headers: {[scopeHeader]: JSON.stringify(scope)}});
      if (!entry.ok || !entry.id || !Number.isSafeInteger(Number(entry.nr))) throw new HttpError(entry.status, "Parallele Meldungsanlage");
      ownedMessages.add(Number(entry.nr));
      createdIds.add(entry.id);
      pendingFinalize.push(Number(entry.nr));
      return now() - at;
    }));
    result.concurrentPostP95Ms = p95(concurrent);
    expect.soft(result.concurrentPostP95Ms).toBeLessThan(1500);
    for(const viewer of viewers){
      const stats=result.websocket[viewer.key]={opened:0,closed:0,changes:0,lastChange:null};
      viewer.page.on("requestfinished", req => {
        if (!measuring || new URL(req.url()).origin !== target.url) return;
        const endpoint = new URL(req.url()).pathname;
        if (!endpoint.startsWith("/api/")) return;
        browserRequests.set(viewer.key, (browserRequests.get(viewer.key) || 0) + 1);
        const timing = req.timing();
        if (timing.responseEnd < 0) return;
        void req.response().then(response => {
          if (response) recordRequest(req.method(), endpoint, String(response.status()), timing.responseEnd);
          if (response?.status() === 401) result.errors.push({operation: "Browser " + viewer.key, kind: "session", status: 401});
        }).catch(() => {});
      });
      viewer.page.on("websocket",socket=>{
        if(!socket.url().includes("/socket.io/"))return;
        stats.opened++;
        socket.on("close",()=>stats.closed++);
        socket.on("framereceived",frame=>{
          if(String(frame.payload).includes('"protocol:changed"')){
            stats.changes++;stats.lastChange=new Date().toISOString();
          }
        });
      });
      // Seite verlassen: Sonst bleibt ein schon vor der Zählung geöffneter WebSocket bestehen und wird nicht erfasst.
      await viewer.page.goto("about:blank");
      await viewer.page.goto("/#/protokoll", { timeout: 60000 });
      await expect(viewer.page.locator("table").first()).toBeVisible({ timeout: 60000 });
    }
    const protocolBefore=await download("meldungsverlauf","protocol.csv");
    const incidentJournalBefore=await download("lage","Lage_log.csv");
    const tasksBefore=new Map(await Promise.all(taskRoles.map(async role=>[role,await download("Aufg_log_"+role+".csv","Aufg_log_"+role+".csv",true)])));
    const contactsBefore=await download("kontakte","contacts_audit.csv",true);
    const auditBefore=await auditRows();
    const etbBefore=activeStaff?await etbSql():[];
    if(activeStaff)expect(etbBefore.some(row=>row.lifecycle_key==="start"),"ETB-Stabsstart").toBe(true);
    // SQL-/RSS-Ausgangswerte vor dem ersten Backup oder Lastzugriff erfassen.
    await scheduleSqlSample();
    tick();
    // Reine Messdauer beginnt erst NACH Login, Fixture-Prüfung und Browserstart.
    stage = "Lastphase";
    started = Date.now();
    measuring = true;
    end = started + seconds * 1000;
    if (backupMode !== "baseline") {
      backupAdmin = await standalone();
      await login(backupAdmin, "ADMIN");
      const base = "/api/admin/backup/database";
      const jobs = async () => (await json(await backupAdmin.get(base + "/jobs"), "Backup-Aufträge")).jobs;
      result.backupProbes = [];
      backupProbe = (async () => {
        try {
          await checkScope();
          let job;
          if (["internal", "both"].includes(backupMode)) {
            ({job} = await json(await backupAdmin.post(base + "/jobs", {data: {target: "core"}}), "Interne Core-Sicherung"));
            const probe = {type: "internal", id: job.id, status: job.status, at: Date.parse(job.startedAt)};
            result.backupProbes.push(probe);
            await expect.poll(async () => {
              job = (await jobs()).find(entry => entry.id === job.id) || job;
              return job.status !== "running";
            }, {timeout: Math.max(1000, end - Date.now())}).toBe(true);
            Object.assign(probe, {status: job.status,
              completedAt: Date.parse(job.journals?.exportedAt || job.manifest?.completedAt || job.completedAt),
              bytes: job.manifest?.bytes, journalFiles: job.journals?.files?.length});
            expect(job.status).toBe("completed");
            expect(job.manifest?.bytes).toBeGreaterThan(0);
            expect(job.journals?.status).toBe("completed");
            for (const file of job.journals.files) {
              expect(file.bytes).toBeGreaterThan(0);
              expect(file.sha256).toMatch(/^[a-f0-9]{64}$/);
            }
          }
          if (["external", "both"].includes(backupMode)) {
            if (!job) job = (await jobs()).find(j => j.target === "core" && j.status === "completed" &&
              j.journals?.status === "completed" && j.external?.status !== "completed");
            if (!job) throw Error("Keine abgeschlossene interne Core-Sicherung für externe Übertragung");
            await checkScope();
            await json(await backupAdmin.post(base + "/jobs/" + job.id + "/external"), "Externe Core-Sicherung");
            const probe = {type: "external", id: job.id, status: "running"};
            result.backupProbes.push(probe);
            let external;
            await expect.poll(async () => {
              external = (await jobs()).find(j => j.id === job.id)?.external;
              return Boolean(external && external.status !== "running");
            }, {timeout: Math.max(1000, end - Date.now())}).toBe(true);
            Object.assign(probe, {status: external.status,
              at: Date.parse(external.startedAt), completedAt: Date.parse(external.at), bytes: external.bytes,
              journalBytes: external.journalBytes, checksumsVerified: external.checksumsVerified, reused: external.reused});
            expect(external.status).toBe("completed");
            expect(external.reused).toBe(false);
            expect(external.checksumsVerified).toBe(true);
            expect(external.bytes).toBeGreaterThan(0);
            expect(external.journalBytes).toBeGreaterThan(0);
          }
        } catch (error) {
          result.errors.push(safeError(error, "Backup-Prüfung"));
        }
      })();
    }
    ticker = setInterval(() => {
      try { tick(); void scheduleSqlSample(); }
      catch (error) { result.errors.push(safeError(error, "Systemmessung")); }
    }, 15000);
    // Alle Arbeitsplätze lesen regelmäßig; Browser nutzen dieselbe Sitzung für
    // API-Operationen und sichtbare WebSocket-Updates.
    pollingJobs = sessions.map(async (session, i) => {
      await sleep((i % 20) * 600);
      while (polling && Date.now() < end) {
        try {
          const t0 = now();
          const response = await isOk(await session.api.get("/api/protocol", { timeout: 30000 }), "GET Polling");
          await response.dispose();
          pollLat.push(now() - t0);measure("poll_protocol:"+session.role,t0);
        } catch (error) {
          if (result.errors.length < 50) result.errors.push(safeError(error, "Polling " + session.role));
          result.actionsFailed++;
        }
        // 45 Sekunden pro Sitzung; auch während fünf Stunden ein stabiler Lesestrom.
        for (let waited = 0; waited < 45000 && polling && Date.now() < end; waited += 1000) await sleep(1000);
      }
    });
    // Real staff interact with their screen. The client logs out after the
    // configured idle time without mouse/keyboard input (User_AuthProvider);
    // HTTP/WebSocket traffic deliberately does not count as user activity.
    // Simulate a light pointer movement per browser workstation every 60 s so
    // the 5-hour endurance profile measures operation, not the idle logout.
    const activityJobs=viewers.map(async(viewer,i)=>{
      for(let step=0;polling&&Date.now()<end;step++){
        await viewer.page.mouse.move(40+((step*53+i*17)%400),80+((step*31+i*11)%200)).catch(()=>{});
        for(let waited=0;waited<60000&&polling&&Date.now()<end;waited+=1000)await sleep(1000);
      }
    });
    pollingJobs.push(...activityJobs);
    let nextAt = Date.now();
    for (let i = 0; i < planned && Date.now() < end; i++) {
      await sleep(Math.max(0, nextAt - Date.now()));
      if (Date.now() >= end) break;
      await checkScope();
      try {
        await operate(i);
        result.actionsCompleted++;
      } catch (error) {
        result.actionsFailed++;
        if (result.errors.length < 50) result.errors.push(safeError(error, "Aktion " + i));
      }
      // Kein Catch-up-Burst bei langsamer Anwendung.
      nextAt = Math.max(nextAt + 60000 / rate, Date.now());
    }
    // Die letzte geplante Aktion kann vor der Sollzeit fertig sein. Polling
    // und Backup-Probes müssen bis zum tatsächlichen Ende aktiv bleiben.
    while(Date.now()<end)await sleep(Math.min(1000,end-Date.now()));
    result.actualDurationSeconds=Math.floor((Date.now()-started)/1000);
    measuring = false;
    result.browserRequestsPerSecond = Object.fromEntries(viewers.map(viewer =>
      [viewer.key, (browserRequests.get(viewer.key) || 0) / result.actualDurationSeconds]));
    expect.soft(Math.max(0, ...Object.values(result.browserRequestsPerSecond))).toBeLessThan(6);
    expect(result.actualDurationSeconds,"Vollständige Lastdauer ohne Nachprüfungen").toBeGreaterThanOrEqual(seconds);
    polling = false;
    if(ticker){clearInterval(ticker);ticker=null;}
    await Promise.all(pollingJobs);await backupProbe;
    // SQL-/RSS-Endwerte vor den umfangreichen Journal- und Integritätsabfragen.
    await scheduleSqlSample();
    tick();
    measuring = false;
    stage = "Integritätsprüfung";
    await checkScope();
    for (const probe of result.backupProbes || []) {
      probe.durationMs = probe.completedAt - probe.at;
      if (!(probe.at >= started && probe.completedAt <= end && probe.durationMs >= 0))
        result.errors.push({operation: "Backup außerhalb des Messfensters", kind: "validation"});
      else {
        const compare = (key, inWindow) => {
          const values = requestIntervals.filter(item => item.key === key &&
            (item.at >= probe.at && item.at < probe.completedAt) === inWindow).map(item => item.elapsed);
          return {count: values.length, p95Ms: p95(values)};
        };
        probe.httpWindows = Object.fromEntries([...endpointStats.keys()].map(key =>
          [key, {during: compare(key, true), outside: compare(key, false)}]));
        const during = result.sampledSql.filter(sample => Date.parse(sample.at) >= probe.at &&
          Date.parse(sample.at) <= probe.completedAt);
        probe.sqlLockSamples = during.map(sample => ({at: sample.at, activity: sample.activity}));
        probe.systemSamples = result.sampledHost.filter(sample => Date.parse(sample.at) >= probe.at &&
          Date.parse(sample.at) <= probe.completedAt).map(({at, cpuBusyPercent, ioWaitPercent, ramUsedKiB, freeBytes}) =>
          ({at, cpuBusyPercent, ioWaitPercent, ramUsedKiB, freeBytes}));
      }
    }
    const after = await listProtocols(sessions[0].api);
    const boardEnd=await isOk(await sessions.find(s=>s.role==="S2").api.get("/api/board"),"Einsatz-Endbestand");
    const finalIncidents=new Map(Object.entries((await boardEnd.json()).columns).flatMap(([columnId,column])=>
      (column.items||[]).filter(card=>originalIncidents.has(card.id)).map(card=>[card.id,columnId])));
    await boardEnd.dispose();
    result.finalIncidents=finalIncidents.size;
    result.movedIncidents=movedIncidents.size;
    if(finalIncidents.size!==originalIncidents.size)result.integrityErrors.push("Einsatzbestand verändert");
    for(const [id,column] of originalIncidents)if(finalIncidents.get(id)!==(movedIncidents.get(id)||column))
      result.integrityErrors.push("Einsatzstatus verloren: "+id);
    const incidentRows=(await coreDb.query(`SELECT i.id,i.column_id FROM public.incidents i
      WHERE i.id=ANY($1::uuid[]) AND i.scenario_id=$2`,[[...originalIncidents.keys()], scenarioId])).rows;
    result.integrityErrors.push(...compareRows("SQL ↔ HTTP-Einsatzbestand",
      incidentRows.map(i=>[i.id,i.column_id]),[...finalIncidents.entries()]));
    const incidentJournalAfter=await download("lage","Lage_log.csv");
    result.integrityErrors.push(...checkUnchangedPrefix("Lage_log.csv",incidentJournalBefore,incidentJournalAfter));
    const incidentMoves=incidentJournalAfter.slice(incidentJournalBefore.length).filter(row=>movedIncidents.has(row[9])&&row[4]==="Status gewechselt");
    for(const id of movedIncidents.keys())if(incidentMoves.filter(row=>row[9]===id).length!==1)
      result.integrityErrors.push("Einsatzstatus fehlt im Journal: "+id);
    result.incidentJournal={expected:movedIncidents.size,actual:incidentMoves.length};
    const ids = new Set(after.map((entry) => entry.id));
    const numbers = after.map((entry) => Number(entry.nr));
    if (ids.size !== after.length) result.integrityErrors.push("Doppelte Datensatz-IDs");
    if (new Set(numbers).size !== after.length) result.integrityErrors.push("Doppelte Protokollnummern");
    if (after.some((entry) => !Number.isSafeInteger(Number(entry.nr)))) result.integrityErrors.push("Ungültige Protokollnummern");
    for (const item of after) {
      if (originalIds.has(item.id) && JSON.stringify(item) !== JSON.stringify(originalByNr.get(Number(item.nr))))
        result.integrityErrors.push("Vorhandene Meldung verändert");
      if (!originalIds.has(item.id) && !createdIds.has(item.id))
        result.integrityErrors.push("Nicht zugeordnete Meldung");
    }
    for (const id of originalIds) if (!ids.has(id)) { result.integrityErrors.push("Ursprünglicher Eintrag verschwunden: " + id); break; }
    for (const id of createdIds) if (!ids.has(id)) result.integrityErrors.push("Neuanlage verschwunden: " + id);
    for (const nr of finalizedNrs) if (!after.some((item) => Number(item.nr) === nr && item.DuMeBest === true)) {
      result.integrityErrors.push("Abschluss verloren: " + nr);
    }
    // Audit the exported CSV against independent expected actions and actual
    // persisted SQL rows, never against a retired JSON or CSV store.
    try {
      const protocolAfter=await download("meldungsverlauf","protocol.csv");
      const persisted=(await coreDb.query(`SELECT p.id,p.gz,p.revision,p.content,p.completed_at
        FROM public.protocol_entries p WHERE p.scenario_id=$1 ORDER BY p.gz`, [scenarioId])).rows;
      result.integrityErrors.push(...compareRows("SQL ↔ HTTP-Meldungen",
        persisted.map(p=>[p.id,Number(p.gz),Number(p.revision),p.content,!!p.completed_at]),
        after.map(p=>[p.id,Number(p.nr),p.revision,p.information,p.DuMeBest===true])));
      const storedHistory=(await coreDb.query(`SELECT h.entry_id,h.action,h.actor_label,h.snapshot->>'content' AS content
        FROM public.protocol_history h JOIN public.protocol_entries p ON p.id=h.entry_id
        WHERE p.scenario_id=$1
        UNION ALL
        SELECT h.entry_id,CASE h.print_mode WHEN 'single' THEN 'print_single_non_ms' WHEN 'auto' THEN 'auto_print' WHEN 'line' THEN 'line_print' ELSE 'print' END,COALESCE(h.actor_label,h.actor_id),v.snapshot->>'content'
        FROM public.protocol_print_history h JOIN public.protocol_history v ON v.entry_id=h.entry_id AND v.revision=h.printed_revision
        JOIN public.protocol_entries p ON p.id=h.entry_id
        WHERE h.success AND p.scenario_id=$1`, [scenarioId])).rows;
      const action=a=>["create","ms_done","finalize","ms_manual_ltstb_confirm","print","print_single_non_ms","auto_print","line_print"].includes(a)?a:"update";
      result.integrityErrors.push(...compareRows("SQL ↔ CSV Historie",
        storedHistory.map(r=>[r.entry_id,action(r.action),r.actor_label,r.content]),
        protocolAfter.filter(r=>r[2]!=="0").map(r=>[r[36],r[1],r[7],r[13]])));
      result.integrityErrors.push(...compareRows("CSV ↔ vollständige HTTP-Historie",protocolRows(after),protocolAfter.filter(r=>r[2]!=="0")));
      result.integrityErrors.push(...checkUnchangedPrefix("protocol.csv",protocolBefore,protocolAfter));
      const written=protocolAfter.slice(protocolBefore.length);
      for(const event of expectedProtocolActions){
        const matches=written.filter(row=>row[1]===event.action&&Number(row[2])===event.nr&&
          (!event.id||row[PROTOCOL_COLUMNS.indexOf("ID")]===event.id)&&(!event.information||row[13]===event.information));
        if(matches.length!==1||matches[0][7]!==user("MS").displayName)
          result.integrityErrors.push("protocol.csv: erwartete Aktion "+event.action+" für Nr. "+event.nr+" fehlt, ist falsch oder doppelt");
      }
      const gz=await isOk(await journalAdmin.get("/api/protokolle/geschaeftsbuch/download"),"Geschäftsbuch herunterladen");
      result.integrityErrors.push(...verifyBusinessCsv(await gz.text(),after));
      result.journals = { geschaeftsbuch: { expected: persisted.length }, protocol: { before: protocolBefore.length, after: protocolAfter.length, expectedActions: expectedProtocolActions.length }, tasks: {} };
      for (const role of taskRoles) {
        const session = sessions.find(s => s.role === role);
        const {items} = await json(await session.api.get(route(role)), "Aufgaben-Endbestand");
        const byId = new Map(items.map(item => [item.id, item]));
        for (const [id, prior] of taskBefore.get(role))
          if (JSON.stringify(byId.get(id)) !== prior) result.integrityErrors.push("Vorhandene Aufgabe verändert");
        if (items.some(item => !taskBefore.get(role).has(item.id) && !ownedTasks.has(item.id)))
          result.integrityErrors.push("Nicht zugeordnete Aufgabe");
        const name = "Aufg_log_" + role + ".csv";
        const prior=tasksBefore.get(role),rows=await download(name,name,true);
        result.integrityErrors.push(...checkUnchangedPrefix(name, prior, rows));
        result.integrityErrors.push(...compareRows(name, expectedTasks.get(role), withoutTimestamp(rows.slice(prior.length))));
        result.journals.tasks[role] = { expected: expectedTasks.get(role).length, actual: rows.length - prior.length };
      }
      const contactsAfter=await download("kontakte","contacts_audit.csv",true);
      result.integrityErrors.push(...checkUnchangedPrefix("contacts_audit.csv", contactsBefore, contactsAfter));
      result.integrityErrors.push(...compareRows("contacts_audit.csv", expectedContacts, withoutTimestamp(contactsAfter.slice(contactsBefore.length).filter(row => [...accounts.values()].some(account => account.displayName === row[1])))));
      result.journals.contacts = { expected: expectedContacts.length, actual: contactsAfter.length - contactsBefore.length };
      // Independently read the Config SQL audit, not another HTTP projection.
      const auditAfter=await auditRows();
      const oldIds=new Set(auditBefore.map(row=>row.id));
      result.integrityErrors.push(...compareRows("Unverändertes technisches Audit-Journal",
        auditBefore.map(row=>[row]),auditAfter.filter(row=>oldIds.has(row.id)).map(row=>[row])));
      const newAudit=auditAfter.filter(row=>!oldIds.has(row.id));
      const contactAudit=newAudit.filter(row=>row.action.startsWith("contact-journal.") && [...accounts.values()].some(account => account.displayName === row.metadata.user));
      result.integrityErrors.push(...compareRows("SQL-Audit ↔ erwartete Kontaktvorgänge",expectedContacts,
        contactAudit.map(row=>[row.metadata.user,row.metadata.roles,row.action.slice("contact-journal.".length),
          row.metadata.contact_id,row.metadata.result,row.metadata.detail])));
      if(backupMode !== "baseline"){
        for(const probe of result.backupProbes.filter(p=>p.type==="internal"&&p.id&&p.status==="completed")){
          const rows=newAudit.filter(row=>row.correlation_id===probe.id&&row.action==="backup");
          result.integrityErrors.push(...compareRows("SQL-Audit Sicherung "+probe.id,
            [["core","start"],["core","completed"]],rows.map(row=>[row.target_role,row.result])));
        }
        // External sends use independent correlation IDs (even when the same
        // dump is resent). Every completed delivery needs one start and end.
        const transfers=newAudit.filter(row=>row.action==="transfer"&&row.target_role==="core"&&row.actor_id===String(accounts.get("ADMIN").id));
        const completed=transfers.filter(row=>row.result==="completed");
        const expected=result.backupProbes.filter(p=>p.type==="external"&&p.status==="completed").length;
        if(completed.length!==expected)result.integrityErrors.push("SQL-Audit: externe Sicherungen Soll "+expected+", Ist "+completed.length);
        for(const row of completed){
          const history=transfers.filter(r=>r.correlation_id===row.correlation_id);
          result.integrityErrors.push(...compareRows("SQL-Audit Transfer "+row.correlation_id,
            [["start"],["completed"]],history.map(r=>[r.result])));
        }
      }
      result.journals.technicalAudit={before:auditBefore.length,after:auditAfter.length,newRows:newAudit.length,
        contactRows:contactAudit.length,backupRows:newAudit.filter(row=>row.action==="backup").length,
        transferRows:newAudit.filter(row=>row.action==="transfer").length};
      if(activeStaff){
        // The actual background ETB sync must process every moved incident
        // exactly once. No explicit sync call here: wait for the durable worker.
        expect(movedIncidents.size,"Ausgeführte ETB-relevante Statuswechsel").toBeGreaterThan(0);
        let stored;
        const relevant=rows=>rows.filter(row=>row.source_rule==="incident.status"&&movedIncidents.has(row.incident_id));
        await expect.poll(async()=>{
          stored=await etbSql();
          return relevant(stored).length;
        },{timeout:30000}).toBe(movedIncidents.size);
        result.integrityErrors.push(...compareRows("ETB: Statuswechsel je Einsatz",
          [...movedIncidents.keys()].map(id=>[id,"auto","automatic",true]),
          relevant(stored).map(row=>[row.incident_id,row.source_mode,row.candidate_status,row.nr===row.candidate_nr])));
        // Background-generated rows must not replace or modify prior entries.
        result.integrityErrors.push(...checkUnchangedPrefix("SQL-Einsatztagebuch",etbBefore,stored));
        expect(stored.map(row=>row.nr)).toEqual(stored.map((_,i)=>i+1));
        const csv=await download("etb","Einsatztagebuch.csv");
        // Concurrent automation may append further events during the export;
        // after the last relevant incident the remaining worker pass may finish.
        // Compare all CSV cells with a fresh SQL snapshot, not just row counts.
        const current=await etbSql();
        expect(csv.length,"ETB-Export enthält alle bis zur SQL-Prüfung bestätigten Zeilen").toBeGreaterThanOrEqual(stored.length);
        result.integrityErrors.push(...compareRows("SQL ↔ CSV Einsatztagebuch",
          etbRows(current.slice(0,csv.length)),csv));
        result.journals.etb={before:etbBefore.length,after:current.length,exported:csv.length,
          expectedStatusEvents:movedIncidents.size,actualStatusEvents:relevant(current).length};
      }
    } catch (error) {
      result.integrityErrors.push("Journalprüfung fehlgeschlagen");
    }
    result.finalRecords = after.length;
    result.createdRecords = createdIds.size;
    result.finalizedRecords = finalizedNrs.size;
    for(const [role,stats] of Object.entries(result.websocket)){
      if(!stats.opened||!stats.changes)result.errors.push("Websocket: keine Protokollaktualisierung für "+role);
    }
    const initial=result.sampledSql[0],final=result.sampledSql.at(-1);
    if(initial&&final){
      const baseline = new Map(initialFingerprints.map(row => [row.datname + ":" + row.queryid, row]));
      result.sqlFingerprints = finalFingerprints.flatMap(row => {
        const prior = baseline.get(row.datname + ":" + row.queryid);
        const calls = row.calls - (prior?.calls || 0);
        const elapsed = row.total_exec_ms - (prior?.total_exec_ms || 0);
        return calls > 0 && elapsed >= 0 ? [{database: row.datname, queryId: row.queryid, calls,
          rows: row.rows - (prior?.rows || 0), totalExecMs: elapsed, meanExecMs: elapsed / calls}] : [];
      });
      result.databaseDelta = final.database.flatMap(db => {
        const previous = initial.database.find(row => row.datname === db.datname);
        if (!previous || previous.stats_reset !== db.stats_reset) return [];
        const counters = ["xact_commit", "xact_rollback", "deadlocks", "blks_hit", "blks_read", "temp_files", "temp_bytes",
          "blk_read_time", "blk_write_time", "tup_inserted", "tup_updated", "tup_deleted", "bytes"];
        const delta = Object.fromEntries(counters.map(key => [key, Number(db[key]) - Number(previous[key])]));
        return [{datname: db.datname, ...delta, cacheHitRate: delta.blks_hit + delta.blks_read > 0
          ? delta.blks_hit / (delta.blks_hit + delta.blks_read) : null}];
      });
      for(const db of final.database){
        const previous=initial.database.find(x=>x.datname===db.datname);
        if(previous&&Number(db.deadlocks)>Number(previous.deadlocks))result.errors.push("PostgreSQL deadlock: "+db.datname);
      }
    }
    save();
    result.serviceSqlErrors = serviceSqlErrors(target, started, end);
    if (result.serviceSqlErrors.serializationLogMatches)
      result.errors.push({operation: "PostgreSQL Serialization Error", kind: "sql", count: result.serviceSqlErrors.serializationLogMatches});
    result.budgets = {concurrentPostP95Ms: 1500, postP95Ms: 500, getP95Ms: 400, pollP95Ms: 800, minimumActions: Math.floor(planned * 0.8)};
    stage = "Performance- und Integritätsgrenzwerte";
    expect(result.integrityErrors, "Datenverlust, Journalfehler, doppelte IDs oder Protokollnummern").toEqual([]);
    expect(result.errors, "HTTP-Fehler unter realistischer Last").toEqual([]);
    expect(result.actionsCompleted, "Mindestens 80 % des geplanten Profils erreicht").toBeGreaterThanOrEqual(Math.floor(planned * 0.8));
    // Soft assertions: a POST violation must not hide the GET/Polling result.
    expect.soft(postLat.length, "POST-Anlagen gemessen").toBeGreaterThan(0);
    expect.soft(getLat.length, "GET-Meldungsabrufe gemessen").toBeGreaterThan(0);
    if (postLat.length) expect.soft(p95(postLat), "POST Anlage P95 < 500 ms").toBeLessThan(500);
    if (getLat.length) expect.soft(p95(getLat), "GET P95 < 400 ms").toBeLessThan(400);
    if (pollLat.length) expect.soft(p95(pollLat), "Polling P95 < 800 ms").toBeLessThan(800);
  } catch (error) {
    result.errors.push(safeError(error, stage));
    // Controlled preflight errors have a fixed message; network and test
    // assertions may contain bodies, identities or URLs and stay internal.
    if (error instanceof TargetError || /^(Externe Backup-Konfiguration fehlt|Vorhandene Einsatzstellen)/.test(error.message))
      result.reason = error.message;
    throw Error(stage + " fehlgeschlagen");
  } finally {
    polling = false;
    measuring = false;
    if (ticker) clearInterval(ticker);
    if (started && !result.actualDurationSeconds) result.actualDurationSeconds = Math.floor((Date.now() - started) / 1000);
    save();
    await Promise.allSettled([...contexts, ...viewers.map(viewer => viewer.api)].map(async api => {
      await (await api.post("/api/user/logout", {timeout: 3000})).dispose();
    }));
    await Promise.allSettled(contexts.map(api => api.dispose()));
    await browser?.close();
    await sqlSampling;
    save();
  }
});
