import { technicalLog, technicalErrorFields } from "../utils/technicalLogger.mjs";
// server/routes/adminBackupRoutes.js
// Admin-API für Sicherung/Rücksicherung. Alle Routen nur für Rolle "Admin".
import express from "express";
import {createReadStream} from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {writeFileAtomic} from "../utils/atomicFile.mjs";
import {pipeline} from "node:stream/promises";
import { User_requireAdmin } from "../User_auth.mjs";
import {createDatabaseAudit} from "../services/databaseAudit.mjs";
import {createDatabasePackages} from "../services/databasePackages.mjs";
import {createDatabaseSchedules} from "../services/databaseSchedules.mjs";
import {createDatabaseExternal,inspectRemoteInventory,openRemoteArchive,remoteInventoryDeleteNames,runProtectedRemoteDelete} from "../services/databaseExternal.mjs";
import {readBackupStabStatus as readStabStatus} from "../services/backupPressure.mjs";
import {databaseStatus} from "../db/status.mjs";
import {availableRestoreTargets} from "../db/restoreTargets.mjs";
import {restoreDatabaseUpload,restoreSystemPackageUpload} from "../services/manualDatabaseBackup.js";
import { createDatabaseBackupJobs } from "../services/databaseBackupJobs.mjs";
import { createArchivePackages } from "../services/archivePackages.mjs";

