import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createTechnicalLogger, technicalErrorFields } from "../utils/technicalLogger.mjs";

function fixture(t, options={}) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"einfo-technical-log-"));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  return {dir, log:createTechnicalLogger({directory:dir,...options}), file:name=>path.join(dir,"technical",name)};
}
test("structured diagnostics never write arbitrary fields, message, SQL, stack or secret",t=>{
  const {log,file}=fixture(t);
  const error=Object.assign(Error("password=secret"),{code:"ENOSPC",status:500});
  log.record("restore","failed",{phase:"upload",bytes:378672020,...technicalErrorFields(error),secret:"secret",tag:"secret",message:error.message,stack:error.stack});
  const raw=fs.readFileSync(file("POSTGRES_RESTORE.log"),"utf8");
  assert.doesNotMatch(raw,/secret|password|stack/);
  const row=JSON.parse(raw);
  assert.equal(row.phase,"upload"); assert.equal(row.bytes,378672020); assert.equal(row.code,"ENOSPC");
  assert.equal(row.status,500);
  if(process.platform!=="win32") assert.equal(fs.statSync(file("POSTGRES_RESTORE.log")).mode&0o777,0o600);
});
test("benchmark failure keeps only plan identifiers, code and bounded message",t=>{
  const {log,file}=fixture(t),runId="11111111-2222-4333-8444-000000000001";
  log.record("server","benchmark-run-failed",{runId,code:"TIMEOUT",phase:"failed",caseIndex:3,task:"chat",model:"qwen3.5:9b",serverId:"srv-1",message:"x\ny"+"z".repeat(900),prompt:"secret",answer:"secret",stack:"secret"});
  log.record("server","benchmark-run-failed",{runId:"../secret",code:"secret",model:"secret prompt",message:7});
  const [row,bad]=fs.readFileSync(file("server.log"),"utf8").trim().split("\n").map(line=>JSON.parse(line));
  assert.deepEqual([row.runId,row.failureCode,row.phase,row.caseIndex,row.task,row.model,row.serverId],[runId,"TIMEOUT","failed",3,"chat","qwen3.5:9b","srv-1"]);
  assert.equal(row.message.length,500);assert.match(row.message,/^x yz/);
  assert.doesNotMatch(JSON.stringify([row,bad]),/secret/);
});
test("bounded log rotation survives a new logger instance",t=>{
  const {dir,log,file}=fixture(t,{maxBytes:240,generations:2});
  for(let i=0;i<30;i++)log.record("server","http-error",{status:503,durationMs:i});
  createTechnicalLogger({directory:dir,maxBytes:240,generations:2}).record("server","startup");
  const entries=fs.readdirSync(file(""));
  assert.ok(entries.length<=3);
  assert.ok(entries.includes("server.log.2"));
  for(const e of entries) {
    assert.ok(fs.statSync(file(e)).size<=240);
    for(const line of fs.readFileSync(file(e),"utf8").trim().split("\n"))JSON.parse(line);
  }
});
test("failed write does not block EINFO, symlink is not followed",t=>{
  const {dir,log,file}=fixture(t);
  if(process.platform==="win32")return;
  fs.mkdirSync(file(""));
  const target=path.join(dir,"secret");fs.writeFileSync(target,"unchanged");
  fs.symlinkSync(target,file("server.log"));
  assert.doesNotThrow(()=>log.record("server","startup"));
  assert.equal(fs.readFileSync(target,"utf8"),"unchanged");
});
test("invalid source, tags and codes are not persisted",t=>{
  const {log,file}=fixture(t);
  log.record("../secret","start");
  log.record("backup","manual",{code:"my-secret",tag:"my-secret"});
  assert.doesNotMatch(fs.readFileSync(file("BACKUP.log"),"utf8"),/my-secret/);
  assert.deepEqual(fs.readdirSync(file("")),["BACKUP.log"]);
});
test("drain timeout logs identify allowlisted blocker counts",t=>{
  const {log,file}=fixture(t);
  log.record("restore","drain-timeout",{phase:"maintenance",tag:"mail-schedule",count:3,durationMs:15000,request:"confidential"});
  const raw=fs.readFileSync(file("POSTGRES_RESTORE.log"),"utf8");
  const event=JSON.parse(raw);
  assert.equal(event.event,"drain-timeout");
  assert.equal(event.tag,"mail-schedule");
  assert.equal(event.count,3);
  assert.equal(event.durationMs,15000);
  assert.doesNotMatch(raw,/confidential/);
});

