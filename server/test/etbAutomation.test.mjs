import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import {ETB_RULES,DEFAULT_ETB_RULES,validateRules,messageEvents,auditEvents,collectEtbEvents,scenarioStartTime} from "../utils/etbAutomation.mjs";
import {createEtbService,etbCsv} from "../utils/einsatztagebuch.mjs";
import { BOARD_LOG_HEADERS } from "../utils/boardTransaction.mjs";
import {AUFG_HEADERS,buildAufgabenLog} from "../utils/aufgabenLog.mjs";
import {formatAuditRow} from "../auditLog.mjs";
import {activeFixture,prepareStart,activateFixture,isLifecycleQuery} from "./fixtures/etbLifecycle.mjs";
import {setStabStatus} from "../utils/stabStatus.mjs";

const start=Date.now()-10000;
const message=(scenarioId="exercise")=>{
  const after={infoTyp:"Lage",information:"Tiebel steigt",anvon:"FF Himmelberg",uebermittlungsart:{ein:true}};
  return {id:"gz-1",nr:1,businessContext:{scenarioId},history:[
    {action:"create",ts:start+1000,by:"MS",after},
    {action:"print",ts:start+2000,after},
    {action:"update",ts:start+3000,changes:[{path:"massnahmen"}],after},
    {action:"update",ts:start+4000,changes:[{path:"information"}],after:{...after,information:"Straße gesperrt"}}
  ]};
};
test("ETB-Regelwerk ist vollständig, strikt und standardmäßig bestätigungspflichtig",()=>{
  assert.deepEqual(validateRules(DEFAULT_ETB_RULES),DEFAULT_ETB_RULES);
  assert.ok(Object.values(DEFAULT_ETB_RULES).every(v=>v==="proposal"));
  assert.throws(()=>validateRules({...DEFAULT_ETB_RULES,unknown:"auto"}),{status:400});
  assert.throws(()=>validateRules({...DEFAULT_ETB_RULES,"message.in":"anything"}),{status:400});
  const {["message.in"]:removed,...partial}=DEFAULT_ETB_RULES;
  assert.throws(()=>validateRules(partial),{status:400});
});
test("Nur relevante Meldungsereignisse des aktuellen Einsatzes, stabile Schlüssel und GZ",()=>{
  const events=messageEvents([message(),message("other")],"exercise",start);
  assert.deepEqual(events.map(e=>e.rule),["message.in","message.changed"]);
  assert.equal(events[0].sender,"FF Himmelberg");assert.equal(events[1].sender,"FF Himmelberg");assert.equal(events[0].gzId,"gz-1");assert.equal(events[0].gz,1);
  assert.notEqual(events[0].key,events[1].key);
  assert.deepEqual(messageEvents([message()],"exercise",start),events);
});
test("Lage und Aufgaben: fachliche Ereignisse, keine Sortierung oder Duplikate beim Replay",()=>{
  const row=formatAuditRow(BOARD_LOG_HEADERS,{Aktion:"Einsatz erstellt",Einsatz:"Keller",InternID:"abc",EinsatzID:"E1"},null);
  const ignored=formatAuditRow(BOARD_LOG_HEADERS,{Aktion:"Einsatz bearbeitet",Einsatz:"Keller",InternID:"abc"},null);
  const csv=BOARD_LOG_HEADERS.join(";")+"\n"+row+ignored+row;
  const events=auditEvents(csv,"Lage_log.csv",start);
  assert.equal(events.length,2);assert.notEqual(events[0].key,events[1].key);assert.equal(events[0].incidentId,"abc");
  assert.deepEqual(auditEvents(csv,"Lage_log.csv",start),events);
  const task=AUFG_HEADERS.join(";")+"\n"+formatAuditRow(AUFG_HEADERS,{Aktion:"Status geändert",Titel:"Pumpen",ID:"task","Von Status":"Neu","Nach Status":"Erledigt"},null);
  assert.equal(auditEvents(task,"Aufg_log_S3.csv",start)[0].rule,"task.completed");
});
test("Quellen-Replay nach Ausfall und serverseitige Bestätigung genau einmal",async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),"etb-auto-"));
  const proposals=new Map(),entries=[],user={id:"s3",role:"S3",displayName:"S3"};
  const rules={...DEFAULT_ETB_RULES,"message.changed":"auto"};
  let unavailable=true, lifecycle;
  const db={query:async(sql,args=[])=>{
    if(isLifecycleQuery(sql))return {rows:[lifecycle]};
    if(sql.startsWith("SELECT rules"))assert.fail("ETB-Regeln dürfen nicht aus Core gelesen werden");
    if(sql.startsWith("SELECT source_key FROM"))return {rows:[...proposals.keys()].map(source_key=>({source_key}))};
    if(sql.startsWith("INSERT INTO public.einfo_etb_candidates")){
      const inserted=JSON.parse(args[1]).filter(row=>!proposals.has(row.source_key));
      for(const row of inserted)proposals.set(row.source_key,row);
      return {rows:inserted,rowCount:inserted.length};
    }
    if(sql.startsWith("INSERT INTO public.einfo_etb\n")&&sql.includes("jsonb_to_recordset")){
      const inserted=JSON.parse(args[1]).map(({payload,source_key,sender})=>({nr:entries.length+2,information:payload.information,notes:"",gz:payload.gz,gz_id:payload.gzId,actor_id:"ETB-AUTOMATION",source_key,source_mode:"auto",sender}));
      entries.push(...inserted);return {rows:inserted};
    }
    if(sql.startsWith("UPDATE public.einfo_etb_candidates c")){
      const rows=JSON.parse(args[1]);for(const row of rows)proposals.get(row.source_key).etb_nr=row.nr;return {rowCount:rows.length};
    }
    if(sql.includes("COALESCE(MAX(nr)"))return {rows:[{nr:entries.length+2}]};
    if(sql.startsWith("INSERT INTO public.einfo_etb\n")){
      const entry={nr:args[2],information:args[6],notes:args[7],gz:args[8],gz_id:args[9],actor_id:args[12],source_key:args[19],source_mode:args[20],sender:args[21]};
      entries.push(entry);return {rows:[entry]};
    }
    if(sql.startsWith("UPDATE public.einfo_etb_candidates SET etb_nr")){proposals.get(args[1]).etb_nr=args[2];return {rows:[]};}
    if(sql.startsWith("SELECT status,payload FROM public.einfo_etb_candidates"))return {rows:[proposals.get(args[1])].filter(Boolean)};
    if(sql.startsWith("UPDATE public.einfo_etb_candidates SET status")){Object.assign(proposals.get(args[1]),{status:args[2],decided_by:args[3]});return {rows:[]};}
    return {rows:[]};
  }};
  try {
    lifecycle=await activeFixture(dir,"exercise",start);
    await fs.writeFile(path.join(dir,"protocol.json"),JSON.stringify([message()]));
    const service=createEtbService({dataDir:dir,withClient:async fn=>{if(unavailable)throw Error("DB offline");return fn(db);},withConfigClient:fn=>fn({query:async()=>({rows:[{rules,version:1}]})})});
    await assert.rejects(service.sync(),/offline/);
    unavailable=false;
    assert.equal((await service.sync()).processed,2);
    assert.equal((await service.sync()).processed,0);
    assert.equal(entries.length,1);assert.equal(entries[0].source_mode,"auto");assert.equal(entries[0].sender,"FF Himmelberg");
    const candidate=[...proposals.values()].find(p=>p.status==="pending");
    const decision={scenarioId:"exercise",sourceKey:candidate.source_key,decision:"accept",information:"S3: Lage bestätigt",notes:"Grund"};
    await assert.rejects(service.decide({...decision,scenarioId:"old"},user),{status:409});
    await service.decide(decision,user);
    await assert.rejects(service.decide(decision,user),{status:409});
    assert.equal(entries.length,2);assert.equal(entries[1].actor_id,"s3");assert.equal(entries[1].sender,"FF Himmelberg");assert.equal(entries[1].information,"S3: Lage bestätigt");
    assert.equal(entries[1].notes,"Grund");
    assert.doesNotMatch(etbCsv([{...entries[1],registered_at:new Date(),direction:"ein",address:"FF"}]),/Bestätigter ETB-Vorschlag|Quelle:/);
  }finally{await fs.rm(dir,{recursive:true,force:true});}
});

