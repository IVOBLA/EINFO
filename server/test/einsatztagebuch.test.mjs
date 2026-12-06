import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {etbCsv,validateEtbInput,etbSender,etbActorSender,etbDisplayNotes} from "../utils/einsatztagebuch.mjs";
import {validateJournalCsv} from "../../e2e/support/journal-integrity.mjs";
import {sqlEtbFixture} from "./fixtures/etbSql.mjs";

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
test("ETB DB-Fehler wird aus der Core-Transaktion propagiert",async()=>{
  const {service,scope,calls}=sqlEtbFixture({query(sql){
    if(sql.includes("INSERT INTO public.einfo_etb"))throw new Error("disk full");
  }});
  await assert.rejects(service.add({scenarioId:scope.id,requestId:randomUUID(),information:"Lage"},{id:1,role:"S3"},scope),/disk full/);
  assert.ok(calls.some(([sql])=>sql.includes("INSERT INTO public.einfo_etb")));
  // The real PostgreSQL integration test verifies transaction rollback.
});

test("ETB-Exporter lehnt versehentlich übergebene Geschäftsbuch-Datensätze ab",()=>{
  assert.throws(()=>etbCsv([{nr:1,id:"gz",betreff:"Meldung",information:"Meldung",history:[{action:"create",ts:1000}]}]),/Ungültige Einsatztagebuch/);
});

test("Wartender ETB-POST wird nach SQL-Einsatzwechsel nicht gespeichert",async()=>{
  const old={id:"alt",generation:randomUUID()};
  let release;const gate=new Promise(r=>release=r);
  const {service,calls}=sqlEtbFixture({id:"neu",beforeTransaction:()=>gate});
  const post=service.add({requestId:randomUUID(),scenarioId:old.id,information:"Alte Entscheidung"},{id:1,role:"S3"},old);
  const assertion=assert.rejects(post,{status:409});
  release();await assertion;
  assert.ok(!calls.some(([sql])=>sql.includes("INSERT INTO")));
});