test("HTTP errors identify registered routes without logging request URLs or secrets",async t=>{
  const {log,file}=fixture(t);
  const {technicalHttpErrors}=await import("../utils/technicalLogger.mjs");
  const {EventEmitter}=await import("node:events");
  const middleware=technicalHttpErrors("server",log.record);
  for(const [originalUrl,route,statusCode] of [
    ["/api/admin/backup/private-id?token=my-secret","/:id",503],
    ["/api/unrecognized/private-id?token=my-secret",undefined,404],
    ["/api/speech/transcribe","/transcribe",200],
  ]){
    const res=Object.assign(new EventEmitter(),{statusCode});
    middleware({originalUrl,method:"POST",route:{path:route}},res,()=>{});
    res.emit("finish");
  }
  const raw=fs.readFileSync(file("server.log"),"utf8");
  assert.doesNotMatch(raw,/private-id|my-secret|unrecognized|token/);
  const rows=raw.trim().split("\n").map(JSON.parse);
  assert.equal(rows.length,2);
  assert.equal(rows[0].area,"admin/backup");
  assert.equal(rows[0].route,"/:id");
  assert.equal(rows[0].status,503);
  assert.equal(rows[1].area,"api-other");
  assert.equal(rows[1].route,undefined);
});

test("restore diagnostics record only recognized roles and phases",t=>{
  const {log,file}=fixture(t);
  log.record("restore","failed",{phase:"verification",role:"geo",status:503});
  log.record("restore","failed",{phase:"secret-phase",role:"secret-role"});
  const rows=fs.readFileSync(file("POSTGRES_RESTORE.log"),"utf8").trim().split("\n").map(JSON.parse);
  assert.equal(rows[0].role,"geo");assert.equal(rows[0].phase,"verification");
  assert.equal(rows[1].role,undefined);assert.equal(rows[1].phase,undefined);
});

test("restore blockers record fixed reasons but never raw diagnostic text",t=>{
  const {log,file}=fixture(t);
  log.record("restore","failed",{...technicalErrorFields(Object.assign(Error("secret"),{reason:"autovacuum",status:409})),phase:"operator",role:"geo"});
  log.record("restore","failed",{reason:"foreign secret"});
  const rows=fs.readFileSync(file("POSTGRES_RESTORE.log"),"utf8").trim().split("\n").map(JSON.parse);
  assert.equal(rows[0].reason,"autovacuum");assert.equal(rows[1].reason,undefined);
});
test("Sicherungsdiagnose: Phase, Ziel und feste Ursache werden protokolliert, Freitext nie",t=>{
  const {log,file}=fixture(t);
  const error=Object.assign(Error("Systempaket verschoben: /etc/einfo/bootstrap.gpg fehlt"),{status:503,reason:"bootstrap-missing"});
  log.record("backup","failed",{phase:"database-package",role:"system",...technicalErrorFields(error),message:error.message});
  log.record("backup","completed",{phase:"database-job",role:"core",durationMs:850,bytes:4096,count:4});
  log.record("backup","failed",{phase:"journals",role:"core",reason:"irgendwas /srv"});
  const rows=fs.readFileSync(file("BACKUP.log"),"utf8").trim().split("\n").map(l=>JSON.parse(l));
  assert.deepEqual(rows.map(r=>[r.phase,r.role,r.status,r.reason]),[["database-package","system",503,"bootstrap-missing"],["database-job","core",undefined,undefined],["journals","core",undefined,undefined]]);
  assert.equal(rows[1].count,4);assert.equal(rows[1].bytes,4096);
  assert.doesNotMatch(JSON.stringify(rows),/etc|srv|bootstrap\.gpg/);
});

test("Scan-KI-Diagnose erfasst ausschließlich feste Feldschlüssel, Verfahren und Ergebnis", t => {
  const { log, file } = fixture(t);
  log.record("server", "scan-ai", { field: "information", strategy: "line", outcome: "unreadable", durationMs: 120, count: 7, text: "vertraulich", image: "vertraulich" });
  log.record("server", "scan-ai", { field: "vertraulich", strategy: "vertraulich", outcome: "vertraulich" });
  const raw = fs.readFileSync(file("server.log"), "utf8");
  assert.doesNotMatch(raw, /vertraulich/);
  const rows = raw.trim().split("\n").map(JSON.parse);
  assert.equal(rows[0].field, "information");
  assert.equal(rows[0].strategy, "line");
  assert.equal(rows[0].outcome, "unreadable");
  assert.equal(rows[0].count, 7);
  assert.equal(rows[1].field, undefined);
});
