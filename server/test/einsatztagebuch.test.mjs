import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {etbCsv,validateEtbInput,createEtbService,etbSender,etbActorSender,etbDisplayNotes} from "../utils/einsatztagebuch.mjs";
import {validateJournalCsv} from "../../e2e/support/journal-integrity.mjs";
import fs from "node:fs/promises";
import {withScenarioLifecycleLock} from "../utils/scenarioLifecycle.mjs";
import os from "node:os";
import path from "node:path";
import {activeFixture,prepareStart,activateFixture,isLifecycleQuery} from "./fixtures/etbLifecycle.mjs";
import {setStabStatus} from "../utils/stabStatus.mjs";

test("ETB S3: exakte Reihenfolge, Registrierungszeit, Ein/Aus, GZ, Ereigniszeit und Korrektur",()=>{
  const base={registered_at:"2026-07-01T22:10:01Z",stab:"Bezirk",event:"Sturm",actor_name:"Testperson",actor_roles:["S3"]};
  const rows=[{...base,nr:1,direction:"intern",address:"",information:'Lage; "Nord"',notes:"Grund"},
    {...base,nr:2,direction:"aus",address:"Gemeinde",information:"Anforderung",gz:9,event_time:"2026-07-01T21:00:00Z",correction_of:1,notes:"Nachtrag"}];
  assert.deepEqual(validateJournalCsv(etbCsv(rows),"Einsatztagebuch.csv"),[
    ["1","02.07.2026","00:10:01","","","S3 – Testperson","Lage; \"Nord\"","Grund","Bezirk","Sturm"],
    ["2","02.07.2026","00:10:01","","x","S3 – Testperson → Gemeinde","Anforderung","siehe Ablage GZ 9; Ereigniszeit: 01.07.2026 23:00:00; Korrektur zu ETB 1; Nachtrag","Bezirk","Sturm"]]);
});
test("ETB Eingaben: eigenständige Information, optionaler GZ-Verweis, eindeutiger Vorgang, keine unklare Zeit",()=>{
  const valid={requestId:randomUUID(),information:"Lage",direction:"intern"};
  assert.equal(validateEtbInput(valid).information,"Lage");
  for(const bad of [{...valid,information:""},{...valid,information:"",gz:9},{...valid,direction:"ein"},{...valid,requestId:"x"},{...valid,gz:-1},{...valid,eventTime:"2026-12-03T10:01"}])assert.throws(()=>validateEtbInput(bad));
});
test("ETB DB-Fehler führt zu Rollback, niemals Erfolg ohne dauerhafte Speicherung",async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),"etb-rollback-"));
  const sql=[];
  try{
    const start=await activeFixture(dir,"test");
    const service=createEtbService({dataDir:dir,withClient:async fn=>fn({query:async q=>{sql.push(q);if(isLifecycleQuery(q))return {rows:[start]};if(q.includes("INSERT INTO public.einfo_etb"))throw new Error("disk full");if(q.includes("COALESCE(MAX(nr)"))return {rows:[{nr:2}]};return {rows:[]}}})});
    await assert.rejects(service.add({scenarioId:"test",requestId:randomUUID(),information:"Lage"},{id:1,role:"S3"}),/disk full/);
    assert.equal(sql.at(-1),"ROLLBACK");assert.ok(!sql.includes("COMMIT"));
  }finally{await fs.rm(dir,{recursive:true,force:true});}
});

test("ETB-Exporter lehnt versehentlich übergebene Geschäftsbuch-Datensätze ab",()=>{
  assert.throws(()=>etbCsv([{nr:1,id:"gz",betreff:"Meldung",information:"Meldung",history:[{action:"create",ts:1000}]}]),/Ungültige Einsatztagebuch/);
});