test("Ohne bestätigten Start keine Nachträge; bei aktiver Generation nur Ereignisse seit Aktivierung",async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),"etb-existing-"));
  const records=new Map(), scenarioId="scenario_"+start;
  let lifecycle=[];
  const db={query:async(sql,args=[])=>{
    if(isLifecycleQuery(sql))return {rows:lifecycle};
    if(sql.startsWith("SELECT rules"))assert.fail("ETB-Regeln dürfen nicht aus Core gelesen werden");
    if(sql.startsWith("SELECT source_key FROM"))return {rows:[...records.keys()].map(source_key=>({source_key}))};
    if(sql.startsWith("INSERT INTO public.einfo_etb_candidates")){
      const rows=JSON.parse(args[1]);for(const row of rows)records.set(row.source_key,row.payload);
      return {rowCount:rows.length,rows};
    }
    if(sql.startsWith("INSERT INTO public.einfo_etb\n"))assert.fail("Kein erfundener Stabsbeginn/automatischer Eintrag im Vorschlagsmodus");
    return {rows:[]};
  }};
  const stamp=ms=>{
    const d=new Date(ms), p=n=>String(n).padStart(2,"0");
    return p(d.getDate())+"."+p(d.getMonth()+1)+"."+d.getFullYear()+"  "+p(d.getHours())+":"+p(d.getMinutes())+":"+p(d.getSeconds());
  };
  const imported=(id,ms)=>formatAuditRow(BOARD_LOG_HEADERS,{Zeitpunkt:stamp(ms),Aktion:"Einsatz erstellt (Auto-Import)",Einsatz:"Keller",InternID:id,EinsatzID:"E-"+id},null);
  try{
    await fs.writeFile(path.join(dir,"scenario_config.json"),JSON.stringify({scenarioId,einsatztitel:"Testlauf"}));
    await fs.writeFile(path.join(dir,"protocol.json"),JSON.stringify([message(scenarioId),message("foreign-scenario")]));
    await fs.writeFile(path.join(dir,"Lage_log.csv"),BOARD_LOG_HEADERS.join(";")+"\n"+imported("old",start-10000)+imported("new",start+3000));
    const service=createEtbService({dataDir:dir,withClient:fn=>fn(db),withConfigClient:fn=>fn({query:async()=>({rows:[{rules:DEFAULT_ETB_RULES,version:1}]})})});
    assert.equal(scenarioStartTime(scenarioId),start);
    assert.equal(scenarioStartTime("opaque-id"),null);
    assert.equal(scenarioStartTime("scenario_"+(Date.now()+600000)),null);
    const inactive=await service.sync();
    assert.equal(inactive.status,"inactive");assert.equal(inactive.processed,0);assert.equal(records.size,0);
    lifecycle=[await activeFixture(dir,scenarioId,start)];
    const first=await service.sync();
    assert.equal(first.status,"active");assert.equal(first.processed,3);
    const all=[...records.values()];
    assert.equal(all.filter(e=>e.rule==="incident.created").length,1);
    assert.equal(all.find(e=>e.rule==="incident.created").incidentId,"new");assert.equal(all.find(e=>e.rule==="incident.created").sender,"Auto-Import");
    assert.equal(all.filter(e=>e.rule==="message.in").length,1);
    assert.equal((await service.sync()).processed,0);
    lifecycle.push({lifecycle_key:"end",registered_at:new Date()});
    await fs.appendFile(path.join(dir,"Lage_log.csv"),imported("after-end",Date.now()));
    assert.equal((await service.sync()).status,"ended");
    assert.equal(records.size,3);
  }finally{await fs.rm(dir,{recursive:true,force:true});}
});
test("Undatiertes Szenario: ausschließlich explizit zugeordnete Meldungen, keine fremden ungebundenen Journale",async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),"etb-opaque-"));
  try{
    await fs.writeFile(path.join(dir,"protocol.json"),JSON.stringify([message("opaque"),message("foreign")]));
    const row=formatAuditRow(BOARD_LOG_HEADERS,{Aktion:"Einsatz erstellt (Auto-Import)",Einsatz:"Keller",InternID:"foreign"},null);
    await fs.writeFile(path.join(dir,"Lage_log.csv"),BOARD_LOG_HEADERS.join(";")+"\n"+row);
    const events=await collectEtbEvents(dir,{scenarioId:"opaque"},null,()=>assert.fail("Keine ungebundenen Journale lesen"));
    assert.equal(events.length,2);assert.ok(events.every(e=>e.rule.startsWith("message.")));
  }finally{await fs.rm(dir,{recursive:true,force:true});}
});

