import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {completeProtocolActionsInTransaction,createOperationalProtocol} from "../services/operationalProtocol.mjs";
import {createOperationalTasks} from "../services/operationalTasks.mjs";

test("linked protocol completion uses a constant number of queries, deduplicates IDs and audits changed entries once",async()=>{
  const ids=Array.from({length:100},()=>randomUUID()).sort();
  const calls=[];
  const client={async query(sql,args){
    calls.push({sql,args});
    switch(calls.length){
      case 1:return {rowCount:ids.length,rows:ids.map(id=>({id,revision:"0"}))};
      case 2:return {rows:[...ids.slice(0,99),ids[0]].map(entry_id=>({entry_id}))};
      case 3:return {rowCount:99};
      case 4:return {rows:ids.slice(0,99).map((id,gz)=>({id,gz:gz+1,revision:"1",print_count:"0"}))};
      case 5:return {rowCount:99};
      default:throw Error("Unexpected extra query");
    }
  }};
  await completeProtocolActionsInTransaction(client,{scenarioId:"workspace",protocolIds:[...ids.reverse(),ids[0]],responsibility:"S3",actor:{id:1,label:"Admin"}});
  assert.equal(calls.length,5);
  assert.deepEqual(calls[0].args,["workspace",[...ids].sort()]);
  assert.match(calls[0].sql,/ORDER BY id FOR NO KEY UPDATE/);
  assert.equal(calls[2].args[1].length,99);
  const snapshots=JSON.parse(calls[4].args[2]);
  assert.equal(new Set(snapshots.map(row=>row.id)).size,99);
  assert.ok(snapshots.every(row=>row.revision===1&&!Object.hasOwn(row,"print_count")));
});

test("missing or cross-workspace protocol references fail before any write",async()=>{
  let calls=0;
  const client={async query(){calls++;return {rowCount:0,rows:[]};}};
  await assert.rejects(completeProtocolActionsInTransaction(client,{scenarioId:"workspace",protocolIds:[randomUUID()],responsibility:"S3",actor:{id:1,label:"Admin"}}),{status:409});
  assert.equal(calls,1);
});

test("multiple role boards use one parameterized query and do not read unrestricted roles",async()=>{
  const calls=[];
  const client={async query(sql,args){calls.push({sql,args});return {rows:[]};}};
  const repository=createOperationalTasks({scenarios:{withOperational(){throw Error("read only");}},transaction:fn=>fn(client)});
  assert.deepEqual(await repository.listByRoles({scenarioId:"workspace",roleIds:["S3","S2","S3"]}),[]);
  assert.equal(calls.length,1);
  assert.deepEqual(calls[0].args,["workspace",["S2","S3"],null]);
  assert.match(calls[0].sql,/role_id=ANY\(\$2::text\[\]\)/);
  assert.deepEqual(await repository.listByRoles({scenarioId:"workspace",roleIds:[]}),[]);
  assert.equal(calls.length,1);
  await assert.rejects(repository.listByRoles({scenarioId:"workspace",roleIds:[null]}),{status:400});
});

test("intake duplicate suspicion is checked inside the workspace lock before reserving GZ",async()=>{
  const id=randomUUID(),calls=[];
  const input={direction:"ein",sender:" Von: FF TEST ",messageType:"Lage",content:"Straße   gesperrt",eventAt:"2026-12-04T12:00:00Z",status:"open",actions:[],recipients:[]};
  const client={async query(query,args){
    calls.push(typeof query==="string"?{text:query,values:args}:query);
    if(typeof query==="string"){
      if(query.includes("pg_advisory_xact_lock"))return {rows:[]};
      if(query.includes("request_digest"))return {rows:[]};
    }else if(query.name==="core-protocol-recent-duplicates-v20"){
      return {rows:[{id,gz:"42",direction:"ein",sender:"ff test",message_type:"lage",content:"straße gesperrt",event_at:input.eventAt}]};
    }
    throw Error("Unexpected SQL");
  }};
  const service=createOperationalProtocol({transaction:fn=>fn(client),scenarios:{withOperational:(scope,fn)=>fn({client,next(){throw Error("GZ must not be allocated");}})}});
  const command={scope:{id:"active",generation:randomUUID()},requestKey:randomUUID(),actor:{id:1,label:"MS"},input};
  await assert.rejects(service.createIntake(command),{status:409,message:"DUPLICATE_SUSPECT",existingId:id,existingNr:42,existingEventAt:"2026-12-04T12:00:00.000Z"});
  assert.equal(calls.length,4);
  assert.match(calls[2].text,/71363/);
  assert.match(calls[3].text,/direction=\$3/);
  assert.deepEqual(calls[3].values,["active",10,"ein"]);
  await assert.rejects(service.createIntake({...command,confirmDuplicate:"yes"}),{status:400});
  assert.equal(calls.length,4);
});