test("Codex P1: wartender ETB-POST wird beim Einsatzwechsel nicht in fremdem Ereignis gespeichert",async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),"etb-lifecycle-lock-"));
  let entered,release;const started=new Promise(r=>entered=r),gate=new Promise(r=>release=r);
  try{
    const config=path.join(dir,"scenario_config.json");
    await fs.writeFile(config,JSON.stringify({scenarioId:"alt"}));
    const transition=withScenarioLifecycleLock(dir,async()=>{entered();await gate;await fs.writeFile(config,JSON.stringify({scenarioId:"neu"}));});
    await started;
    const service=createEtbService({dataDir:dir,withClient:async()=>{assert.fail("Kein DB-Zugriff mit veraltetem Ereignis");}});
    const post=service.add({requestId:randomUUID(),scenarioId:"alt",information:"Alte Entscheidung"},{id:1,role:"S3"});
    const assertion=assert.rejects(post,{status:409});
    release();await transition;await assertion;
  }finally{await fs.rm(dir,{recursive:true,force:true});}
});
test("Automatische Stabsbeginn/-ende-Einträge sind pro Ereignis eindeutig und haben eigene ETB-Nummern",async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),"etb-lifecycle-"));
  const rows=[];
  const db={query:async(sql,args)=>{
    if(isLifecycleQuery(sql))return {rows:rows.filter(r=>r.scenario_id===args[0])};
    if(sql.includes("lifecycle_key=$2"))return {rows:rows.filter(r=>r.scenario_id===args[0]&&r.lifecycle_key===args[1])};
    if(sql.includes("COALESCE(MAX(nr)"))return {rows:[{nr:rows.filter(r=>r.scenario_id===args[0]).length+1}]};
    if(sql.includes("INSERT INTO public.einfo_etb")){
      const [id,scenario_id,nr,information,stab,event,actor_id,actor_name,actor_roles,request_id,payload,lifecycle_key,sender]=args;
      const row={id,scenario_id,nr,direction:"intern",address:sender,sender,information,registered_at:new Date(),stab,event,actor_id,actor_name,actor_roles,request_id,lifecycle_key,request_payload:JSON.parse(payload)};rows.push(row);return {rows:[row]};
    }
    return {rows:[]};
  }};
  try{
    const service=createEtbService({dataDir:dir,withClient:fn=>fn(db)});
    const actor={id:"chief",displayName:"Stabsleiter",roles:["LtStb"]},context={scenarioId:"einsatz-a",stab:"Bezirk",einsatztitel:"Sturm"};
    const at=new Date(Date.now()-1000).toISOString();
    await prepareStart(dir,context.scenarioId,actor,at);
    const a=await withScenarioLifecycleLock(dir,()=>service.recordLifecycleLocked("start",actor,context,at));
    assert.equal(a.entry.sender,"LtStb – Stabsleiter");assert.equal(a.entry.nr,1);assert.equal(a.entry.information,"Stabsarbeit aufgenommen");
    const replay=await withScenarioLifecycleLock(dir,()=>service.recordLifecycleLocked("start",actor,context,at));assert.equal(replay.entry.id,a.entry.id);assert.equal(replay.replay,true);
    await activateFixture(dir,context.scenarioId,a.entry,at);
    const b=await withScenarioLifecycleLock(dir,()=>service.recordLifecycleLocked("end",actor,context));assert.equal(b.entry.sender,"LtStb – Stabsleiter");assert.equal(b.entry.nr,2);assert.equal(b.entry.information,"Stabsarbeit beendet");
    await setStabStatus(dir,false);
    await prepareStart(dir,"einsatz-b",actor,at);
    const c=await withScenarioLifecycleLock(dir,()=>service.recordLifecycleLocked("start",actor,{...context,scenarioId:"einsatz-b"},at));assert.equal(c.entry.nr,1);
    assert.equal(rows.length,3);
  }finally{await fs.rm(dir,{recursive:true,force:true});}
});

