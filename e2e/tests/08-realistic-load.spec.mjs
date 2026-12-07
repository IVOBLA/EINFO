// Rollenbasierte Nachtlast auf einem frischen, isolierten EINFO-Testserver.
// Nicht gegen ein produktives oder externes System ausführen.
import {isIsolatedSqlEnvironment} from "../support/isolated-load-environment.mjs";
import { test, expect, request } from "@playwright/test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {createHash} from "node:crypto";
import { execFileSync } from "node:child_process";
import pg from "pg";
import { performance } from "node:perf_hooks";
import { BASE_URL, asRole, createProtocolApi, listProtocols, percentile, sleep, uniq,operationalOptions,protocolOptions,taskOptions,cardOptions } from "../support/helpers.mjs";
import { user } from "../support/credentials.mjs";
import { validateJournalCsv, PROTOCOL_COLUMNS, protocolRows, compareRows, checkUnchangedPrefix, withoutTimestamp, taskRow, verifyBusinessCsv, etbRows } from "../support/journal-integrity.mjs";

const ENABLED = Boolean(process.env.E2E_REALISTIC_MODE);
const backupMode=process.env.E2E_BACKUP_LOAD_MODE||null;
const backupContext=process.env.E2E_BACKUP_LOAD_CONTEXT||"active";
const MODE = process.env.E2E_REALISTIC_MODE || "normal";
const PROFILES = {
  normal: { seconds: 300, records: 150, rate: 23, clients: 10, browsers: 4 },
  large: { seconds: 600, records: 500, rate: 45, clients: 20, browsers: 8 },
  endurance: { seconds: 18000, records: 250, rate: 23, clients: 10, browsers: 4 },
};
if (!PROFILES[MODE]) throw new Error("Unbekanntes E2E_REALISTIC_MODE: " + MODE);
const profile = PROFILES[MODE];
const seconds = Number(process.env.E2E_REALISTIC_DURATION_SEC || profile.seconds);
const clients = Number(process.env.E2E_PERF_CLIENTS || profile.clients);
const rate = Number(process.env.E2E_REALISTIC_RATE_PER_MIN || profile.rate);
const records = Number(process.env.E2E_PERF_N || profile.records);
if (ENABLED && (!isIsolatedSqlEnvironment()||process.env.E2E_CORE_SQL!=="1"||process.env.E2E_CI_CONTACTS_DB!=="1"||process.env.E2E_PERF_FIXTURE !== "1" || process.env.E2E_NO_SERVER === "1" ||
    process.env.E2E_BASE_URL || process.env.E2E_DATA_DIR || process.env.E2E_REUSE === "1")) {
  throw new Error("Realistische Lasttests nur mit E2E_PERF_FIXTURE=1 und lokalem, neuem Testserver!");
}
if (!(seconds >= 15 && seconds <= 18000) || !(rate > 0 && rate <= 120) ||
    !(clients >= 10 && clients <= 50)) throw new Error("Ungültiges Lastprofil (mindestens 10 Rollen-Sitzungen)");

const roleOrder = ["MS", "MS", "MS", "S1", "S2", "S3", "S4", "S5", "S6", "LTSTB"];
const taskRoles = ["S1", "S2", "S3", "S4", "S5"];
const p95 = (values) => values.length ? Math.round(percentile(values, 95)) : null;
const reportFile = "realistic-report.json";
const save = (data) => fs.writeFileSync(reportFile, JSON.stringify(data, null, 2));
const route = (role) => "/api/aufgaben?role=" + encodeURIComponent(role);
const isOk = async (response, label) => {
  if (response.ok()) return response;
  throw new Error(label + ": HTTP " + response.status() + " " + (await response.text()).slice(0, 160));
};
const now = () => performance.now();