test("multi-role intake creates and replays tasks using a constant number of SQL statements and one audit batch",async()=>{
  const origin=randomUUID(),scope={id:"workspace",generation:null},actor={id:1,label:"MS"};
  for(const size of [1,8]){
    const tasks=Array.from({length:size},(_,i)=>({taskId:randomUUID(),roleId:"S"+(i+1),
      input:{title:"Prüfen",roleLabel:"S"+(i+1),responsibleId:"S"+(i+1),status:"Neu",originProtocolId:origin,protocolIds:[]}}));
    const ids=tasks.map(t=>t.taskId),calls=[],rows=tasks.map(t=>({id:t.taskId,role_id:t.roleId,sort_order:"0",revision:"0",due_at:null,protocol_ids:[]}));
    let replay=false;
    const client={async query(sql,args){
      calls.push({sql,args});
      if(sql.includes("pg_advisory_xact_lock"))return {rows:[]};
      if(sql.includes("DISTINCT ON(role_id)"))return {rows:replay?rows:[]};
      if(sql.startsWith("SELECT id FROM public.tasks"))return {rowCount:0,rows:[]};
      if(sql.includes("INSERT INTO public.tasks("))return {rowCount:size};
      if(sql.includes("FROM public.tasks t WHERE"))return {rows};
      if(sql.includes("INSERT INTO public.task_history"))return {rowCount:size};
      throw Error("Unexpected SQL: "+sql);
    }};
    const svc=createOperationalTasks({scenarios:{withOperational:(_scope,fn)=>fn({client})},transaction:fn=>fn(client)});
    const result=await svc.ensureFromProtocolBatch({scope,actor,tasks});
    assert.equal(calls.length,7);
    assert.deepEqual(result.map(r=>r.task.id),ids);
    assert.ok(result.every(r=>!r.replayed));
    assert.equal(JSON.parse(calls.at(-1).args[2]).length,size);
    assert.match(calls[0].sql,/WITH ORDINALITY/);
    replay=true;calls.length=0;
    const replayed=await svc.ensureFromProtocolBatch({scope,actor,tasks:tasks.map(t=>({...t,taskId:randomUUID()}))});
    assert.equal(calls.length,3);
    assert.deepEqual(replayed.map(r=>r.task.id),ids);
    assert.ok(replayed.every(r=>r.replayed));
    await assert.rejects(svc.ensureFromProtocolBatch({scope,actor,tasks:[tasks[0],tasks[0]]}),{status:400});
  }
});


test("intake inserts children and records history without deleting from the new entry",async()=>{
  const scope={id:"active",generation:randomUUID()},calls=[];
  let entryId;
  const client={async query(sql,args){
    calls.push(sql);
    if(sql.includes("pg_advisory_xact_lock")||sql.includes("request_digest")&&sql.startsWith("SELECT"))return {rows:[]};
    if(sql.includes("INSERT INTO public.protocol_entries"))entryId=args[0];
    if(sql.includes("FROM public.protocol_entries e"))return {rows:[{id:entryId,gz:"7",revision:"0",print_count:"0"}]};
    return {rowCount:1};
  }};
  const repository=createOperationalProtocol({transaction:fn=>fn(client),scenarios:{
    withOperational:(_scope,fn)=>fn({client,next:()=>7,scenario:{scenario_id:scope.id}}),
  }});
  const result=await repository.createIntake({scope,requestKey:randomUUID(),actor:{id:1,label:"MS"},duplicateWindowMinutes:0,
    input:{direction:"ein",eventAt:"2026-12-04T12:00:00Z",sender:"FF",content:"Lage",status:"open",
      actions:[{action:"prüfen",responsibility:"S2"}],recipients:[{id:"S2",label:"S2"}]}});
  assert.equal(result.entry.gz,7);
  assert.equal(result.entry.id,entryId);
  assert.equal(calls.filter(sql=>sql.includes("INSERT INTO public.protocol_actions")).length,1);
  assert.equal(calls.filter(sql=>sql.includes("INSERT INTO public.protocol_recipients")).length,1);
  assert.equal(calls.filter(sql=>sql.includes("INSERT INTO public.protocol_history")).length,1);
  assert.equal(calls.some(sql=>sql.startsWith("DELETE")),false);
});