test("Gezielte Übernahme bindet die stabile Einsatzstellen-ID und GZ-ID, ohne Meldungstext zu kopieren",async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),"etb-source-reference-"));
  try{
    const start=await activeFixture(dir,"current");
    await fs.writeFile(path.join(dir,"board.json"),JSON.stringify({columns:{neu:{items:[{id:"card-1",humanId:"E-01",content:"Quelltext Einsatzstelle"}]}}}));
    await fs.writeFile(path.join(dir,"protocol.json"),JSON.stringify([{id:"gz-uuid",nr:42,betreff:"Quell-Betreff",information:"Quelltext Meldung",businessContext:{scenarioId:"current"}}]));
    let saved;
    const service=createEtbService({dataDir:dir,withBoardLock:fn=>fn(),withClient:fn=>fn({query:async(sql,args)=>{
      if(isLifecycleQuery(sql))return {rows:[start]};
      if(sql.includes("COALESCE(MAX(nr)"))return {rows:[{nr:1}]};
      if(sql.includes("INSERT INTO public.einfo_etb")){
        saved=args;
        return {rows:[{id:args[0],nr:args[2],information:args[6],gz_id:args[9],incident_id:args[18],incident_label:args[19],sender:args[20]}]};
      }
      return {rows:[]};
    }})});
    const input={requestId:randomUUID(),scenarioId:"current",information:"Fachliche Entscheidung",direction:"intern",gz:42,gzId:"gz-uuid",incidentId:"card-1"};
    const actor={id:"user",role:"S3"};
    const result=await service.add(input,actor);
    assert.deepEqual(result.entry,{id:saved[0],nr:1,information:"Fachliche Entscheidung",gz_id:"gz-uuid",incident_id:"card-1",incident_label:"E-01",sender:"S3 – user"});
    assert.ok(!JSON.stringify(saved).includes("Quelltext"));
    const outgoing=await service.add({...input,requestId:randomUUID(),direction:"aus",address:"Gemeinde"},actor);
    assert.equal(outgoing.entry.sender,"S3 – user");assert.equal(saved[5],"Gemeinde");
    const incoming=await service.add({...input,requestId:randomUUID(),direction:"ein",address:"FF Himmelberg"},actor);
    assert.equal(incoming.entry.sender,"FF Himmelberg");assert.equal(saved[5],"FF Himmelberg");
    await assert.rejects(service.add({...input,requestId:randomUUID(),incidentId:"falsch"},actor),{status:404});
    await assert.rejects(service.add({...input,requestId:randomUUID(),gzId:"falsch"},actor),{status:404});
    assert.equal(JSON.parse(await fs.readFile(path.join(dir,"protocol.json"),"utf8")).length,1);
  }finally{await fs.rm(dir,{recursive:true,force:true});}
});

test("ETB Absender: Altbestand und ursprüngliche Quelle statt bestätigendem Bearbeiter",()=>{
  assert.equal(etbActorSender({id:"u",displayName:"Anna",role:"S3",roles:["S3"]}),"S3 – Anna");
  assert.equal(etbSender({direction:"intern",actor_name:"Leitung",actor_roles:["LtStb"]}),"LtStb – Leitung");
  assert.equal(etbSender({direction:"ein",address:"Feuerwehr",actor_name:"Meldestelle"}),"Feuerwehr");
  assert.equal(etbSender({direction:"intern",source_mode:"proposal",actor_name:"S3",request_payload:{rule:"incident.created",notes:"Quelle: Lage_log.csv; erfasst von S2"}}),"S2");
  assert.equal(etbSender({direction:"intern",actor_name:"",actor_roles:[],actor_id:""}),"Absender nicht erfasst");
  assert.equal(etbSender({direction:"intern",sender:"EinsatzInfo",actor_name:"S3"}),"EinsatzInfo");
});

test("ETB: technische Quellenhinweise bleiben intern; fachliche Anmerkungen bleiben im Export",()=>{
  const source="Quelle: Aufg_log_S2.csv; erfasst von MAIL-AUTO";
  const row={nr:1,registered_at:"2026-12-03T08:00:00Z",direction:"intern",sender:"MAIL-AUTO",information:"Aufgabe",source_mode:"proposal",request_payload:{notes:source},notes:source+"; Fachlicher Grund"};
  assert.equal(etbDisplayNotes(row),"Fachlicher Grund");
  assert.equal(etbDisplayNotes({...row,notes:source}),"");
  assert.match(etbCsv([row]),/Fachlicher Grund/);
  assert.doesNotMatch(etbCsv([row]),/Bestätigter ETB-Vorschlag|Quelle: Aufg_log/);
  assert.equal(etbDisplayNotes({...row,source_mode:null}),row.notes);
  assert.equal(etbDisplayNotes({...row,revision:1,notes:"Neue Anmerkung"}),"Neue Anmerkung");
});
test("ETB: Bearbeitung behält Nummer und Urheberschaft, historisiert Änderungen und schützt vor veralteter Revision",async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),"etb-edit-"));
  try{
    const start=await activeFixture(dir,"exercise");
    const id=randomUUID();
    let row={id,scenario_id:"exercise",revision:0,revision_history:[],nr:1,registered_at:"2026-12-03T08:00:00Z",direction:"intern",sender:"S2",address:"S2",
      information:"Alt",notes:"Quelle: Lage_log.csv; erfasst von S2; Notiz",request_payload:{notes:"Quelle: Lage_log.csv; erfasst von S2"},source_mode:"proposal",actor_id:"original",gz:42};
    let writes=0;
    const db={query:async(sql,args=[])=>{
      if(isLifecycleQuery(sql))return {rows:[start]};
      if(sql.includes("WHERE scenario_id=$1 AND id=$2 FOR UPDATE"))return {rows:args[1]===id?[row]:[]};
      if(sql.startsWith("UPDATE public.einfo_etb\n")){
        writes++;
        row={...row,direction:args[2],sender:args[3],address:args[4],information:args[5],notes:args[6],event_time:args[7],revision:row.revision+1,
          revision_history:[...row.revision_history,...JSON.parse(args[8])]};
        return {rows:[row]};
      }
      return {rows:[]};
    }};
    const service=createEtbService({dataDir:dir,withClient:fn=>fn(db)});
    const editor={id:"editor",displayName:"S3 Test",roles:["S3"]};
    const input={scenarioId:"exercise",revision:0,direction:"aus",sender:"S3",address:"Gemeinde",information:"Neu",notes:"Anmerkung",eventTime:"2026-12-03T10:00:00Z"};
    const {entry}=await service.edit(id,input,editor);
    assert.equal(entry.nr,1);assert.equal(entry.actor_id,"original");assert.equal(entry.gz,42);assert.equal(entry.registered_at,"2026-12-03T08:00:00Z");
    assert.equal(entry.revision,1);assert.equal(entry.information,"Neu");assert.equal(entry.revision_history[0].before.information,"Alt");assert.equal(entry.revision_history[0].before.notes,"Notiz");
    assert.equal(entry.revision_history[0].actor_id,"editor");assert.equal(entry.revision_history[0].after.sender,"S3");
    await assert.rejects(service.edit(id,input,editor),{status:409});
    await assert.rejects(service.edit(id,{...input,revision:1,sender:""},editor),{status:400});
    await assert.rejects(service.edit(id,{...input,revision:1,scenarioId:"other"},editor),{status:409});
    await service.edit(id,{...input,revision:1},editor);assert.equal(writes,1);
  }finally{await fs.rm(dir,{recursive:true,force:true});}
});