test("Ausgehende Meldung: ursprünglicher Erfasser und Empfänger bleiben getrennt",()=>{
  const record=message();
  record.history=[{...record.history[0],after:{...record.history[0].after,anvon:"S3",ergehtAnText:"Gemeinde",uebermittlungsart:{aus:true},meta:{createdByRole:"S3"}}}];
  const [event]=messageEvents([record],"exercise",start);
  assert.equal(event.sender,"S3 – MS");
  assert.equal(event.address,"Gemeinde");
});

test("Ausgehende ETB-Ereignisse verwenden historische interne und externe Empfänger",()=>{
  const after={infoTyp:"Auftrag", information:"Pumpen", anvon:"S3", createdBy:"Stab",
    uebermittlungsart:{aus:true}, ergehtAn:["S2","S2"], ergehtAnText:"FF Feldkirchen"};
  const h=(action,offset,state,changes=[])=>({action,ts:start+offset,by:"Stab",after:state,changes});
  const record={id:"gz-out",nr:4,businessContext:{scenarioId:"exercise"},ergehtAn:["Heute"],history:[
    h("create",1000,after),
    h("update",2000,{...after,ergehtAn:["S4"],ergehtAnText:"Gemeinde"},[{path:"ergehtAnText"}]),
    h("update",3000,{...after,ergehtAn:[],ergehtAnText:""},[{path:"ergehtAn"}]),
    h("update",4000,{...after,anvon:"FF Gnesau",uebermittlungsart:{ein:true}},[{path:"uebermittlungsart.ein"}]),
    h("update",5000,{...after,anvon:"FF Gnesau",uebermittlungsart:{ein:true},ergehtAn:["S1"]},[{path:"ergehtAn"}])
  ]};
  const events=messageEvents([record],"exercise",start);
  assert.deepEqual(events.map(e=>[e.rule,e.direction,e.address]),[
    ["message.out","aus","S2, FF Feldkirchen"],
    ["message.changed","aus","S4, Gemeinde"],
    ["message.changed","ein","FF Gnesau"]
  ]);
  assert.equal(events[0].sender,"Stab");
  assert.equal(events[2].sender,"FF Gnesau");
});