test("Rollenbasierter " + MODE + "-Lasttest @realistic", async ({ browser }) => {
  test.skip(!ENABLED, "Nachtlasttest nur mit E2E_REALISTIC_MODE=normal|large|endurance");
  test.setTimeout((seconds + 1800) * 1000);
  let started = 0;
  let end = 0;
  const planned = Math.floor(seconds * rate / 60);
  const result = {
    mode: MODE, backupMode, backupContext, durationSeconds: seconds, requestedClients: clients,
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
  const expectedProtocolActions = [], expectedTasks = new Map(taskRoles.map(role => [role, []]));
  const expectedContacts = [];
  const originalIncidents=new Map(), movedIncidents=new Map(), pendingIncidentMoves=[];
  const activeStaff=Boolean(backupMode&&backupContext==="active");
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
      blks_hit, blks_read, temp_bytes, blk_read_time, blk_write_time
      FROM pg_stat_database WHERE datname IN ('einfo_core','einfo_config','einfo_geo')
      ORDER BY datname`)).rows;
    const activity=(await coreDb.query(`SELECT datname,
      count(*) FILTER (WHERE wait_event_type='Lock')::int AS lock_waiters,
      count(*) FILTER (WHERE state='active')::int AS active,
      COALESCE(max(EXTRACT(EPOCH FROM clock_timestamp()-query_start)*1000)
        FILTER (WHERE wait_event_type='Lock'),0)::float AS longest_lock_wait_ms
      FROM pg_stat_activity WHERE datname IN ('einfo_core','einfo_config','einfo_geo')
      AND pid<>pg_backend_pid() GROUP BY datname ORDER BY datname`)).rows;
    const queries=(await coreDb.query(`SELECT d.datname,r.rolname,count(*)::int AS fingerprints,
      sum(s.calls)::float AS calls,sum(s.total_exec_time)::float AS total_exec_ms,
      max(s.max_exec_time)::float AS max_exec_ms
      FROM pg_stat_statements s JOIN pg_database d ON d.oid=s.dbid
      JOIN pg_roles r ON r.oid=s.userid
      WHERE d.datname IN ('einfo_core','einfo_config','einfo_geo') AND r.rolname<>'einfo_ci'
      GROUP BY d.datname,r.rolname ORDER BY d.datname,r.rolname`)).rows;
    // Fingerprints (normalized query ID, never parameter values) let us spot
    // repeated queries and compare call growth across the two profile sizes.
    const fingerprints=(await coreDb.query(`SELECT d.datname,r.rolname,s.queryid::text AS queryid,
      s.calls::float AS calls,s.rows::float AS rows,s.total_exec_time::float AS total_exec_ms,
      left(s.query,160) AS shape
      FROM pg_stat_statements s JOIN pg_database d ON d.oid=s.dbid
      JOIN pg_roles r ON r.oid=s.userid
      WHERE d.datname IN ('einfo_core','einfo_config','einfo_geo') AND r.rolname<>'einfo_ci'
      ORDER BY s.calls DESC LIMIT 50`)).rows;
    if(!result.sampledSql.length)result.initialSqlFingerprints=fingerprints;
    result.finalSqlFingerprints=fingerprints;
    result.sampledSql.push({at:new Date().toISOString(),database,activity,queries});
  };
  const scheduleSqlSample=()=>{
    sqlSampling=sqlSampling.then(queryMetrics).catch(error=>{
      result.errors.push("SQL-Messung: "+error.message);
    });
    return sqlSampling;
  };

  function tick() {
    const freeMiB = Math.round(os.freemem() / (1024 * 1024));
    const serverProcesses=execFileSync("ps",["-eo","rss=,args="],{encoding:"utf8"})
      .split("\n").filter(line=>/node(?:\s|[^ ]*\/node\s).*esas-e2e-[^/]+\/server\/server\.js/.test(line));
    const serverRssMiB=serverProcesses.reduce((sum,line)=>sum+Number(line.trim().split(/\s+/)[0])/1024,0);
    result.sampledHost.push({ at: new Date().toISOString(), freeMiB, load1m: os.loadavg()[0],serverRssMiB, testRssMiB:process.memoryUsage().rss/1048576 });
    result.hostMinFreeMiB = Math.min(result.hostMinFreeMiB ?? freeMiB, freeMiB);
    result.getP95Ms = p95(getLat);
    result.postP95Ms = p95(postLat);
    result.pollP95Ms = p95(pollLat);
    result.latencyByOperation=Object.fromEntries([...byOperation].map(([name,values])=>[name,{count:values.length,p50:Math.round(percentile(values,50)),p95:p95(values),p99:Math.round(percentile(values,99))}]));
    save(result);
  }
  async function createTask(role) {
    const api = sessions.find((session) => session.role === role).api;
    const title = uniq("Last-Aufgabe");
    const response = await isOk(await api.post(route(role), await operationalOptions(api,{ title, desc: "Isolierter Nachtlasttest", type: "Auftrag", status: "Neu" })), "Aufgabe anlegen " + role);
    const item = (await response.json()).item;
    await response.dispose();
    if (!item?.id) throw new Error("Aufgabe ohne ID angelegt");
    if (item.title !== title || item.desc !== "Isolierter Nachtlasttest" || item.status !== "Neu" || item.type !== "Auftrag")
      throw new Error("Aufgabe mit falschem Inhalt angelegt: " + item.id);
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
      const information = uniq("EINFO-Nachtlast") + ' – "Änderung"; Journal';
      const entry = await createProtocolApi(ms, { information });
      postLat.push(now() - t0);
      if (!entry.ok || !entry.id || !Number.isInteger(Number(entry.nr))) {
        throw new Error("Protokollanlage fehlgeschlagen: " + entry.status + " " + entry.error);
      }
      createdIds.add(entry.id);
      expectedProtocolActions.push({ id: entry.id, nr: Number(entry.nr), action: "create", information });
      pendingFinalize.push(Number(entry.nr));
    } else if (slot < 34) {
      name = "protocol_finalize_MS";
      if (!pendingFinalize.length) return await operateRead(general, "protocol_read_fallback");
      const nr = pendingFinalize.shift();
      await (await isOk(await ms.post("/api/protocol/" + nr + "/finalize", await protocolOptions(ms,nr,{manualLtStbConfirm:true})), "Protokoll finalisieren " + nr)).dispose();
      finalizedNrs.add(nr);
      const original = originalByNr.get(nr);
      if (original?.uebermittlungsart?.aus && original.ergehtAnText && !original.otherRecipientConfirmation?.confirmed)
        expectedProtocolActions.push({ nr, action: "ms_manual_ltstb_confirm" });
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
      if (!printed.file) throw new Error("PDF-Dateiname fehlt");
      expectedProtocolActions.push({ nr, action: "print" });
    } else if (slot < 62) {
      return await operateRead(general, "protocol_read");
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
    if(optional&&response.status()===404)return [];
    return validateJournalCsv(await(await isOk(response,"Journal "+name)).text(),name);
  };
  try {
    journalAdmin=await request.newContext({baseURL:BASE_URL});
    const journalUser=user("ADMIN");
    await isOk(await journalAdmin.post("/api/user/login",{data:{username:journalUser.username,password:journalUser.password}}),"Journal-Login");
    coreDb=new pg.Client({host:"127.0.0.1",port:5432,database:"einfo_core",user:"einfo_ci",password:"einfo_ci_only"});
    await coreDb.connect();
    configDb=new pg.Client({host:"127.0.0.1",port:5432,database:"einfo_config",user:"einfo_ci",password:"einfo_ci_only"});
    await configDb.connect();
    const browsedRoles=["MS","S1","S2","S3","S4","S5","S6","LTSTB"].slice(0,result.browserClients);
    const remainingBrowserRoles=new Set(browsedRoles);
    // A browser's APIRequestContext uses the same cookies/session as its page.
    // Count it once, rather than adding browser clients to the configured
    // number of API clients. Administrative observation/backup is reported separately.
    for(let i=0;i<clients;i++){
      const role=roleOrder[i%roleOrder.length];
      if(remainingBrowserRoles.delete(role)){
        const viewer=await asRole(browser,role);
        viewers.push(viewer);
        sessions.push({role,api:viewer.api,kind:"browser"});
      }else{
        const account=user(role),api=await request.newContext({baseURL:BASE_URL});
        sessions.push({role,api,kind:"api"});
        const login=await isOk(await api.post("/api/user/login",{
          data:{username:account.username,password:account.password}
        }),"Login "+role);
        await login.dispose();
      }
    }
    expect(sessions.length,"Konfigurierte Anzahl Stabsarbeitsplätze").toBe(clients);
    expect(viewers.length,"Browser-Arbeitsplätze innerhalb der Clientanzahl").toBe(result.browserClients);
    result.actualClients=sessions.length;
    result.apiOnlyClients=sessions.filter(s=>s.kind==="api").length;
    result.controlClients=backupMode?2:1;
    result.clientsByRole=Object.fromEntries([...new Set(roleOrder)].map(role=>[role,sessions.filter(s=>s.role===role).length]));
    const before = await listProtocols(sessions[0].api);
    expect(before.length, "Isolierter Startbestand").toBeGreaterThanOrEqual(records);
    for (const entry of before) {
      originalIds.add(entry.id);
      originalByNr.set(Number(entry.nr), entry);
      if (entry.DuMeBest !== true) pendingFinalize.push(Number(entry.nr));
    }
    const boardStart=await isOk(await sessions.find(s=>s.role==="S2").api.get("/api/board"),"Einsatz-Ausgangsbestand");
    scenarioId=JSON.parse(boardStart.headers()["x-einfo-operational-scope"]).id;
    const board=(await boardStart.json()).columns;
    await boardStart.dispose();
    for(const [columnId,column] of Object.entries(board))for(const card of column.items||[]){
      if(!card.content?.startsWith("SQL-Lasttest-Einsatz "))continue;
      originalIncidents.set(card.id,columnId);
      if(columnId==="neu")pendingIncidentMoves.push(card.id);
    }
    expect(originalIncidents.size,"Reale SQL-Einsätze im Ausgangsbestand").toBe(records);
    result.initialIncidents=originalIncidents.size;
    for(const viewer of viewers){
      const stats=result.websocket[viewer.key]={opened:0,closed:0,changes:0,lastChange:null};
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
    started = Date.now();
    end = started + seconds * 1000;
    if(backupMode){
      backupAdmin=await request.newContext({baseURL:BASE_URL});
      const u=user("ADMIN");await isOk(await backupAdmin.post("/api/user/login",{data:{username:u.username,password:u.password}}),"Backup-Admin");
      const base="/api/admin/backup/database";
      const listJobs=async()=>{
        const response=await isOk(await backupAdmin.get(base+"/jobs"),"Backup-Aufträge");
        const jobs=(await response.json()).jobs;await response.dispose();return jobs;
      };
      const jobs=await listJobs();
      // Exactly one genuine baseline dump; no deferred Core jobs are permitted.
      expect(jobs).toHaveLength(1);
      expect(jobs[0].status).toBe("completed");
      expect(jobs[0].journals?.status).toBe("completed");
      result.baselineJobs=jobs.length;
      result.backupProbes=[];
      const destinations=["internal","external"].filter(dest=>backupMode===dest||backupMode==="both");
      if(backupContext==="active"){
        // Test the automatic 1-minute schedule without manual probes competing
        // for its exclusive reservation. Config keeps its existing staff policy.
        const schedule={};
        for(const target of ["core","config","system"])for(const dest of ["internal","external"])schedule[target+":"+dest]={
          enabled:target!=="system"&&destinations.includes(dest),normalMinutes:1,activeMinutes:1,keep:5,at:"00:00"};
        const saved=await isOk(await backupAdmin.put(base+"/schedules",{data:schedule}),"Backup-Zeitplan");
        await saved.dispose();
      }
      backupProbe=(async()=>{
        if(backupContext==="idle"){
          // No active staff lifecycle; ordinary HTTP traffic continues while
          // genuine pg_dump / encrypted localhost SSH runs at production priority.
          // The scheduler is disabled here; manual Core jobs must complete.
          let latest=jobs[0];
          while(polling&&Date.now()<end){
            try{
              if(["internal","both"].includes(backupMode)){
                const at=Date.now(),r=await backupAdmin.post(base+"/jobs",{data:{target:"core"}});
                const job=(await (await isOk(r,"SQL-Sicherung")).json()).job;await r.dispose();
                let done;
                await expect.poll(async()=>{
                  done=(await listJobs()).find(j=>j.id===job.id);
                  return !!done&&done.status!=="running";
                },{timeout:120000}).toBe(true);
                expect(done.status,"Operative interne Sicherung").toBe("completed");
                expect(done.journals?.status,"Operative Journale").toBe("completed");
                result.backupProbes.push({type:"internal",status:done.status,id:job.id,at,completedAt:Date.now(),bytes:done.manifest?.bytes});
                latest=done;
              }
              if(["external","both"].includes(backupMode)&&polling&&Date.now()<end){
                const at=Date.now(),r=await backupAdmin.post(base+"/jobs/"+latest.id+"/external");
                expect(r.status(),"Operative externe Sicherung").toBe(202);await r.dispose();
                let done;
                await expect.poll(async()=>{
                  done=(await listJobs()).find(j=>j.id===latest.id)?.external?.status;
                  return !!done&&done!=="running";
                },{timeout:120000}).toBe(true);
                expect(done,"Operative externe Sicherung").toBe("completed");
                result.backupProbes.push({type:"external",status:done,id:latest.id,at,completedAt:Date.now()});
              }
            }catch(e){result.errors.push("Echte Backup-Prüfung: "+e.message);result.actionsFailed++;}
            for(let i=0;i<30&&polling&&Date.now()<end;i++)await sleep(1000);
          }
          return;
        }
        // Automatic jobs must finish during the same measurement window.
        // Observe schedule state throughout the load phase, without starting
        // a competing manual dump or transfer.
        const seen=new Set();
        while(polling&&Date.now()<end){
          try{
            const response=await isOk(await backupAdmin.get(base+"/schedules"),"Backup-Zeitplan");
            const schedule=await response.json();await response.dispose();
            result.scheduleState=schedule.state;
            for(const dest of destinations){
              const state=schedule.state["core:"+dest];
              if(!state)continue;
              expect(["running","completed"],"Operative Sicherung "+dest+" darf nicht verschoben werden").toContain(state.status);
              const success=state.lastSuccess;
              if(success&&!seen.has(dest+":"+success.jobId)){
                seen.add(dest+":"+success.jobId);
                result.backupProbes.push({type:dest,status:"completed",id:success.jobId,
                  at:Date.parse(success.dataAt),completedAt:Date.parse(success.at)});
              }
            }
          }catch(e){result.errors.push("Backup-Zeitplan: "+e.message);result.actionsFailed++;}
          await sleep(3000);
        }
      })();
    }
    ticker = setInterval(()=>{tick();void scheduleSqlSample();}, 60000);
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
          if (result.errors.length < 50) result.errors.push("Polling " + session.role + ": " + error.message);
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
      try {
        await operate(i);
        result.actionsCompleted++;
      } catch (error) {
        result.actionsFailed++;
        if (result.errors.length < 50) result.errors.push("Aktion " + i + ": " + error.message);
      }
      // Kein Catch-up-Burst bei langsamer Anwendung.
      nextAt = Math.max(nextAt + 60000 / rate, Date.now());
    }
    // Die letzte geplante Aktion kann vor der Sollzeit fertig sein. Polling
    // und Backup-Probes müssen bis zum tatsächlichen Ende aktiv bleiben.
    while(Date.now()<end)await sleep(Math.min(1000,end-Date.now()));
    result.actualDurationSeconds=Math.floor((Date.now()-started)/1000);
    expect(result.actualDurationSeconds,"Vollständige Lastdauer ohne Nachprüfungen").toBeGreaterThanOrEqual(seconds);
    polling = false;
    if(ticker){clearInterval(ticker);ticker=null;}
    await Promise.all(pollingJobs);await backupProbe;
    // SQL-/RSS-Endwerte vor den umfangreichen Journal- und Integritätsabfragen.
    await scheduleSqlSample();
    tick();
    function verifyExternalBackup(kind,id){
      const remote=path.join(process.env.EINFO_TRANSFER_TEST_DIR,"remote");
      const name="einfo-"+kind+"-core-"+id;
      const manifest=JSON.parse(fs.readFileSync(path.join(remote,name+".json"),"utf8"));
      for(const [suffix,metadata] of [[".dump.gpg",manifest],[".journals.tar.gpg",manifest.journals]]){
        const encrypted=fs.readFileSync(path.join(remote,name+suffix));
        expect(encrypted.length,"Externe Sicherung "+suffix).toBe(metadata.bytes);
        expect(createHash("sha256").update(encrypted).digest("hex")).toBe(metadata.sha256);
      }
      expect(manifest.journals.files.map(file=>file.name).sort()).toEqual(
        ["Einsatztagebuch.csv","Einsatztagebuch.xlsx","Geschaeftsbuch.csv","Geschaeftsbuch.xlsx"].sort());
    }
    if(backupAdmin){
      const base="/api/admin/backup/database";
      const jobs=(await (await isOk(await backupAdmin.get(base+"/jobs"),"Endbestand")).json()).jobs;
      if(backupContext==="idle"){
        for(const type of ["internal","external"])if(backupMode===type||backupMode==="both"){
          const completed=result.backupProbes.filter(x=>x.type===type&&x.status==="completed"&&x.at>=started&&x.completedAt<=end);
          expect(completed.length,"Echte "+type+" Sicherung innerhalb der Lastphase").toBeGreaterThan(0);
          if(type==="internal")expect(completed.every(x=>x.bytes>0)).toBe(true);
          else{
            const latest=completed.at(-1);
            verifyExternalBackup("manual",latest.id);
          }
        }
        if(backupMode==="baseline")expect(jobs).toHaveLength(result.baselineJobs);
      }else{
        // Aktive Stabsarbeit: Core wird während der Lastphase real gesichert,
        // Config bleibt bis zum ruhigen Stab zurückgestellt.
        const schedule=await (await isOk(await backupAdmin.get(base+"/schedules"),"End-Zeitplan")).json();
        result.scheduleState=schedule.state;
        for(const dest of ["internal","external"])if(backupMode===dest||backupMode==="both"){
          expect(schedule.state["config:"+dest]?.status,"Config "+dest+" im Stabsbetrieb").toBe("deferred");
          const state=schedule.state["core:"+dest];
          expect(["running","completed"],"Core "+dest+" darf nicht verschoben werden").toContain(state?.status);
          // A following scheduled job can finish during the teardown. Only
          // receipts from the actual load window qualify, not that later job.
          const success=state?.lastSuccess;
          const receipts=[...result.backupProbes.filter(probe=>probe.type===dest),
            ...(success?[{type:dest,id:success.jobId,at:Date.parse(success.dataAt),completedAt:Date.parse(success.at)}]:[])];
          const completed=receipts.filter(probe=>probe.at>=started&&probe.completedAt<=end)
            .sort((a,b)=>b.completedAt-a.completedAt);
          expect(completed.length,"Core "+dest+" innerhalb der Lastphase mit aktuellem Datenstand gesichert").toBeGreaterThan(0);
          if(dest==="external")verifyExternalBackup("scheduled-external",completed[0].id);
        }
        const coreJobs=jobs.filter(j=>j.target==="core"&&Date.parse(j.startedAt)>=started);
        if(backupMode==="baseline")expect(jobs).toHaveLength(result.baselineJobs);
        else expect(coreJobs.filter(j=>j.status==="completed").length,"Core-Sicherungen während aktiver Stabsarbeit").toBeGreaterThan(0);
        expect(coreJobs.filter(j=>!["completed","running"].includes(j.status)).map(j=>j.status+": "+(j.reason||"")),"keine verschobenen/fehlgeschlagenen Core-Sicherungen").toEqual([]);
        for(const j of coreJobs.filter(j=>j.status==="completed")){
          expect(j.manifest?.bytes,"Core-Dump "+j.id).toBeGreaterThan(0);
          expect(j.journals?.status,"Journale zu "+j.id).toBe("completed");
        }
        if(["internal","both"].includes(backupMode)){
          const last=coreJobs.find(j=>j.status==="completed");
          for(const name of ["Einsatztagebuch.csv","Einsatztagebuch.xlsx","Geschaeftsbuch.csv","Geschaeftsbuch.xlsx"]){
            const file=await isOk(await backupAdmin.get(base+"/jobs/"+last.id+"/journals/"+name),"Journal "+name);
            const bytes=await file.body();await file.dispose();
            if(name.endsWith(".xlsx"))expect(bytes.subarray(0,2).toString("latin1"),name).toBe("PK");
            else expect(bytes.toString("utf8").split(/\r?\n/)[0].length,name).toBeGreaterThan(0);
          }
        }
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
      JOIN public.scenario_state s ON s.scenario_id=i.scenario_id WHERE i.id=ANY($1::uuid[])`,[[...originalIncidents.keys()]])).rows;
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
        FROM public.protocol_entries p JOIN public.scenario_state s ON s.scenario_id=p.scenario_id
        ORDER BY p.gz`)).rows;
      result.integrityErrors.push(...compareRows("SQL ↔ HTTP-Meldungen",
        persisted.map(p=>[p.id,Number(p.gz),Number(p.revision),p.content,!!p.completed_at]),
        after.map(p=>[p.id,Number(p.nr),p.revision,p.information,p.DuMeBest===true])));
      const storedHistory=(await coreDb.query(`SELECT h.entry_id,h.action,h.actor_label,h.snapshot->>'content' AS content
        FROM public.protocol_history h JOIN public.protocol_entries p ON p.id=h.entry_id
        JOIN public.scenario_state s ON s.scenario_id=p.scenario_id
        UNION ALL
        SELECT h.entry_id,CASE h.print_mode WHEN 'single' THEN 'print_single_non_ms' WHEN 'auto' THEN 'auto_print' WHEN 'line' THEN 'line_print' ELSE 'print' END,COALESCE(h.actor_label,h.actor_id),v.snapshot->>'content'
        FROM public.protocol_print_history h JOIN public.protocol_history v ON v.entry_id=h.entry_id AND v.revision=h.printed_revision
        JOIN public.protocol_entries p ON p.id=h.entry_id JOIN public.scenario_state s ON s.scenario_id=p.scenario_id
        WHERE h.success`)).rows;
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
        const name = "Aufg_log_" + role + ".csv";
        const prior=tasksBefore.get(role),rows=await download(name,name,true);
        result.integrityErrors.push(...checkUnchangedPrefix(name, prior, rows));
        result.integrityErrors.push(...compareRows(name, expectedTasks.get(role), withoutTimestamp(rows.slice(prior.length))));
        result.journals.tasks[role] = { expected: expectedTasks.get(role).length, actual: rows.length - prior.length };
      }
      const contactsAfter=await download("kontakte","contacts_audit.csv",true);
      result.integrityErrors.push(...checkUnchangedPrefix("contacts_audit.csv", contactsBefore, contactsAfter));
      result.integrityErrors.push(...compareRows("contacts_audit.csv", expectedContacts, withoutTimestamp(contactsAfter.slice(contactsBefore.length))));
      result.journals.contacts = { expected: expectedContacts.length, actual: contactsAfter.length - contactsBefore.length };
      // Independently read the Config SQL audit, not another HTTP projection.
      const auditAfter=await auditRows();
      const oldIds=new Set(auditBefore.map(row=>row.id));
      result.integrityErrors.push(...compareRows("Unverändertes technisches Audit-Journal",
        auditBefore.map(row=>[row]),auditAfter.filter(row=>oldIds.has(row.id)).map(row=>[row])));
      const newAudit=auditAfter.filter(row=>!oldIds.has(row.id));
      const contactAudit=newAudit.filter(row=>row.action.startsWith("contact-journal."));
      result.integrityErrors.push(...compareRows("SQL-Audit ↔ erwartete Kontaktvorgänge",expectedContacts,
        contactAudit.map(row=>[row.metadata.user,row.metadata.roles,row.action.slice("contact-journal.".length),
          row.metadata.contact_id,row.metadata.result,row.metadata.detail])));
      if(backupMode&&backupContext==="idle"){
        for(const probe of result.backupProbes.filter(p=>p.type==="internal"&&p.id&&p.status==="completed")){
          const rows=newAudit.filter(row=>row.correlation_id===probe.id&&row.action==="backup");
          result.integrityErrors.push(...compareRows("SQL-Audit Sicherung "+probe.id,
            [["core","start"],["core","completed"]],rows.map(row=>[row.target_role,row.result])));
        }
        // External sends use independent correlation IDs (even when the same
        // dump is resent). Every completed delivery needs one start and end.
        const transfers=newAudit.filter(row=>row.action==="transfer"&&row.target_role==="core");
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
      result.integrityErrors.push("Journalprüfung: " + error.message);
    }
    result.finalRecords = after.length;
    result.createdRecords = createdIds.size;
    result.finalizedRecords = finalizedNrs.size;
    for(const [role,stats] of Object.entries(result.websocket)){
      if(!stats.opened||!stats.changes)result.errors.push("Websocket: keine Protokollaktualisierung für "+role);
    }
    const initial=result.sampledSql[0],final=result.sampledSql.at(-1);
    if(initial&&final){
      result.sqlDelta=final.queries.map(q=>{
        const previous=initial.queries.find(x=>x.datname===q.datname&&x.rolname===q.rolname);
        const calls=q.calls-(previous?.calls??0),elapsed=q.total_exec_ms-(previous?.total_exec_ms??0);
        return {...q,calls,total_exec_ms:elapsed,mean_exec_ms:calls>0?elapsed/calls:null};
      });
      for(const db of final.database){
        const previous=initial.database.find(x=>x.datname===db.datname);
        if(previous&&Number(db.deadlocks)>Number(previous.deadlocks))result.errors.push("PostgreSQL deadlock: "+db.datname);
      }
    }
    save(result);
    // Diagnostic summary in the job log: artifacts are not always accessible
    // (e.g. from review sessions). Slowest operations, host load, slowest SQL.
    tick();
    const ops=Object.entries(result.latencyByOperation||{}).sort((a,b)=>b[1].p95-a[1].p95).slice(0,15);
    console.log("[last] "+MODE+" GET/POST/Poll P95 ms: "+result.getP95Ms+" / "+result.postP95Ms+" / "+result.pollP95Ms+
      ", max load1m "+Math.max(0,...result.sampledHost.map(x=>x.load1m)).toFixed(2)+" bei "+os.availableParallelism()+" CPUs");
    for(const [name,v] of ops)console.log("[last] op "+name.padEnd(36)+" n="+String(v.count).padStart(5)+" p50="+v.p50+" p95="+v.p95+" p99="+v.p99);
    for(const q of (result.sqlDelta||[]).filter(q=>q.calls>0).sort((a,b)=>(b.mean_exec_ms??0)-(a.mean_exec_ms??0)).slice(0,8))
      console.log("[last] sql "+String(q.datname)+"/"+String(q.rolname)+" calls="+q.calls+" mean="+(q.mean_exec_ms??0).toFixed(2)+"ms total="+Math.round(q.total_exec_ms)+"ms");
    expect(result.integrityErrors, "Datenverlust, Journalfehler, doppelte IDs oder Protokollnummern").toEqual([]);
    expect(result.errors, "HTTP-Fehler unter realistischer Last").toEqual([]);
    expect(result.actionsCompleted, "Mindestens 80 % des geplanten Profils erreicht").toBeGreaterThanOrEqual(Math.floor(planned * 0.8));
    // Soft assertions: a POST violation must not hide the GET/Polling result.
    expect.soft(p95(postLat), "POST Anlage P95 < 500 ms").toBeLessThan(500);
    expect.soft(p95(getLat), "GET P95 < 400 ms").toBeLessThan(400);
    if (pollLat.length) expect.soft(p95(pollLat), "Polling P95 < 800 ms").toBeLessThan(800);
  } finally {
    polling = false;
    if (ticker) clearInterval(ticker);
    await sqlSampling;await backupProbe?.catch(()=>{});await backupAdmin?.dispose();await journalAdmin?.dispose();await coreDb?.end().catch(()=>{});await configDb?.end().catch(()=>{});
    save(result);
    // Bei Fehlern darf die Testbereinigung den eigentlichen Fehler nicht verdecken.
    await Promise.allSettled([...viewers.map(viewer=>viewer.close()),...sessions.filter(s=>s.kind==="api").map(async({api})=>{
      try{const response=await api.post("/api/user/logout");await response.dispose();}
      finally{await api.dispose();}
    })]);
  }
});