test("Gezielte SQL-Übernahme bindet Einsatzstellen-ID und GZ-ID ohne Quelltext",async()=>{
  const incidentId=randomUUID(),gzId=randomUUID();let saved;
  const {service,scope}=sqlEtbFixture({id:"current",query(sql,args){
    if(sql.includes("FROM public.incidents i")&&sql.includes("ORDER BY c.sort_order"))return {rows:args[2]===incidentId?[{id:incidentId,human_id:1,card_kind:"incident",column_id:"neu",origin:"import",title:"Quelltext Einsatzstelle",assigned_unit_ids:[],ever_unit_ids:[],closed_personnel:null,active_direct_units:0,active_direct_personnel:0,active_section_units:null,active_section_personnel:null,closed_direct_units:null,closed_section_units:null,closed_section_personnel:null}]:[]};
    if(sql.includes("FROM public.protocol_entries e WHERE"))return {rows:[{id:gzId,gz:42,print_count:0,revision:0,content:"Quelltext Meldung"}]};
    if(sql.includes("INSERT INTO public.einfo_etb")){
      saved=args;return {rows:[{id:args[0],nr:args[2],information:args[6],gz_id:args[9],incident_id:args[18],incident_label:args[19],sender:args[20]}]};
    }
  }});
  const input={requestId:randomUUID(),scenarioId:scope.id,information:"Fachliche Entscheidung",direction:"intern",gz:42,gzId,incidentId};
  const actor={id:"user",role:"S3"};
  const result=await service.add(input,actor,scope);
  assert.deepEqual(result.entry,{id:saved[0],nr:2,information:"Fachliche Entscheidung",gz_id:gzId,incident_id:incidentId,incident_label:"E-1",sender:"S3 – user"});
  assert.ok(!JSON.stringify(saved).includes("Quelltext"));
  const outgoing=await service.add({...input,requestId:randomUUID(),direction:"aus",address:"Gemeinde"},actor,scope);
  assert.equal(outgoing.entry.sender,"S3 – user");assert.equal(saved[5],"Gemeinde");
  const incoming=await service.add({...input,requestId:randomUUID(),direction:"ein",address:"FF Himmelberg"},actor,scope);
  assert.equal(incoming.entry.sender,"FF Himmelberg");assert.equal(saved[5],"FF Himmelberg");
  await assert.rejects(service.add({...input,requestId:randomUUID(),incidentId:randomUUID()},actor,scope),{status:404});
  await assert.rejects(service.add({...input,requestId:randomUUID(),gzId:randomUUID()},actor,scope),{status:404});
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
    const id=randomUUID();
    let row={id,scenario_id:"exercise",revision:0,revision_history:[],nr:1,registered_at:"2026-12-03T08:00:00Z",direction:"intern",sender:"S2",address:"S2",
      information:"Alt",notes:"Quelle: Lage_log.csv; erfasst von S2; Notiz",request_payload:{notes:"Quelle: Lage_log.csv; erfasst von S2"},source_mode:"proposal",actor_id:"original",gz:42};
    let writes=0;
    const {service,scope}=sqlEtbFixture({id:"exercise",query(sql,args=[]){
      if(sql.includes("WHERE scenario_id=$1 AND id=$2 FOR UPDATE"))return {rows:args[1]===id?[row]:[]};
      if(sql.startsWith("UPDATE public.einfo_etb\n")){
        writes++;
        row={...row,direction:args[2],sender:args[3],address:args[4],information:args[5],notes:args[6],event_time:args[7],revision:row.revision+1,
          revision_history:[...row.revision_history,...JSON.parse(args[8])]};
        return {rows:[row]};
      }
    }});
    const editor={id:"editor",displayName:"S3 Test",roles:["S3"]};
    const input={scenarioId:"exercise",revision:0,direction:"aus",sender:"S3",address:"Gemeinde",information:"Neu",notes:"Anmerkung",eventTime:"2026-12-03T10:00:00Z"};
    const {entry}=await service.edit(id,input,editor,scope);
    assert.equal(entry.nr,1);assert.equal(entry.actor_id,"original");assert.equal(entry.gz,42);assert.equal(entry.registered_at,"2026-12-03T08:00:00Z");
    assert.equal(entry.revision,1);assert.equal(entry.information,"Neu");assert.equal(entry.revision_history[0].before.information,"Alt");assert.equal(entry.revision_history[0].before.notes,"Notiz");
    assert.equal(entry.revision_history[0].actor_id,"editor");assert.equal(entry.revision_history[0].after.sender,"S3");
    await assert.rejects(service.edit(id,input,editor,scope),{status:409});
    await assert.rejects(service.edit(id,{...input,revision:1,sender:""},editor,scope),{status:400});
    await assert.rejects(service.edit(id,{...input,revision:1,scenarioId:"other"},editor,scope),{status:409});
    await service.edit(id,{...input,revision:1},editor,scope);assert.equal(writes,1);
});

test("ETB: SQL-Schreibpfade bei fehlendem/ungültigem Status, Ende und falscher Generation gesperrt",async t=>{
  const user={id:"s3",role:"S3"};
  for(const mode of ["missing-state","invalid-state","inactive","ended","missing-start","ended-core","wrong-generation"]){
    await t.test(mode,async()=>{
      const {service,scope,start,calls}=sqlEtbFixture({id:"exercise",mode});
      const status=["missing-state","invalid-state"].includes(mode)?503:409;
      const input={scenarioId:scope.id,information:"test",requestId:randomUUID(),sender:"S3",revision:0};
      if(status===503)await assert.rejects(service.writable(),{status});else assert.equal(await service.writable(),false);
      await assert.rejects(service.add(input,user,scope),{status});
      await assert.rejects(service.edit(start.id,input,user,scope),{status});
      for(const decision of ["accept","reject"])await assert.rejects(service.decide({scenarioId:scope.id,sourceKey:"test",decision,notes:"test"},user,scope),{status});
      await assert.rejects(service.withAttachmentEntry(start.id,scope.id,()=>assert.fail("Kein Anhangsschreiben"),{write:true,scope}),{status});
      if(status===503)await assert.rejects(service.sync(),{status});
      else{
        assert.equal(await service.withAttachmentEntry(start.id,scope.id,row=>row.nr),1);
        assert.equal((await service.sync()).processed,0);
      }
      assert.ok(!calls.some(([sql])=>/\b(?:INSERT|UPDATE|DELETE|TRUNCATE)\b/.test(sql)));
    });
  }
});