test("Stabsbeginn bleibt nach Verschieben und Löschen der sichtbaren Ereigniszeit unverändert",async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),"etb-immutable-start-"));
  const candidates=new Map(), scenarioId="exercise";
  const original=new Date(start).toISOString();
  const registered=new Date(start+8000).toISOString();
  let row;
  const db={query:async(sql,args=[])=>{
    if(sql.includes("lifecycle_key=$2"))return {rows:row?[row]:[]};
    if(sql.includes("COALESCE(MAX(nr)"))return {rows:[{nr:1}]};
    if(sql.includes("INSERT INTO public.einfo_etb\n")){
      const [id,scenario_id,nr,information,stab,event,actor_id,actor_name,actor_roles,request_id,payload,lifecycle_key,sender,event_time]=args;
      row={id,scenario_id,nr,information,stab,event,actor_id,actor_name,actor_roles,request_id,request_payload:JSON.parse(payload),lifecycle_key,sender,
        event_time,registered_at:registered,direction:"intern",address:sender,notes:"",revision:0,revision_history:[]};
      return {rows:[row]};
    }
    if(sql.includes("WHERE scenario_id=$1 AND id=$2 FOR UPDATE"))return {rows:[row]};
    if(sql.startsWith("UPDATE public.einfo_etb\n")){
      row={...row,direction:args[2],sender:args[3],address:args[4],information:args[5],notes:args[6],event_time:args[7],revision:row.revision+1,
        revision_history:[...row.revision_history,...JSON.parse(args[8])]};
      return {rows:[row]};
    }
    if(isLifecycleQuery(sql))return {rows:[row]};
    if(sql.startsWith("SELECT rules"))assert.fail("ETB-Regeln dürfen nicht aus Core gelesen werden");
    if(sql.startsWith("SELECT source_key FROM"))return {rows:[...candidates.keys()].map(source_key=>({source_key}))};
    if(sql.startsWith("INSERT INTO public.einfo_etb_candidates")){
      const rows=JSON.parse(args[1]);for(const row of rows)candidates.set(row.source_key,row.payload);
      return {rowCount:rows.length,rows};
    }
    return {rows:[]};
  }};
  try{
    await fs.writeFile(path.join(dir,"scenario_config.json"),JSON.stringify({scenarioId}));
    // One pre-start record; two valid messages were written before delayed DB registration.
    const old=message(scenarioId);old.id="old";old.nr=2;old.history=[{...old.history[0],ts:start-2000}];
    await fs.writeFile(path.join(dir,"protocol.json"),JSON.stringify([old,message(scenarioId)]));
    const service=createEtbService({dataDir:dir,withClient:fn=>fn(db),withConfigClient:fn=>fn({query:async()=>({rows:[{rules:DEFAULT_ETB_RULES,version:1}]})})});
    const user={id:"chief",displayName:"Stab",roles:["LTSTB"]};
    await prepareStart(dir,scenarioId,user,original);
    await service.recordLifecycleLocked("start",user,{scenarioId},original);
    await activateFixture(dir,scenarioId,row,original);
    assert.equal(row.request_payload.lifecycleStartedAt,original);
    const input={scenarioId,direction:"intern",sender:row.sender,information:row.information,notes:""};
    for(const eventTime of [new Date(start+6000).toISOString(),new Date(start-6000).toISOString(),null]){
      await service.edit(row.id,{...input,revision:row.revision,eventTime},user);
      assert.equal(row.event_time,eventTime);
      assert.equal(row.request_payload.lifecycleStartedAt,original);
      candidates.clear();
      assert.equal((await service.sync()).processed,2);
      assert.ok([...candidates.values()].every(c=>c.gzId==="gz-1"));
    }
    // An old row without immutable generation metadata cannot authorize writes.
    row.request_payload={kind:"start"};
    candidates.clear();
    assert.equal((await service.sync()).processed,0);
    assert.equal((await service.sync()).status,"inactive");

  }finally{await fs.rm(dir,{recursive:true,force:true});}
});