test("ETB: alle normalen Schreibpfade bei fehlendem/ungültigem Status, Pending, Ende und falscher Generation gesperrt", async t => {
  const user={id:"s3",role:"S3"};
  for (const state of ["missing","invalid","inactive","pending","ended-file","ended-core","wrong-generation"]) {
    await t.test(state, async()=>{
      const dir=await fs.mkdtemp(path.join(os.tmpdir(),"etb-closed-"));
      try {
        const start=await activeFixture(dir,"exercise");
        const status=path.join(dir,"conf","stab_status.json");
        if(state==="missing")await fs.unlink(status);
        if(state==="invalid")await fs.writeFile(status,"{");
        if(state==="inactive")await fs.writeFile(status,JSON.stringify({active:false}));
        if(state==="pending")await prepareStart(dir,"exercise",user);
        if(state==="ended-file")await setStabStatus(dir,false);
        if(state==="wrong-generation")await setStabStatus(dir,true,{scenarioId:"exercise",generation:randomUUID(),startedAt:start.registered_at});
        const rows=state==="ended-core"?[start,{id:randomUUID(),lifecycle_key:"end"}]:[start];
        const db={query:async(q)=>{
          assert.doesNotMatch(q,/\b(?:INSERT|UPDATE|DELETE|TRUNCATE)\b/i);
          if(isLifecycleQuery(q))return {rows};
          if(q.includes("SELECT id,scenario_id,nr"))return {rows:[{id:start.id,scenario_id:"exercise",nr:1}]};
          return {rows:[]};
        }};
        const service=createEtbService({dataDir:dir,withClient:async fn=>fn(db),withConfigClient:async()=>assert.fail("Inaktive Automatik braucht keinen Config-Zugriff")});
        const input={scenarioId:"exercise",information:"test",requestId:randomUUID(),sender:"S3",revision:0};
        assert.equal(await service.writable(),false);
        await assert.rejects(service.add(input,user),{status:409});
        await assert.rejects(service.edit(start.id,input,user),{status:409});
        for (const decision of ["accept","reject"])await assert.rejects(service.decide({scenarioId:"exercise",sourceKey:"test",decision,notes:"test"},user),{status:409});
        await assert.rejects(service.withAttachmentEntry(start.id,"exercise",()=>assert.fail("Kein Anhangsschreiben"),{write:true}),{status:409});
        assert.equal(await service.withAttachmentEntry(start.id,"exercise",row=>row.nr),1);
        assert.equal((await service.sync()).processed,0);
      }finally{await fs.rm(dir,{recursive:true,force:true});}
    });
  }
});
