// Only on the isolated CI installer machine. Never use real installations.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import {createReadStream} from "node:fs";
import {createHash,randomUUID} from "node:crypto";
import {restoreDatabaseUpload} from "../services/manualDatabaseBackup.js";
import {writeRestoreJournal} from "../services/postgresRestoreJournal.js";
import path from "node:path";
import pg from "pg";
import {createDatabaseBackupJobs} from "../services/databaseBackupJobs.mjs";
import {backupDatabaseTarget} from "../db/backupTargets.mjs";
import {checkBackupPressure} from "../services/backupPressure.mjs";
import {reimportWebPlaces} from "../services/webPlacesReimport.mjs";
import {setStabStatus} from "../utils/stabStatus.mjs";
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
test("real custom dumps from separately provisioned read-only accounts",{
  skip:process.env.EINFO_RUN_DB_DUMP_TEST!=="1",timeout:300000
},async()=>{
  assert.equal(process.env.GITHUB_ACTIONS,"true");
  assert.equal(process.env.EINFO_DB_HOST,"127.0.0.1");
  const dir=await fs.mkdtemp(path.join(process.env.EINFO_DB_TEST_TMP||"/var/tmp","einfo-db-dump-ci-"));
  let reserved=false;
  try{
    await setStabStatus(dir,false);
    const jobs=createDatabaseBackupJobs({dataDir:dir,reserve:()=>{
      assert.equal(reserved,false);reserved=true;return()=>{reserved=false;};
    }});
    // Do not disable resource guards for the real test. Allow CI provisioning
    // I/O/CPU pressure to subside before attempting the read-only dump.
    for(let i=0;;i++){
      try{await checkBackupPressure(dir);break;}catch(e){if(i>=90)throw e;await sleep(2000);}
    }
    // A real dump may itself temporarily raise the runner's I/O pressure.
    // Retry only an explicit resource-pressure deferral, then require a real
    // completed dump and all existing manifest/restore assertions.
    const realDump=async(target,kind="manual")=>{
      for(let attempt=0;;attempt++){
        const initial=await jobs.start(target,kind);
        assert.equal(initial.status,"running");
        for(let i=0;i<300&&reserved;i++)await sleep(100);
        assert.equal(reserved,false);
        const done=await jobs.read(initial.id);
        const pressure=done.status==="deferred"&&/^Sicherung verschoben: (Datenträgerlast|CPU-Last|Operative Lastspitze)$/.test(done.reason??"");
        if(!pressure||attempt>=5)return done;
        console.warn("CI: "+target+" wegen Ressourcenlast verschoben; erneuter echter Dump");
        await sleep(5000);
      }
    };
    const dumps={};
    const fixture=new pg.Client({host:process.env.EINFO_DB_HOST,port:Number(process.env.EINFO_DB_PORT),database:"einfo_geo",user:"einfo_restore_ci",password:"einfo_restore_ci_only"});
    const fixtureFileId=randomUUID(),fixturePayloadId=randomUUID(),fixtureBytes=Buffer.from("CI immutable referenced bytes");
    const fixturePayload=path.join(dir,"files",".objects",fixturePayloadId),fixtureSha=createHash("sha256").update(fixtureBytes).digest("hex");
    const testRestore=process.env.EINFO_RUN_DB_RESTORE_TEST==="1";
    const {createConfigMailInboxStore}=await import("../services/configMailInboxStore.mjs");
    const {createConfigMailRulesStore}=await import("../services/configMailRulesStore.mjs");
    const {createConfigMailboxStore}=await import("../services/configMailboxStore.mjs");
    const runtime=(role,write=false)=>async fn=>{
      const key="EINFO_DB_"+role.toUpperCase()+"_";
      const client=new pg.Client({host:process.env.EINFO_DB_HOST,port:Number(process.env.EINFO_DB_PORT),
        database:"einfo_"+role,user:process.env[key+"USER"],password:process.env[key+"PASSWORD"]});
      await client.connect();
      try{
        if(write)await client.query("BEGIN");
        const result=await fn(client);
        if(write)await client.query("COMMIT");
        return result;
      }finally{await client.end();}
    };
    const mailStores={read:runtime("config"),transaction:runtime("config",true),coreRead:runtime("core"),coreWrite:runtime("core",true)};
    const inbox=createConfigMailInboxStore(mailStores),mailbox=createConfigMailboxStore(mailStores),mailRules=createConfigMailRulesStore(mailStores);
    const memoryId=randomUUID(),geoMemoryId=randomUUID(),feedbackId=randomUUID();
    const mailId=randomUUID(),attachment=Buffer.from("Unique binary mail attachment "+randomUUID());
    let mailConfig;
    if(testRestore){
      const currentRules=await mailRules.get();
      const savedRules=await mailRules.save({minScore:4,rules:currentRules.rules},"42",currentRules.revision);
      assert.equal(savedRules.isDefault,false);
      const defaultConfig=await inbox.get();
      mailConfig=await inbox.save({...defaultConfig,mode:"imap",enabled:true,pollSeconds:91,
        imap:{...defaultConfig.imap,host:"ci.invalid",user:"ci",pass:"ci-restored-mail-setting"}},42);
      const tracker=await inbox.tracker(mailConfig);
      const mime=Buffer.from([
        "Subject: CI MIME","MIME-Version: 1.0",'Content-Type: multipart/mixed; boundary="ci-boundary"',"",
        "--ci-boundary","Content-Type: text/plain","","body remains after restore",
        "--ci-boundary","Content-Type: application/octet-stream",'Content-Disposition: attachment; filename="payload.bin"',
        "Content-Transfer-Encoding: base64","",attachment.toString("base64"),"--ci-boundary--","",
      ].join("\r\n"));
      await tracker.stage("pending",mime);
      await tracker.stage("processed",mime);
      await tracker.acknowledge("processed","committed");

      const idx=await mailbox.readIndex("S2");
      Object.assign(idx,{sourceKey:"ci",uidValidity:"37",lastUid:14});
      idx.messages.push({id:mailId,folder:"inbox",attachments:[{n:0,filename:"payload.bin",size:attachment.length}]});
      idx.receipts.add("test-mail");
      idx.pending.set(mailId,{body:{text:"test mail"},attachments:new Map([[0,attachment]])});
      await mailbox.writeIndex("S2",idx);

      await mailStores.coreWrite(async c=>{
        await c.query("INSERT INTO ai_memory.knowledge(id,scope_kind,scope_key,subject,content,source,verified,created_by,changed_by) VALUES($1,'system','system',$2,'CI dauerhaftes Wissen','CI',true,'CI','CI')",[memoryId,"CI Restore "+memoryId]);
        await c.query("INSERT INTO ai_memory.feedback(scenario_id,event_type,suggestion_id,analysis_id,actor_id,role_id,helpful,title,description) VALUES('ci-active','Unwetter',$1,'ci-analysis','CI','S3',true,'CI Erfahrung','CI dauerhaftes Feedback')",[feedbackId]);
      });
      await setStabStatus(dir,true,{scenarioId:"ci-active"});
      const reduced=await realDump("core","scheduled-internal");
      assert.equal(reduced.status,"completed");
      assert.equal(reduced.manifest.mailAttachments,"excluded");
      dumps.reduced={file:path.join(dir,"backups","database",reduced.id,"database.dump"),bytes:reduced.manifest.bytes};
      await fs.writeFile(path.join(dir,"conf","stab_status.json"),"invalid status");
      const unknown=await realDump("core","scheduled-internal");
      assert.equal(unknown.status,"completed");
      assert.equal(unknown.manifest.mailAttachments,"excluded");
      await setStabStatus(dir,false);
    }
    if(process.env.EINFO_RUN_DB_RESTORE_TEST==="1"){
      const configFixture=new pg.Client({host:process.env.EINFO_DB_HOST,port:Number(process.env.EINFO_DB_PORT),database:"einfo_config",user:"einfo_restore_ci",password:"einfo_restore_ci_only"});
      await configFixture.connect();
      try{
        await configFixture.query("INSERT INTO public.file_metadata(id,storage_key,original_name,sha256,byte_count,payload_id,attributes,is_folder) VALUES($1,'CI-restore.txt','CI-restore.txt',$2,$3,$4,$5,false)",[fixtureFileId,fixtureSha,fixtureBytes.length,fixturePayloadId,{at:new Date().toISOString()}]);
      }finally{await configFixture.end();}
      await fs.mkdir(path.dirname(fixturePayload),{recursive:true});await fs.writeFile(fixturePayload,fixtureBytes);
      await fixture.connect();
      try{await fixture.query("SELECT einfo_local.write_ai_knowledge($1,'geo.store',NULL,'CI','ADMIN',$2::jsonb,NULL)",[geoMemoryId,{subject:'CI Restore '+geoMemoryId,content:'CI lokales Wissen',latitude:46,longitude:14,verified:true}]);await fixture.query("INSERT INTO einfo_local.web_places(name,street,lat,lon,geom,confirmed_by) VALUES('CI-Ort','CI-Straße',46,14,public.ST_SetSRID(public.ST_MakePoint(14,46),4326),'CI')");}finally{await fixture.end();}
    }
    for(const target of ["core","config","geo","webplaces"]){
      const cfg=backupDatabaseTarget(target,"manual");
      const client=new pg.Client({host:cfg.host,port:cfg.port,database:cfg.database,user:cfg.user,password:cfg.password});
      try{
        await client.connect();
        await assert.rejects(client.query("UPDATE einfo_meta.database_identity SET schema_version=2"));
        await assert.rejects(client.query("CREATE TABLE public.backup_cannot_write(id int)"));
      }finally{await client.end();}
      const done=await realDump(target);
      assert.equal(done.status,"completed",`Backup ${target}: ${done.status} ${done.reason||""}`);
      assert.equal(done.manifest.target,target);
      if(target==="core")assert.equal(done.manifest.mailAttachments,"included");
      assert.equal(done.manifest.scope,target==="webplaces"?"confirmed-webplaces-only":"database-only");
      const {file}=await jobs.openDownload(done.id);
      dumps[target]={file,bytes:done.manifest.bytes,sha256:done.manifest.sha256};
      const handle=await fs.open(file,"r");
      try{const signature=Buffer.alloc(5);await handle.read(signature,0,5,0);assert.equal(signature.toString(),"PGDMP");}
      finally{await handle.close();}
    }
    if(process.env.EINFO_RUN_DB_RESTORE_TEST==="1"){
      const env={...process.env};
      for(const role of ["core","config","geo"]){
        const p="EINFO_DB_RESTORE_"+role.toUpperCase()+"_";
        Object.assign(env,{[p+"USER"]:"einfo_restore_ci",[p+"PASSWORD"]:"einfo_restore_ci_only",
          [p+"HOST"]:env.EINFO_DB_HOST,[p+"PORT"]:env.EINFO_DB_PORT,[p+"DATABASE"]:"einfo_"+role});
      }
      const journalFile=path.join(dir,"recovery.json");
      const admin=new pg.Client({host:env.EINFO_DB_HOST,port:Number(env.EINFO_DB_PORT),database:"postgres",user:"einfo_restore_ci",password:"einfo_restore_ci_only"});
      await admin.connect();
      const oids=async()=>Object.fromEntries((await admin.query("SELECT datname,oid FROM pg_database WHERE datname IN ('einfo_core','einfo_config','einfo_geo')")).rows.map(r=>[r.datname,r.oid]));
      let maintenance=false;
      const restore=(source,role,verify)=>restoreDatabaseUpload(createReadStream(dumps[source].file),{
        contentLength:dumps[source].bytes,role,target:"einfo_"+role,trusted:true,dataDir:dir,env,
        quiesce:{enter:async()=>{assert.equal(maintenance,false);maintenance=true;},verify,leave:async(beforeRelease)=>{await beforeRelease?.();maintenance=false;}},
        journal:record=>writeRestoreJournal(journalFile,record)});
      try{
        const before=await oids();
        await assert.rejects(restore("webplaces","geo"),{status:400});
        for(const source of ["core","config","geo"])for(const target of ["core","config","geo"])if(source!==target){
          await assert.rejects(restore(source,target),{status:409});
          assert.deepEqual(await oids(),before);
        }
        assert.deepEqual(await oids(),before);
        assert.equal(maintenance,false);
        // Missing or corrupted bytes must abort before any database rename.
        await fs.unlink(fixturePayload);
        await assert.rejects(restore("config","config"),{status:409});
        assert.deepEqual(await oids(),before);assert.equal(maintenance,false);
        await fs.writeFile(fixturePayload,Buffer.alloc(fixtureBytes.length));
        await assert.rejects(restore("config","config"),{status:409});
        assert.deepEqual(await oids(),before);assert.equal(maintenance,false);
        await fs.writeFile(fixturePayload,fixtureBytes);
        for(const role of ["core","config","geo"]){
          const before=await oids();
          const result=await restore(role,role);
          assert.equal(result.ok,true);assert.equal(maintenance,false);
          const after=await oids();
          assert.notEqual(after["einfo_"+role],before["einfo_"+role]);
          for(const other of ["core","config","geo"].filter(r=>r!==role))assert.equal(after["einfo_"+other],before["einfo_"+other]);
          await assert.rejects(fs.access(journalFile),{code:"ENOENT"});
        }
        async function verifyAiMemory(){
          await mailStores.coreRead(async c=>{
            const knowledge=await c.query("SELECT content,verified FROM ai_memory.knowledge WHERE id=$1",[memoryId]);
            assert.deepEqual(knowledge.rows,[{content:"CI dauerhaftes Wissen",verified:true}]);
            const feedback=await c.query("SELECT description,helpful FROM ai_memory.feedback WHERE suggestion_id=$1",[feedbackId]);
            assert.deepEqual(feedback.rows,[{description:"CI dauerhaftes Feedback",helpful:true}]);
          });
        }
        await verifyAiMemory();
        await runtime("geo")(async c=>{
          const geo=await c.query("SELECT content,verified FROM einfo_local.ai_knowledge WHERE id=$1",[geoMemoryId]);
          assert.deepEqual(geo.rows,[{content:"CI lokales Wissen",verified:true}]);
        });
        async function verifyMailAttachments(available){
          assert.equal((await mailbox.readIndex("S2")).lastUid,14);
          assert.equal(await mailbox.hasReceipt("S2","ci","test-mail"),true);
          assert.equal((await mailbox.readBody("S2",mailId)).text,"test mail");
          if(available)assert.deepEqual(await mailbox.readAttachment("S2",mailId,0),attachment);
          else await assert.rejects(mailbox.readAttachment("S2",mailId,0),{status:410});
          const tracker=await inbox.tracker(mailConfig);
          assert.equal(await tracker.has("processed"),true);
          const [queued]=await tracker.queued(10);
          assert.match(queued.mail.text,/body remains after restore/);
          assert.equal(queued.mail.attachments[0].available,available);
          const raw=await mailStores.coreRead(c=>c.query("SELECT raw FROM public.mail_inbox_payloads"));
          assert.equal(raw.rowCount,available?2:0);
          if(available)assert.ok(raw.rows[0].raw.includes(attachment.toString("base64")));
        }
        const restoredMailConfig=await inbox.get();
        assert.equal(restoredMailConfig.pollSeconds,91);
        assert.equal(restoredMailConfig.imap.pass,"ci-restored-mail-setting");
        const restoredRules=await mailRules.get();
        assert.equal(restoredRules.minScore,4);
        assert.equal(restoredRules.revision,1);
        await verifyMailAttachments(true);
        assert.equal((await restore("reduced","core")).ok,true);
        await verifyMailAttachments(false);
        await verifyAiMemory();
        const beforePartial=await oids();
        const geo=new pg.Client({host:env.EINFO_DB_HOST,port:Number(env.EINFO_DB_PORT),database:"einfo_geo",user:"einfo_restore_ci",password:"einfo_restore_ci_only"});
        await geo.connect();try{await geo.query("DELETE FROM einfo_local.web_places WHERE name='CI-Ort'");}finally{await geo.end();}
        const options={file:dumps.webplaces.file,sha256:dumps.webplaces.sha256,confirmed:true,trusted:true,dataDir:dir,env};
        await assert.rejects(reimportWebPlaces({...options,file:dumps.core.file,sha256:dumps.core.sha256}),{status:400});
        const restored=await reimportWebPlaces(options);assert.equal(restored.inserted,1);
        const repeated=await reimportWebPlaces(options);assert.equal(repeated.inserted,0);assert.equal(repeated.existing,1);
        assert.deepEqual(await oids(),beforePartial);
        // A real post-swap recovery failure must preserve the old database
        // (exact OID, closed), the journal, and the maintenance gate.
        const beforeFailed=await oids();
        await assert.rejects(restore("core","core",async()=>{throw Error("CI recovery failure");}),
          {status:503,maintenanceRequired:true});
        assert.equal(maintenance,true);
        const pending=JSON.parse(await fs.readFile(journalFile,"utf8"));
        assert.equal(pending.phase,"verification");
        assert.equal(String(pending.targetOid),String(beforeFailed.einfo_core));
        const old=(await admin.query("SELECT oid,datallowconn FROM pg_database WHERE datname=$1",[pending.previous])).rows[0];
        assert.equal(String(old.oid),String(beforeFailed.einfo_core));
        assert.equal(old.datallowconn,false);
        assert.equal(String((await oids()).einfo_core),String(pending.stagingOid));
        await assert.rejects(restore("core","core"),{status:409});
      }finally{await admin.end();}
    }
  }finally{await fs.rm(dir,{recursive:true,force:true});}
});