test("Aufgabenabschluss per Drag-and-drop und Statusbutton, jedoch keine reine Umsortierung",()=>{
  const row=(id,action,fromStatus,toStatus)=>formatAuditRow(AUFG_HEADERS,buildAufgabenLog({
    role:"S3",action,item:{id,title:"Aufgabe "+id},fromStatus,toStatus
  }),null);
  const csv=AUFG_HEADERS.join(";")+"\n"+[
    row("dnd","reorder","In Bearbeitung","Erledigt"),
    row("dnd-neu","reorder","Neu","Erledigt"),
    row("button","status","In Bearbeitung","Erledigt"),
    row("same","reorder","Erledigt","Erledigt"),
    row("reopen","reorder","Erledigt","In Bearbeitung"),
    row("wip","reorder","Neu","In Bearbeitung"),
    row("unknown","reorder","","Erledigt")
  ].join("");
  const events=auditEvents(csv,"Aufg_log_S3.csv",start);
  assert.deepEqual(events.map(e=>[e.rule,e.sourceId]),[
    ["task.completed","dnd"],["task.completed","dnd-neu"],["task.completed","button"]
  ]);
  assert.equal(new Set(events.map(e=>e.key)).size,3);
  assert.deepEqual(auditEvents(csv,"Aufg_log_S3.csv",start),events);
});

