import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import {resumeStabStart,readPendingStabStart} from "../utils/stabStartTransition.mjs";
import {ensureCreateRowInCsv,parseCsvRecords} from "../utils/protocolCsv.mjs";
import {createEtbService} from "../utils/einsatztagebuch.mjs";
import {captureBusinessContext} from "../utils/geschaeftsbuch.mjs";
import {readDatabaseBootstrap} from "../db/registry.mjs";
import {withScenarioLifecycleLock} from "../utils/scenarioLifecycle.mjs";

async function fixture(fn) {
  const dataDir=await fs.mkdtemp(path.join(os.tmpdir(),"einfo-stab-start-"));
  try { await fn(dataDir); } finally { await fs.rm(dataDir,{recursive:true,force:true}); }
}

test("DB-Fehler nach Reset: Neustart setzt ursprüngliches Szenario ohne erneuten Reset oder CSV-Duplikat fort",()=>fixture(async dataDir=>{
  let resets=0,creates=0,offline=false,failInsert=true;
  const rows=[];
  const db={query:async(sql,args=[])=>{
    if(sql.includes("lifecycle_key=$2"))return {rows:rows.filter(r=>r.scenario_id===args[0]&&r.lifecycle_key===args[1])};
    if(sql.includes("COALESCE(MAX(nr)"))return {rows:[{nr:rows.length+1}]};
    if(sql.includes("INSERT INTO public.einfo_etb")){
      if(failInsert)throw Error("Verbindung nach Preflight verloren");
      const [id,scenario_id,nr,information,,,,,,request_id,requestPayload,lifecycle_key,sender,event_time]=args;
      const row={id,scenario_id,nr,information,request_id,lifecycle_key,sender,event_time,request_payload:JSON.parse(requestPayload)};rows.push(row);return {rows:[row]};
    }
    return {rows:[]};
  }};
  const service=()=>createEtbService({dataDir,withClient:async fn=>{if(offline)throw Error("DB offline");return fn(db);}});
  const configFile=path.join(dataDir,"scenario_config.json"), csv=path.join(dataDir,"protocol.csv");
  const run=()=>withScenarioLifecycleLock(dataDir,()=>resumeStabStart({
    dataDir,create:()=>{
      creates++;
      const record={id:"system-1",nr:0,information:"Stabsstart"};
      return {config:{scenarioId:"scenario_"+Date.now(),einsatztitel:"Sturm"},actor:{id:"chief",displayName:"LtStb"},
        payload:{...record,history:[{action:"create",ts:Date.now(),by:"LtStb",after:record}]}};
    },
    preflight:()=>service().preflight(),
    reset:async()=>{resets++;await fs.rm(csv,{force:true});await fs.rm(configFile,{force:true});},
    configure:config=>fs.writeFile(configFile,JSON.stringify(config)),
    verify:async id=>assert.equal((await captureBusinessContext(dataDir)).scenarioId,id),
    log:payload=>ensureCreateRowInCsv(payload,csv),
    activate:async(actor,startedAt)=>service().recordLifecycleLocked("start",actor,await captureBusinessContext(dataDir),startedAt)
  }));
  await assert.rejects(run(),err=>err.pendingStart&&/noch nicht abgeschlossen/.test(err.message));
  const pending=await readPendingStabStart(dataDir);
  assert.equal(pending.phase,"logged");
  assert.equal(resets,1);
  assert.equal((await service().sync()).status,"start-pending");
  const csvBefore=await fs.readFile(csv,"utf8");
  offline=true;
  await assert.rejects(run(),/DB offline/);
  offline=false;failInsert=false;
  assert.equal(await run(),pending.config.scenarioId);
  assert.equal(await readPendingStabStart(dataDir),null);
  assert.equal(resets,1);assert.equal(creates,1);assert.equal(rows.length,1);
  assert.equal(rows[0].event_time,pending.startedAt);
  assert.equal(rows[0].request_payload.lifecycleStartedAt,pending.startedAt);
  assert.equal(await fs.readFile(csv,"utf8"),csvBefore);
  assert.equal(parseCsvRecords(csvBefore).length,2);
}));

test("Preflight-Fehler verändert keine Daten und erzeugt keinen Reset-Marker",()=>fixture(async dataDir=>{
  await assert.rejects(resumeStabStart({dataDir,preflight:async()=>{throw Error("DB offline");},
    create:()=>assert.fail("create"),reset:()=>assert.fail("reset")}),/DB offline/);
  assert.equal(await readPendingStabStart(dataDir),null);
}));

test("Unterbrochenes Initialsetup wird nicht automatisch wiederholt",()=>fixture(async dataDir=>{
  let resets=0;
  const args={dataDir,preflight:async()=>{},create:()=>({config:{scenarioId:"scenario_1"},actor:{id:"chief"},payload:{id:"row"}}),
    reset:async()=>{resets++;throw Error("Reset unterbrochen");}};
  await assert.rejects(resumeStabStart(args),/Kein automatisches/);
  await assert.rejects(resumeStabStart(args),/administrative Prüfung/);
  assert.equal(resets,1);
  assert.equal((await readPendingStabStart(dataDir)).phase,"resetting");
}));


test("Fehlender Installer-Bootstrap wie im Einsatzpanel: 503 ohne Reset oder Marker",()=>fixture(async dataDir=>{
  const original=path.join(dataDir,"protocol.json");
  await fs.writeFile(original,"[{}]");
  await assert.rejects(resumeStabStart({
    dataDir,preflight:async()=>{readDatabaseBootstrap({});},
    create:()=>assert.fail("create"),reset:()=>assert.fail("reset"),
  }),{code:"EINFO_DATABASE_UNAVAILABLE",status:503});
  assert.equal(await fs.readFile(original,"utf8"),"[{}]");
  assert.equal(await readPendingStabStart(dataDir),null);
}));