export default function createAdminBackupRoutes({ service, databaseQuiesce, databaseJournal, dataDir, exportJournals = null, exportArchiveJournals = null }) {
  const router = express.Router();
  router.use(User_requireAdmin);

  const fail = (res, e) => {
    const status = e?.status && Number.isInteger(e.status) ? e.status : (e?.code === "ENOENT" ? 404 : 500);
    res.status(status).json({ok:false,error:e?.message||"Fehler",
      ...(e?.code==="EINFO_BACKUP_BUSY"?{code:e.code}:{})});
  };

  const audit=dataDir?createDatabaseAudit(dataDir):null;
  const databaseJobs = dataDir ? createDatabaseBackupJobs({dataDir,audit,exportJournals,reserve:()=>service.reserveDatabaseOperation()}) : null;
  const sendDatabaseExternal=databaseJobs?createDatabaseExternal({dataDir,audit,jobs:databaseJobs,reserve:()=>service.reserveDatabaseOperation(),loadConfig:()=>service.loadConfig()}):null;
  const packages=dataDir?createDatabasePackages({dataDir,audit,reserve:()=>service.reserveDatabaseOperation(),quiesce:databaseQuiesce}):null;
  const recoveryGuide=fileURLToPath(new URL("../../docs/notfallwiederherstellung.md",import.meta.url));
  router.get("/disaster-recovery/guide",(_req,res)=>res.download(recoveryGuide,"EINFO3-Notfallanleitung.md"));
  if(dataDir){
    const recoveryChecks=path.join(dataDir,"conf","disaster-recovery-checks.json");
    router.get("/disaster-recovery/checks",async(_req,res)=>{
      try{
        const checks=await fs.readFile(recoveryChecks,"utf8").then(JSON.parse).catch(error=>{
          if(error.code==="ENOENT")return {};
          throw error;
        });
        res.json({privateKeysConfirmed:checks.privateKeysConfirmed===true,lastSuccessfulTest:checks.lastSuccessfulTest??null});
      }catch(error){fail(res,error);}
    });
    router.put("/disaster-recovery/checks",async(req,res)=>{
      let release;
      try{
        const {privateKeysConfirmed,lastSuccessfulTest}=req.body??{};
        const date=typeof lastSuccessfulTest==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(lastSuccessfulTest)
          ?new Date(lastSuccessfulTest+"T00:00:00Z"):null;
        if(typeof privateKeysConfirmed!=="boolean"||
           (lastSuccessfulTest!==null&&(!date||!Number.isFinite(date.getTime())||date.getTime()>Date.now()||
             date.toISOString().slice(0,10)!==lastSuccessfulTest))){
          throw Object.assign(new Error("Bestätigung und gültiges Datum der erfolgreichen Testwiederherstellung erforderlich"),{status:400});
        }
        release=service.reserveDatabaseOperation();
        await fs.mkdir(path.dirname(recoveryChecks),{recursive:true});
        await writeFileAtomic(recoveryChecks,JSON.stringify({privateKeysConfirmed,lastSuccessfulTest}),"utf8",{mode:0o600});
        res.json({privateKeysConfirmed,lastSuccessfulTest});
      }catch(error){fail(res,error);}
      finally{release?.();}
    });
  }
  router.get("/database/packages",async(_req,res)=>{try{res.json({ok:true,packages:packages?await packages.list():[]});}catch(e){fail(res,e);}});
  router.get("/database/packages/prerequisites",async(_req,res)=>{
    try{res.json({ok:true,...await packages.prerequisites()});}catch(e){fail(res,e);}
  });
  router.post("/database/packages",async(req,res)=>{try{res.status(202).json({ok:true,job:await packages.start(req.body?.type,req.body?.confirmMaintenance,req.user?.id,req.body?.confirmWithoutBootstrap)});}
    catch(e){technicalLog("backup","failed",{phase:"database-package",role:"system",...technicalErrorFields(e)});fail(res,e);}});
  router.get("/database/packages/:id/download",async(req,res)=>{
    let release;
    try{
      release=service.reserveDatabaseOperation();
      const item=await packages.openDownload(req.params.id);
      res.set("Cache-Control","no-store");res.set("X-EINFO-Backup-SHA256",item.sha256);
      const monitor=setInterval(async()=>{if((await readStabStatus(dataDir)).active!==false)res.destroy();},500);
      res.download(item.file,item.name,err=>{clearInterval(monitor);release();if(err&&!res.headersSent&&!res.destroyed)fail(res,err);});
    }catch(e){release?.();fail(res,e);}
  });
  const sendPackageExternal=packages?createDatabaseExternal({dataDir,audit,jobs:packages,reserve:()=>service.reserveDatabaseOperation(),
    loadConfig:()=>service.loadConfig(),packageMode:true}):null;
  router.post("/database/packages/:id/external",async(req,res)=>{
    try{
      const id=req.params.id,item=await packages.read(id);
      if(item.external?.status==="running")throw Object.assign(Error("Übertragung läuft"),{status:409});
      await packages.externalState(id,{status:"running",at:new Date().toISOString()});
      void sendPackageExternal(id,"manual",30,req.user?.id).then(()=>packages.externalState(id,{status:"completed",at:new Date().toISOString()}),e=>packages.externalState(id,{status:e.status===409?"deferred":"failed",at:new Date().toISOString()})).catch(()=>{});
      res.status(202).json({ok:true,id});
    }catch(e){fail(res,e);}
  });
  router.delete("/database/packages/:id",async(req,res)=>{
    try{
      const id=req.params.id,scope=req.query.scope??"local";
      if(!["local","external","both"].includes(scope))throw Object.assign(Error("Ungültiger Bereich"),{status:400});
      const job=await packages.read(id);
      if(job.status==="running"||job.external?.status==="running")throw Object.assign(Error("Paketauftrag läuft"),{status:409});
      if(scope!=="local"){
        await sendPackageExternal.remove(id,req.user?.id);
      }
      if(scope!=="external"){
        await packages.remove(id);
        await audit?.event({id:audit.newId(),target:"system",action:"delete",result:"completed",actor:req.user?.id});
      }
      res.json({ok:true});
    }catch(e){fail(res,e);}
  });
  const schedules=databaseJobs?createDatabaseSchedules({dataDir,jobs:databaseJobs,sendExternal:sendDatabaseExternal,packages,sendPackageExternal,
    reserve:()=>service.reserveDatabaseOperation(),maintenance:()=>!!databaseQuiesce?.active,automaticPolicy:()=>service.loadAutomationPolicy()}):null;
  if(schedules&&process.env.BACKUP_AUTO!=="off"&&!databaseQuiesce?.active)schedules.start();
  router.get("/database/schedules",async(_req,res)=>{try{res.json({ok:true,...await schedules.getState()});}catch(e){fail(res,e);}});
  router.put("/database/schedules",async(req,res)=>{try{res.json({ok:true,...await schedules.saveConfig(req.body,req.user?.id)});}catch(e){fail(res,e);}});
  router.post("/database/jobs/:id/external",async(req,res)=>{
    try{if(!sendDatabaseExternal)throw Object.assign(new Error("Externe Sicherung nicht eingerichtet"),{status:503});
      const id=req.params.id,job=await databaseJobs.read(id);
      if(job.external?.status==="running")throw Object.assign(new Error("Übertragung läuft bereits"),{status:409});
      const startedAt=new Date().toISOString();
      await databaseJobs.externalState(id,{status:"running",at:startedAt,startedAt});
      void sendDatabaseExternal(id,"manual",30,req.user?.id).then(receipt=>databaseJobs.externalState(id,{
        status:"completed",at:receipt.at,startedAt,bytes:receipt.bytes,journalBytes:receipt.journalBytes,
        checksumsVerified:receipt.checksumsVerified,reused:receipt.reused===true
      }),e=>databaseJobs.externalState(id,{status:e.status===409?"deferred":"failed",at:new Date().toISOString(),startedAt})).catch(()=>{});
      res.status(202).json({ok:true,id});
    }catch(e){fail(res,e);}
  });
  // Sicherung löschen: scope=local|external|both (Anforderung 06.12.2026).
  // Bei "both" zuerst extern, damit kein verwaister externer Bestand ohne lokalen Eintrag bleibt.
  router.delete("/database/jobs/:id",async(req,res)=>{
    try{
      if(!databaseJobs)throw Object.assign(new Error("Datenbanksicherung nicht eingerichtet"),{status:503});
      const scope=String(req.query.scope||"local");
      if(!["local","external","both"].includes(scope))throw Object.assign(new Error("Ungültiger Bereich"),{status:400});
      const id=req.params.id,result={ok:true,id};
      if(scope!=="local"){
        if(!sendDatabaseExternal)throw Object.assign(new Error("Externe Sicherung nicht eingerichtet"),{status:503});
        result.external=await sendDatabaseExternal.remove(id,req.user?.id);
      }
      if(scope!=="external")await databaseJobs.remove(id,req.user?.id);
      res.json(result);
    }catch(e){fail(res,e);}
  });
  // Archiv-Paket (Anforderung 07.12.2026): Core- + Config-Dump (rücksicherbar) sowie ETB,
  // Geschäftsbuch – Übersicht und – Meldungshistorie als CSV/Excel in EINEM ZIP,
  // Dateiname "<Einsatztitel>_<JJJJ-MM-TT_HH-MM>.zip". Nur bei ruhendem Stab.
  const archivePackages=databaseJobs&&exportArchiveJournals?createArchivePackages({dataDir,jobs:databaseJobs,
    exportJournals:exportArchiveJournals,reserve:()=>service.reserveDatabaseOperation()}):null;
  router.get("/archive-package",async(_req,res)=>{
    try{res.json({ok:true,archives:archivePackages?await archivePackages.list():[]});}catch(e){fail(res,e);}
  });
  router.post("/archive-package",async(req,res)=>{
    try{
      if(!archivePackages)throw Object.assign(new Error("Archiv-Paket nicht eingerichtet"),{status:503});
      let scope;
      try { scope=JSON.parse(req.get("X-EINFO-Operational-Scope")||"null"); } catch {}
      if(!scope||typeof scope.id!=="string"||!Object.hasOwn(scope,"generation"))throw Object.assign(Error("Arbeitsbereich erforderlich"),{status:400});
      const meta=await archivePackages.create(req.user?.id,scope);
      technicalLog("backup","completed",{phase:"archive",bytes:meta.bytes});
      res.json({ok:true,id:meta.id,name:meta.name,bytes:meta.bytes,sha256:meta.sha256});
    }catch(e){
      technicalLog("backup","failed",{phase:"archive",...technicalErrorFields(e)});
      fail(res,e);
    }
  });
  router.get("/archive-package/:id/download",async(req,res)=>{
    try{
      if(!archivePackages)throw Object.assign(new Error("Archiv-Paket nicht eingerichtet"),{status:503});
      const item=await archivePackages.openDownload(req.params.id);
      res.set("Cache-Control","no-store");res.set("X-EINFO-Archive-SHA256",item.meta.sha256);
      res.download(item.file,item.name,err=>{if(err&&!res.headersSent&&!res.destroyed)fail(res,err);});
    }catch(e){fail(res,e);}
  });
  router.get("/database/status",async(_req,res)=>{try{res.json({ok:true,databases:await databaseStatus()});}catch(e){fail(res,e);}});
  router.get("/database/jobs", async (_req,res)=>{
    try { res.json({ok:true,jobs:databaseJobs?await databaseJobs.list():[]}); } catch(e){fail(res,e);}
  });
  router.post("/database/jobs", async (req,res)=>{
    try{
      if(!databaseJobs)throw Object.assign(new Error("Datenbanksicherung nicht eingerichtet"),{status:503});
      // The HTTP API can only request a manual job. Scheduler policy lives in the service.
      if(req.body?.kind!==undefined&&req.body.kind!=="manual")throw Object.assign(new Error("Unzulässige Ausführungsart"),{status:400});
      const job=await databaseJobs.start(req.body?.target,"manual",req.user?.id);
      res.status(202).json({ok:true,job});
    }catch(e){
      // Ablehnung vor dem Start (z. B. fehlende Backup-Zugangsdaten, belegte Reservierung).
      if(!/Stabsbetrieb/.test(e?.message||""))technicalLog("backup","failed",{phase:"database-job",
        role:["core","config","geo"].includes(req.body?.target)?req.body.target:undefined,...technicalErrorFields(e),...(e?.status===409&&!e.reason?{reason:"busy"}:{})});
      fail(res,e);
    }
  });
  router.get("/database/jobs/:id/download", async (req,res)=>{
    let release;
    try{
      if(!databaseJobs)throw Object.assign(new Error("Datenbanksicherung nicht eingerichtet"),{status:503});
      release=service.reserveDatabaseOperation();
      const dump=await databaseJobs.openDownload(req.params.id);
      res.set("Cache-Control","no-store");
      res.set("X-EINFO-Backup-SHA256",dump.manifest.sha256);
      const monitor=setInterval(async()=>{if((await readStabStatus(dataDir)).active!==false)res.destroy();},500);
      res.download(dump.file,dump.name,err=>{clearInterval(monitor);release();if(err&&!res.headersSent&&!res.destroyed)fail(res,err);});
    }catch(e){release?.();if(!res.destroyed)fail(res,e);}
  });
  // Journal-Beilagen (ETB/Geschäftsbuch als CSV/Excel) einer operativen Sicherung.
  // Bewusst auch im Stabsbetrieb abrufbar: kleine Dateien, kein Datenbankzugriff.
  router.get("/database/jobs/:id/journals/:name", async (req,res)=>{
    try{
      if(!databaseJobs)throw Object.assign(new Error("Datenbanksicherung nicht eingerichtet"),{status:503});
      const item=await databaseJobs.openJournal(req.params.id,req.params.name);
      res.set("Cache-Control","no-store");res.set("X-Content-Type-Options","nosniff");
      res.attachment(item.name).type(item.name.endsWith(".xlsx")?"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet":"text/csv; charset=utf-8").send(item.body);
    }catch(e){fail(res,e);}
  });
  router.get("/database/restore-target", async (_req,res)=>{
    res.set("Cache-Control","no-store");
    try{
      const targets=await availableRestoreTargets();
      const enabled=["core","config"].every(role=>targets.some(target=>target.role===role&&target.enabled));
      res.json({targets,system:{role:"system",target:"einfo_system",enabled},maintenance:!!databaseQuiesce?.active,disconnectedRequests:databaseQuiesce?.disconnected??0});
    }catch(error){
      technicalLog("restore","failed",{phase:"worker-status",...technicalErrorFields(error)});
      res.status(503).json({ok:false,error:"Restore-Freigabe konnte serverseitig nicht geprüft werden."});
    }
  });
  router.get("/database/download",(_req,res)=>res.status(409).json({ok:false,error:"Bitte ein logisches Datenbankziel auswählen."}));
  async function restoreSql(req,res,source=null){
    let release,auditId,stream;
    try{
      if(req.query.confirm!=="true"||req.query.trusted!=="true")throw Object.assign(new Error("Verlust- und Vertrauensbestätigung erforderlich"),{status:400});
      const {role,target}=req.query;
      if(!["core","config","geo","system"].includes(role)||target!=="einfo_"+role)
        throw Object.assign(new Error("Logische Rolle und exakten Zielnamen bestätigen"),{status:400});
      if(!source&&!req.is("application/octet-stream"))throw Object.assign(new Error("PostgreSQL-Custom-Dump erforderlich"),{status:415});
      release=service.reserveDatabaseOperation();
      auditId=audit?.newId();
      if(auditId)await audit.event({id:auditId,action:"restore",target:role,actor:req.user?.id,result:"start"});
      let length=req.get("content-length");
      if(source==="job"){
        const recovered=await databaseJobs.openDownload(req.params.id);
        if(recovered.manifest.target!==role||!["core","config","geo"].includes(role))
          throw Object.assign(Error("Sicherung und Rücksicherungsziel passen nicht zusammen"),{status:400});
        length=recovered.manifest.bytes;
        stream=createReadStream(recovered.file);
      }else if(source==="package"){
        if(role!=="system")throw Object.assign(Error("Systempaket als Rücksicherungsziel auswählen"),{status:400});
        const pack=await packages.read(req.params.id);
        if(!["system","full"].includes(pack.type)||pack.sha256!==req.query.sha256)
          throw Object.assign(Error("Pakettyp oder unabhängig bestätigte SHA-256 stimmt nicht"),{status:400});
        const recovered=await packages.openDownload(req.params.id);
        length=pack.bytes;
        stream=createReadStream(recovered.file);
      }
      stream?.on("error",()=>{}); // errors remain visible to the restore stream iterator
      const options={role,target,trusted:true,contentLength:length==null?null:Number(length),
        quiesce:databaseQuiesce,journal:databaseJournal,dataDir};
      const result=role==="system"?await restoreSystemPackageUpload(stream??req,{...options,sha256:req.query.sha256}):
        await restoreDatabaseUpload(stream??req,options);
      if(auditId){await audit.event({id:auditId,action:"restore",target:role,actor:req.user?.id,result:"completed"}).catch(()=>technicalLog("backup","failed",{phase:"restore-audit-final",target:role}));await audit.replay().catch(()=>{});}
      res.json(result);
    }catch(e){if(auditId)await audit.event({id:auditId,action:"restore",target:req.query.role,actor:req.user?.id,result:"failed"}).catch(()=>{});if(!res.destroyed)fail(res,e);}
    finally{stream?.destroy();release?.();}
  }
  router.post("/database/restore",(req,res)=>restoreSql(req,res));
  router.post("/database/jobs/:id/restore",(req,res)=>restoreSql(req,res,"job"));
  router.post("/database/packages/:id/restore",(req,res)=>restoreSql(req,res,"package"));

  router.get("/", async (_req, res) => {
    try { res.json({ ok: true, ...(await service.getState()) }); } catch (e) { fail(res, e); }
  });

  router.put("/config", async (req, res) => {
    try { res.json({ ok: true, config: await service.saveConfig(req.body || {},req.user?.id) }); } catch (e) { fail(res, e); }
  });

  router.post("/run", async (_req, res) => {
    try { res.status(202).json({ok:true,job:await service.queueManualBackup(_req.user?.id)}); } catch (e) { fail(res, e); }
  });

  router.get("/download/:name", async (req, res) => {
    try {
      const { stream, size } = await service.openDownload(req.params.name);
      res.setHeader("Content-Type", "application/octet-stream");
      res.setHeader("Content-Disposition", `attachment; filename="${req.params.name}"`);
      res.setHeader("Content-Length", String(size));
      res.setHeader("Cache-Control", "no-store");
      stream.on("error", () => res.destroy());
      stream.pipe(res);
    } catch (e) { fail(res, e); }
  });

  router.post("/restore", async (req, res) => {
    try {
      if (req.body?.confirm !== true) return res.status(400).json({ ok: false, error: "Bestätigung fehlt" });
      res.json(await service.restoreBackup(String(req.body?.name || ""),req.user?.id));
    } catch (e) { fail(res, e); }
  });

  // Binärer Body statt JSON/Base64; der Dienst schreibt gestreamt in einen privaten Temp-Ordner.
  router.post("/restore-upload", async (req, res) => {
    try {
      if (req.query.confirm !== "true") return res.status(400).json({ ok: false, error: "Bestätigung fehlt" });
      if (!req.is("application/octet-stream"))
        return res.status(415).json({ ok: false, error: "Backup-Datei als application/octet-stream erforderlich" });
      const length = req.get("content-length");
      res.json(await service.restoreUpload(req, { contentLength: length == null ? null : Number(length),actor:req.user?.id }));
    } catch (e) { if (!res.destroyed) fail(res, e); }
  });

  router.delete("/:name/external", async (req, res) => {
    try { res.json({ ok: true, ...await service.deleteExternal(req.params.name, req.user?.id) }); } catch (e) { fail(res, e); }
  });
  router.delete("/:name", async (req, res) => {
    try { await service.deleteBackup(req.params.name); res.json({ ok: true }); } catch (e) { fail(res, e); }
  });

  router.get("/external/ssh/key",async(_req,res)=>{
    try{res.set("Cache-Control","no-store").json({ok:true,identity:await service.externalIdentity()});}
    catch(e){fail(res,e);}
  });
  router.post("/external/ssh/key",async(req,res)=>{
    try{res.set("Cache-Control","no-store").json({ok:true,identity:await service.externalIdentity(req.user.id,true)});}
    catch(e){fail(res,e);}
  });
  router.get("/external/ssh/key/download",async(_req,res)=>{
    try{
      const identity=await service.externalIdentity();
      if(!identity)return res.status(404).json({ok:false,error:"Kein SSH-Schlüssel vorhanden"});
      res.set("Cache-Control","no-store").attachment("einfo-backup.pub").type("text/plain").send(identity.publicKey+"\n");
    }catch(e){fail(res,e);}
  });
  router.post("/external/ssh/host",async(req,res)=>{
    try{res.json({ok:true,hostKey:await service.inspectExternalHost(req.body)});}catch(e){fail(res,e);}
  });
  router.post("/external/ssh/host/confirm",async(req,res)=>{
    try{res.json({ok:true,hostKey:await service.confirmExternalHost(req.body)});}catch(e){fail(res,e);}
  });
  router.post("/external/gpg",async(req,res)=>{
    try{res.json({ok:true,...await service.configureExternalGpg(req.body?.publicKey,req.user.id)});}catch(e){fail(res,e);}
  });

  router.get("/external/inventory",async(_req,res)=>{
    try{
      const {external:config}=await service.loadConfig();
      const checkedAt=new Date().toISOString(); // Startzeit: parallele neuere Belege haben Vorrang.
      res.set("Cache-Control","no-store").json({ok:true,checkedAt,archives:await inspectRemoteInventory({dataDir,config})});
    }catch(e){fail(res,e);}
  });
  router.get("/external/inventory/:name/download",async(req,res)=>{
    let release,child,monitor;
    try{
      const {external:config}=await service.loadConfig();
      release=service.reserveDatabaseOperation();
      const opened=await openRemoteArchive({dataDir,config,name:req.params.name});
      child=opened.child;
      child.once("error",()=>res.destroy());
      monitor=setInterval(async()=>{if((await readStabStatus(dataDir)).active!==false)res.destroy();},500);
      res.set("Cache-Control","no-store").set("X-EINFO-Backup-SHA256",opened.entry.sha256)
        .set("Content-Length",String(opened.entry.bytes)).attachment(opened.entry.file);
      await pipeline(child.stdout,res);
    }catch(error){if(!res.headersSent&&!res.destroyed)fail(res,error);}
    finally{clearInterval(monitor);child?.kill();release?.();}
  });
  router.delete("/external/inventory/:name",async(req,res)=>{
    let release;
    try{
      const names=remoteInventoryDeleteNames(req.params.name);
      const {external:config}=await service.loadConfig();
      release=service.reserveDatabaseOperation();
      const result=await runProtectedRemoteDelete({dataDir,config,names});
      if(audit)await audit.event({id:audit.newId(),target:"system",actor:req.user.id,action:"delete",result:"completed"}).catch(()=>{});
      res.json(result);
    }catch(e){fail(res,e);}
    finally{release?.();}
  });

  router.post("/external/test", async (req, res) => {
    try {
      // optional mit noch nicht gespeicherten Formularwerten testen
      const cur = await service.loadConfig();
      const cfg = req.body?.external ? { ...cur, external: { ...cur.external, ...req.body.external } } : cur;
      res.json(await service.testExternal(cfg));
    } catch (e) { fail(res, e); }
  });

  router.post("/external/run", async (_req, res) => {
    try { res.status(202).json({ ok: true, job: await service.queueManualExternal(null,_req.user?.id) }); } catch (e) { fail(res, e); }
  });

  router.post("/external/send", async (req, res) => {
    try { res.status(202).json({ ok: true,job:await service.queueManualExternal(String(req.body?.name||""),req.user?.id) }); } catch (e) { fail(res, e); }
  });

  return router;
}