test("ETB verarbeitet und bestätigt Journalereignisse aus der ersten aktiven Sekunde",async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),"etb-first-second-"));
  const boundary=Math.floor(start/1000)*1000+750;
  const scenarioId="exercise",candidates=new Map(),entries=[];
  let lifecycle;
  const db={query:async(sql,args=[])=>{
    if(isLifecycleQuery(sql))return {rows:[lifecycle]};
    if(sql.startsWith("SELECT source_key FROM"))return {rows:[...candidates.keys()].map(source_key=>({source_key}))};
    if(sql.startsWith("INSERT INTO public.einfo_etb_candidates")){
      const rows=JSON.parse(args[1]);for(const row of rows)candidates.set(row.source_key,row);
      return {rowCount:rows.length,rows};
    }
    if(sql.startsWith("INSERT INTO public.einfo_etb\n")&&sql.includes("jsonb_to_recordset")){
      const inserted=JSON.parse(args[1]).map(({payload,source_key})=>({nr:entries.length+2,incident_id:payload.incidentId,source_mode:"auto",event_time:payload.eventTime,source_key}));
      entries.push(...inserted);return {rows:inserted};
    }
    if(sql.startsWith("UPDATE public.einfo_etb_candidates c")){
      const rows=JSON.parse(args[1]);for(const row of rows)candidates.get(row.source_key).etb_nr=row.nr;return {rowCount:rows.length};
    }
    if(sql.includes("COALESCE(MAX(nr)"))return {rows:[{nr:entries.length+2}]};
    if(sql.startsWith("INSERT INTO public.einfo_etb\n")){
      const entry={nr:args[2],incident_id:args[17],source_mode:args[20],event_time:args[3]};
      entries.push(entry);return {rows:[entry]};
    }
    if(sql.startsWith("SELECT status,payload FROM public.einfo_etb_candidates"))return {rows:[candidates.get(args[1])].filter(Boolean)};
    if(sql.startsWith("UPDATE public.einfo_etb_candidates SET status"))candidates.get(args[1]).status=args[2];
    return {rows:[]};
  }};
  const stamp=ms=>{const d=new Date(ms),p=n=>String(n).padStart(2,"0");
    return p(d.getDate())+"."+p(d.getMonth()+1)+"."+d.getFullYear()+"  "+p(d.getHours())+":"+p(d.getMinutes())+":"+p(d.getSeconds());};
  const audit=(id,action,ms)=>formatAuditRow(BOARD_LOG_HEADERS,{Zeitpunkt:stamp(ms),Benutzer:"S2",Aktion:action,Einsatz:"Test",InternID:id,Von:"neu",Nach:"in Arbeit"},null);
  try{
    lifecycle=await activeFixture(dir,scenarioId,boundary);
    const oldMessage=message(scenarioId);oldMessage.history=[{...oldMessage.history[0],ts:boundary-100}];
    await fs.writeFile(path.join(dir,"protocol.json"),JSON.stringify([oldMessage]));
    await fs.writeFile(path.join(dir,"Lage_log.csv"),BOARD_LOG_HEADERS.join(";")+"\n"+
      audit("old","Einsatz erstellt",boundary-1000)+audit("new","Einsatz erstellt",boundary+10)+audit("new","Status gewechselt",boundary+20));
    const rules={...DEFAULT_ETB_RULES,"incident.created":"auto"};
    const service=createEtbService({dataDir:dir,withClient:fn=>fn(db),withConfigClient:fn=>fn({query:async()=>({rows:[{rules,version:1}]})})});
    assert.equal((await service.sync()).processed,2,"Nur die zwei sekundengenauen Audit-Ereignisse, keine ältere Meldung");
    assert.deepEqual(entries.map(e=>[e.incident_id,e.source_mode,e.event_time]),[["new","auto",new Date(Math.floor(boundary/1000)*1000).toISOString()]]);
    const proposal=[...candidates.values()].find(c=>c.status==="pending");
    await service.decide({scenarioId,sourceKey:proposal.source_key,decision:"accept",information:"Status bestätigt"},{id:"s3",displayName:"S3",roles:["S3"]});
    assert.equal(entries.length,2);
    assert.equal(entries[1].source_mode,"proposal");
    assert.equal((await service.sync()).processed,0);
  }finally{await fs.rm(dir,{recursive:true,force:true});}
});
